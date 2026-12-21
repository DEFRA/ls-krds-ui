import Boom from '@hapi/boom'

import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  businessDisplayName,
  KEEPER_ADMINISTRATOR
} from '#/server/common/helpers/krds/businesses.js'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import { PEOPLE_PATH } from './paths.js'
import {
  getPeople,
  PEOPLE_MESSAGE_KEY,
  ROLE_NAMES,
  roleOn,
  roleSummary,
  sameEmail,
  STATUSES
} from './people.js'

const DELEGATE = 'delegate'
const CONFLICT = 409

// The roles which can be changed, and what each can be changed to.
const OTHER_ROLE = {
  [DELEGATE]: KEEPER_ADMINISTRATOR,
  [KEEPER_ADMINISTRATOR]: DELEGATE
}

// KRDS answers when the person's access, or the user's, isn't what it was.
const CHANGED_STATUSES = [400, 403, 404, CONFLICT]

const holdingLabel = ({ name, cphNumber }) =>
  name ? `${name} (${cphNumber})` : cphNumber

/**
 * Finds the person among those with active access to the business, or goes
 * back to the list. Always asks KRDS, so the roles are current.
 */
export async function requirePerson(request, h) {
  const people = await getPeople(request, request.pre.business)

  if (!people) {
    throw Boom.serverUnavailable(
      'We cannot show this person at the moment. Try again later'
    )
  }

  return (
    people.find(
      ({ id, status }) => id === request.params.id && status === 'active'
    ) ?? h.redirect(PEOPLE_PATH).takeover()
  )
}

const isYou = (request) =>
  sameEmail(request.pre.person.email, request.auth.credentials.user.email)

/**
 * The person's holdings, with their role on each. The user can change it
 * on holdings the user administers.
 */
function personHoldings(request) {
  const { business, person } = request.pre

  return person.cphNumbers.map((cphNumber) => {
    const administered = business.holdings.find(
      (holding) => holding.cphNumber === cphNumber
    )
    const role = roleOn(person, cphNumber)

    return {
      cphNumber,
      name: administered?.name ?? null,
      address: administered?.address ?? null,
      role,
      roleName: ROLE_NAMES[role] ?? role,
      isAdministered: Boolean(administered),
      canChange:
        Boolean(administered) && Boolean(OTHER_ROLE[role]) && !isYou(request)
    }
  })
}

/**
 * The holdings the user can promote the person on. Only this can be done on
 * several at once: a keeper administrator is changed back to a delegate one
 * holding at a time (LKPR-438).
 */
const promotable = (request) =>
  personHoldings(request).filter(
    ({ canChange, role }) => canChange && role === DELEGATE
  )

/** The holding whose list of people the user came from, if any (route 2). */
function fromHolding(request) {
  return (
    request.pre.business.holdings.find(
      ({ cphNumber }) => cphNumber === request.query.holding
    )?.cphNumber ?? null
  )
}

/**
 * A page about this person, for these holdings and new role if given, keeping
 * the holding the user came from.
 */
function personUrl(request, page = '', holdings = [], role = null) {
  const from = fromHolding(request)
  const query = new URLSearchParams([
    ...holdings.map(({ cphNumber }) => ['cph', cphNumber]),
    ...(role ? [['role', role]] : []),
    ...(from ? [['holding', from]] : [])
  ]).toString()
  const path = `${PEOPLE_PATH}/${encodeURIComponent(request.pre.person.id)}${page}`

  return query ? `${path}?${query}` : path
}

/** The list the user came from: everyone, or those on one holding. */
function listUrl(request) {
  const holding = fromHolding(request)

  return holding
    ? `${PEOPLE_PATH}?${new URLSearchParams({ holding })}`
    : PEOPLE_PATH
}

/**
 * The holdings chosen in ?cph=, or null unless the user can change the
 * person's role on every one: one holding, or several to promote them on.
 */
function chosenHoldings(request) {
  const chosen = new Set([request.query.cph ?? []].flat())
  const changeable =
    chosen.size > 1
      ? promotable(request)
      : personHoldings(request).filter(({ canChange }) => canChange)
  const holdings = changeable.filter(({ cphNumber }) => chosen.has(cphNumber))

  return holdings.length && holdings.length === chosen.size ? holdings : null
}

/**
 * The holdings to confirm the new role in ?role= on. Null if that's not a
 * change, as when it has already been made.
 */
function holdingsToConfirm(request) {
  const holdings = chosenHoldings(request)

  return holdings && request.query.role === OTHER_ROLE[holdings[0].role]
    ? holdings
    : null
}

/** Renders a page, with any error on the field with this id. */
function render(request, h, template, { title, error, errorId, ...context }) {
  const { business, person } = request.pre

  return h
    .view(`delegates/${template}`, {
      pageTitle: `${error ? 'Error: ' : ''}${title}`,
      heading: title,
      businessName: businessDisplayName(business),
      person,
      cancelUrl: personUrl(request),
      error,
      errorList: error ? [{ text: error, href: `#${errorId}` }] : [],
      ...context
    })
    .code(error ? statusCodes.badRequest : statusCodes.ok)
}

