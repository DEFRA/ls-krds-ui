import { audit } from '@defra/cdp-auditing'
import Joi from 'joi'

import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  businessDisplayName,
  businessesFor,
  currentBusiness
} from '#/server/common/helpers/krds/businesses.js'
import { recheckKeeperAdministrator } from '#/server/common/helpers/krds/access.js'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import { BUSINESS_PATH } from '#/server/routes/access/paths.js'
import { chosenHoldings, clearDraft, getDraft, updateDraft } from './draft.js'
import {
  CANNOT_APPOINT_PATH,
  CHECK_PATH,
  CHOOSE_HOLDINGS_PATH,
  DETAILS_PATH,
  HOLDINGS_PATH,
  PEOPLE_PATH,
  ROLE_PATH,
  SENT_PATH
} from './paths.js'

const SENT_KEY = 'delegate-invited'
const BAD_REQUEST = 400
const CONFLICT = 409
const MAX_NAME_LENGTH = 256
const MAX_EMAIL_LENGTH = 254

const emailSchema = Joi.string()
  .max(MAX_EMAIL_LENGTH)
  .email({ tlds: { allow: false } })

const asText = (value) => (typeof value === 'string' ? value.trim() : '')

/** The roles someone can be given, with their names (LKPR-392, LKPR-394). */
export const APPOINTABLE_ROLES = {
  'keeper-administrator': 'Keeper administrator',
  delegate: 'Delegate'
}

/** Someone who acts for others as a delegate, and holds no CPHs themselves. */
function isOnlyDelegate(request) {
  return Boolean(
    request.auth.credentials.krdsAccount?.hasDelegatedAccess &&
    !businessesFor(request).length
  )
}

/**
 * Delegates cannot create, change or remove anyone's role (LKPR-397,
 * US-DEL-02). The attempt goes to the CDP audit stream, identifying the
 * person by account id only: no names, emails or submitted values.
 */
function rejectDelegate(request, h) {
  audit(
    {
      event: 'role-management',
      outcome: 'rejected',
      reason: 'delegate-cannot-manage-roles',
      accountId: request.auth.credentials.krdsAccount.id,
      role: 'delegate',
      method: request.method.toUpperCase(),
      path: request.path
    },
    'Delegate tried to manage who has access'
  )

  const title = 'You do not have permission to do this'

  return h
    .view('delegates/not-permitted', { pageTitle: title, heading: title })
    .code(statusCodes.forbidden)
    .takeover()
}

/**
 * Only someone administering a business, as a CPH holder or a keeper
 * administrator (LKPR-392), can manage access to it. Delegates are refused.
 * Anyone else goes to the business overview, which sends them to the right
 * place. KRDS checks again whenever it's asked to list or invite people.
 */
export async function requireBusiness(request, h) {
  await recheckKeeperAdministrator(request)

  if (isOnlyDelegate(request)) {
    return rejectDelegate(request, h)
  }

  return currentBusiness(request) ?? h.redirect(BUSINESS_PATH).takeover()
}

/** Renders a page of the journey, with any errors (by field id). */
function render(request, h, template, { title, errors = {}, ...context }) {
  const errorList = Object.entries(errors).map(([id, text]) => ({
    text,
    href: `#${id}`
  }))

  return h
    .view(`delegates/${template}`, {
      pageTitle: `${errorList.length ? 'Error: ' : ''}${title}`,
      heading: title,
      businessName: businessDisplayName(request.pre.business),
      roleName:
        APPOINTABLE_ROLES[getDraft(request, request.pre.business).role] ??
        'Person',
      errors,
      errorList,
      ...context
    })
    .code(errorList.length ? statusCodes.badRequest : statusCodes.ok)
}

function roleView(request, h, { role, errors }) {
  return render(request, h, 'role', {
    title: 'What role do you want to give this person?',
    backUrl: PEOPLE_PATH,
    role,
    errors
  })
}

/** GET /people/add/role. ?new=1 starts again with a new person. */
export function roleController(request, h) {
  if (request.query.new) {
    clearDraft(request)
    return h.redirect(ROLE_PATH)
  }

  return roleView(request, h, getDraft(request, request.pre.business))
}

export function rolePostController(request, h) {
  const role = asText(request.payload?.role)

  if (!Object.hasOwn(APPOINTABLE_ROLES, role)) {
    return roleView(request, h, {
      errors: { role: 'Select the role you want to give this person' }
    })
  }

  updateDraft(request, request.pre.business, { role })

  return h.redirect(DETAILS_PATH)
}

function detailsView(request, h, { name, email, errors }) {
  return render(request, h, 'details', {
    title: 'Who do you want to add?',
    backUrl: ROLE_PATH,
    name,
    email,
    errors
  })
}

/** GET /people/add/details */
export function detailsController(request, h) {
  const draft = getDraft(request, request.pre.business)

  return draft.role ? detailsView(request, h, draft) : h.redirect(ROLE_PATH)
}

function validateDetails(name, email) {
  const errors = {}

  if (!name) {
    errors.name = 'Enter their full name'
  } else if (name.length > MAX_NAME_LENGTH) {
    errors.name = `Full name must be ${MAX_NAME_LENGTH} characters or fewer`
  }

  if (!email) {
    errors.email = 'Enter their email address'
  } else if (emailSchema.validate(email).error) {
    errors.email =
      'Enter an email address in the correct format, like name@example.com'
  }

  return errors
}

export async function detailsPostController(request, h) {
  const { business } = request.pre

  if (!getDraft(request, business).role) {
    return h.redirect(ROLE_PATH)
  }

  const name = asText(request.payload?.name)
  const email = asText(request.payload?.email).toLowerCase()
  const errors = validateDetails(name, email)

  if (Object.keys(errors).length) {
    return detailsView(request, h, { name, email, errors })
  }

  updateDraft(request, business, { name, email })

  const reason = await rejectionReason(request, business, {
    name,
    email,
    role: getDraft(request, business).role
  })

  return h.redirect(
    reason ? `${CANNOT_APPOINT_PATH}?reason=${reason}` : HOLDINGS_PATH
  )
}

/**
 * Why the person can't be appointed, or null if they can (LKPR-392, US-KA-01
 * AC2). KRDS decides, and records a refusal in its audit trail (AC4). If it
 * can't be asked, only appointing yourself is refused here: KRDS checks again,
 * and records any refusal, when the invitation is sent.
 */
async function rejectionReason(request, business, { name, email, role }) {
  try {
    const { eligible, reason } = await getKrdsClient().checkAppointment({
      appointerAccountId: request.auth.credentials.krdsAccount.id,
      businessId: business.id,
      name,
      email,
      role
    })

    return eligible ? null : reason === 'self' ? 'self' : 'existing'
  } catch (error) {
    request.logger.warn(error, 'Could not check the person can be appointed')

    return email === request.auth.credentials.user.email?.toLowerCase()
      ? 'self'
      : null
  }
}

/** GET /people/add/cannot-appoint */
export function cannotAppointController(request, h) {
  const self = request.query.reason === 'self'
  const businessName = businessDisplayName(request.pre.business)

  return render(request, h, 'cannot-appoint', {
    title: self
      ? 'You cannot add yourself'
      : `This person already has access to ${businessName}`,
    backUrl: DETAILS_PATH,
    self
  })
}

/** True once there's someone valid to choose holdings for. */
function hasPerson(request, draft) {
  return Boolean(
    draft.role &&
    draft.name &&
    draft.email &&
    draft.email !== request.auth.credentials.user.email?.toLowerCase()
  )
}

function holdingsView(request, h, draft, errors) {
  const verb = draft.role === 'keeper-administrator' ? 'manage' : 'work on'

  return render(request, h, 'holdings', {
    title: `Which holdings can ${draft.name} ${verb}?`,
    backUrl: DETAILS_PATH,
    holdings: request.pre.business.holdings,
    scope: draft.scope,
    name: draft.name,
    errors
  })
}

/** GET /people/add/holdings: all the user's holdings, or only some? */
export function holdingsController(request, h) {
  const draft = getDraft(request, request.pre.business)

  return hasPerson(request, draft)
    ? holdingsView(request, h, draft)
    : h.redirect(DETAILS_PATH)
}

export function holdingsPostController(request, h) {
  const { business } = request.pre
  const draft = getDraft(request, business)

  if (!hasPerson(request, draft)) {
    return h.redirect(DETAILS_PATH)
  }

  const scope =
    business.holdings.length === 1 ? 'all' : asText(request.payload?.scope)

  if (scope === 'all') {
    updateDraft(request, business, {
      scope,
      cphNumbers: business.holdings.map((holding) => holding.cphNumber)
    })
    return h.redirect(CHECK_PATH)
  }

  if (scope === 'some') {
    // Coming from "all", start with nothing ticked.
    updateDraft(request, business, {
      scope,
      ...(draft.scope === 'all' && { cphNumbers: [] })
    })
    return h.redirect(CHOOSE_HOLDINGS_PATH)
  }

  return holdingsView(request, h, draft, {
    scope: 'Select which holdings they can work on'
  })
}