/** GET /people/{id}: one person, and their role on each holding. */
export function personController(request, h) {
  const { person } = request.pre
  const holdings = personHoldings(request)
  const you = isYou(request)

  return render(request, h, 'person', {
    title: person.name,
    backUrl: listUrl(request),
    message: request.yar.get(PEOPLE_MESSAGE_KEY, true),
    isYou: you,
    roleSummary: roleSummary(person),
    tag: STATUSES[person.status],
    holdings: holdings.map((holding) => ({
      ...holding,
      changeUrl: holding.canChange
        ? personUrl(request, '/role', [holding])
        : null
    })),
    changeSeveralUrl:
      promotable(request).length > 1
        ? personUrl(request, '/change-roles')
        : null,
    someNotAdministered: holdings.some(({ isAdministered }) => !isAdministered)
  })
}

function changeRolesView(request, h, error) {
  return render(request, h, 'change-roles', {
    title: `Which holdings do you want to change ${request.pre.person.name}’s role on?`,
    backUrl: personUrl(request),
    items: promotable(request).map((holding) => ({
      value: holding.cphNumber,
      text: holdingLabel(holding),
      hint: { text: `Currently ${holding.roleName.toLowerCase()}` }
    })),
    error,
    errorId: 'holdings'
  })
}

/** GET /people/{id}/change-roles: choose several holdings at once. */
export function changeRolesController(request, h) {
  return promotable(request).length > 1
    ? changeRolesView(request, h)
    : h.redirect(personUrl(request))
}

export function changeRolesPostController(request, h) {
  const chosen = [request.payload?.holdings].flat()
  const holdings = promotable(request).filter(({ cphNumber }) =>
    chosen.includes(cphNumber)
  )

  return holdings.length
    ? h.redirect(personUrl(request, '/role', holdings))
    : changeRolesView(
        request,
        h,
        'Select the holdings you want to change their role on'
      )
}

function roleView(request, h, holdings, error) {
  const several = holdings.length > 1
  const where = several ? `these ${holdings.length} holdings` : 'this holding'

  return render(request, h, 'person-role', {
    title: `What role should ${request.pre.person.name} have on ${where}?`,
    backUrl: personUrl(request, several ? '/change-roles' : ''),
    holdings: holdings.map(holdingLabel),
    currentRole: holdings[0].roleName.toLowerCase(),
    several,
    error,
    errorId: 'role'
  })
}

/** GET /people/{id}/role?cph= */
export function personRoleController(request, h) {
  const holdings = chosenHoldings(request)

  return holdings
    ? roleView(request, h, holdings)
    : h.redirect(personUrl(request))
}

export function personRolePostController(request, h) {
  const holdings = chosenHoldings(request)

  if (!holdings) {
    return h.redirect(personUrl(request))
  }

  const role = request.payload?.role
  const [{ role: currentRole, roleName }] = holdings

  if (role === OTHER_ROLE[currentRole]) {
    return h.redirect(personUrl(request, '/role/confirm', holdings, role))
  }

  const where = holdings.length > 1 ? 'these holdings' : 'this holding'

  return roleView(
    request,
    h,
    holdings,
    role === currentRole
      ? `${request.pre.person.name} is already a ${roleName.toLowerCase()} on ${where}. Select a different role`
      : 'Select a role'
  )
}

function confirmView(request, h, holdings, error) {
  const several = holdings.length > 1
  const holdingName = holdings[0].name ?? holdings[0].cphNumber
  const target = several ? `${holdings.length} holdings` : holdingName
  const { role } = request.query

  return render(request, h, 'confirm-role', {
    title: `Make ${request.pre.person.name} a ${ROLE_NAMES[role].toLowerCase()} on ${target}?`,
    backUrl: personUrl(request, '/role', holdings),
    holdings: holdings.map(holdingLabel),
    currentRoleName: holdings[0].roleName,
    newRoleName: ROLE_NAMES[role],
    promoting: role === KEEPER_ADMINISTRATOR,
    where: several ? 'these holdings' : holdingName,
    error,
    errorId: 'confirm-role'
  })
}

/** GET /people/{id}/role/confirm?cph=&role= */
export function confirmRoleController(request, h) {
  const holdings = holdingsToConfirm(request)

  return holdings
    ? confirmView(request, h, holdings)
    : h.redirect(personUrl(request))
}

/**
 * POST /people/{id}/role/confirm: promotes them (LKPR-433, US-KA-07), or makes
 * them a delegate again (LKPR-438). KRDS checks the user can, and records it in
 * its audit trail.
 */
export async function confirmRolePostController(request, h) {
  const { person } = request.pre
  const { role } = request.query
  const holdings = holdingsToConfirm(request)

  if (!holdings) {
    return h.redirect(personUrl(request))
  }

  try {
    await getKrdsClient().changeRole(person.id, {
      actorAccountId: request.auth.credentials.krdsAccount.id,
      cphNumbers: holdings.map(({ cphNumber }) => cphNumber),
      role
    })
  } catch (error) {
    if (CHANGED_STATUSES.includes(error.status)) {
      request.logger.warn(error, 'KRDS refused a role change')

      return confirmView(
        request,
        h,
        holdings,
        `${person.name}’s role was not changed, because their access or yours has changed. Go back to people with access to check it`
      ).code(CONFLICT)
    }

    request.logger.error(error, 'Could not change a role')

    return confirmView(
      request,
      h,
      holdings,
      `${person.name}’s role could not be changed. Try again later`
    ).code(statusCodes.internalServerError)
  }

  const where =
    holdings.length > 1
      ? `${holdings.length} holdings`
      : holdingLabel(holdings[0])
  request.yar.set(
    PEOPLE_MESSAGE_KEY,
    `${person.name} is now a ${ROLE_NAMES[role].toLowerCase()} on ${where}`
  )

  return h.redirect(
    fromHolding(request) ? listUrl(request) : personUrl(request)
  )
}