function chooseHoldingsView(request, h, draft, errors) {
  return render(request, h, 'choose-holdings', {
    title: `Choose the holdings ${draft.name} can work on`,
    backUrl: HOLDINGS_PATH,
    items: request.pre.business.holdings.map((holding) => ({
      value: holding.cphNumber,
      text: holding.name
        ? `${holding.name} (${holding.cphNumber})`
        : holding.cphNumber,
      hint: holding.address ? { text: holding.address } : undefined,
      checked: draft.cphNumbers?.includes(holding.cphNumber) ?? false
    })),
    errors
  })
}

/** GET /people/add/holdings/choose */
export function chooseHoldingsController(request, h) {
  const { business } = request.pre
  const draft = getDraft(request, business)

  if (!hasPerson(request, draft) || business.holdings.length === 1) {
    return h.redirect(HOLDINGS_PATH)
  }

  return chooseHoldingsView(request, h, draft)
}

export function chooseHoldingsPostController(request, h) {
  const { business } = request.pre
  const draft = getDraft(request, business)

  if (!hasPerson(request, draft)) {
    return h.redirect(DETAILS_PATH)
  }

  // Only holdings the user administers count.
  const submitted = { cphNumbers: [request.payload?.holdings].flat() }
  const cphNumbers = chosenHoldings(submitted, business).map(
    (holding) => holding.cphNumber
  )

  if (!cphNumbers.length) {
    return chooseHoldingsView(
      request,
      h,
      { ...draft, cphNumbers },
      { holdings: 'Select at least one holding' }
    )
  }

  updateDraft(request, business, { scope: 'some', cphNumbers })

  return h.redirect(CHECK_PATH)
}

function checkView(request, h, draft, holdings, error) {
  const total = request.pre.business.holdings.length
  const holdingsUrl =
    draft.scope === 'some' ? CHOOSE_HOLDINGS_PATH : HOLDINGS_PATH

  return render(request, h, 'check', {
    title: 'Check the details before you send the invitation',
    backUrl: holdingsUrl,
    roleUrl: ROLE_PATH,
    detailsUrl: DETAILS_PATH,
    holdingsUrl,
    roleName: APPOINTABLE_ROLES[draft.role],
    name: draft.name,
    email: draft.email,
    holdings,
    allHoldings: total > 1 && holdings.length === total,
    errors: error ? { 'send-invitation': error } : {}
  })
}

/** Where to go for an answer that's missing, or null if none is. */
function missingAnswerPath(request, draft, holdings) {
  if (!hasPerson(request, draft)) {
    return DETAILS_PATH
  }

  return holdings.length ? null : HOLDINGS_PATH
}

/** GET /people/add/check */
export function checkController(request, h) {
  const draft = getDraft(request, request.pre.business)
  const holdings = chosenHoldings(draft, request.pre.business)
  const missing = missingAnswerPath(request, draft, holdings)

  return missing ? h.redirect(missing) : checkView(request, h, draft, holdings)
}

/** POST /people/add/check: sends the invitation to KRDS. */
export async function checkPostController(request, h) {
  const { business } = request.pre
  const draft = getDraft(request, business)
  const holdings = chosenHoldings(draft, business)
  const missing = missingAnswerPath(request, draft, holdings)

  if (missing) {
    return h.redirect(missing)
  }

  let invitation
  try {
    invitation = await getKrdsClient().createDelegation({
      delegatorAccountId: request.auth.credentials.krdsAccount.id,
      businessId: business.id,
      delegateName: draft.name,
      delegateEmail: draft.email,
      cphNumbers: holdings.map((holding) => holding.cphNumber),
      role: draft.role
    })
  } catch (error) {
    if (error.status === CONFLICT) {
      return h.redirect(`${CANNOT_APPOINT_PATH}?reason=existing`)
    }

    if (error.status === BAD_REQUEST) {
      return h.redirect(`${CANNOT_APPOINT_PATH}?reason=self`)
    }

    request.logger.error(error, 'Could not invite a delegate')

    return checkView(
      request,
      h,
      draft,
      holdings,
      'Your invitation could not be sent. Try again later'
    ).code(statusCodes.internalServerError)
  }

  request.yar.set(SENT_KEY, {
    businessId: business.id,
    name: draft.name,
    email: draft.email,
    roleName: APPOINTABLE_ROLES[draft.role],
    holdings,
    expires: invitation.invitationExpiresDate
  })
  clearDraft(request)

  return h.redirect(SENT_PATH)
}

/** GET /people/add/sent */
export function sentController(request, h) {
  const sent = request.yar.get(SENT_KEY)

  if (sent?.businessId !== request.pre.business.id) {
    return h.redirect(PEOPLE_PATH)
  }

  return render(request, h, 'sent', { title: 'Invitation created', ...sent })
}
