import { toSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'
import { recheckKeeperAdministrator } from '#/server/common/helpers/krds/access.js'
import {
  adminRoleName,
  CURRENT_BUSINESS_KEY,
  businessDisplayName as businessName,
  businessesFor,
  currentBusiness
} from '#/server/common/helpers/krds/businesses.js'
import {
  clearActingFor,
  getActingFor,
  getDelegatedBusinesses,
  setActingFor
} from '#/server/routes/acting/acting-for.js'
import { CHOOSE_HOLDING_PATH } from '#/server/routes/acting/paths.js'
import { countPeople } from '#/server/routes/delegates/people.js'
import { recipientApiError } from '#/server/routes/invitation/api.js'
import { YOUR_ACCESS_PATH } from '#/server/routes/your-access/paths.js'
import { BUSINESS_PATH, CHOOSE_BUSINESS_PATH, NO_ACCESS_PATH } from './paths.js'

const PROFILE_PATH = '/profile'

/**
 * Where someone with no business goes: the no-access page if KRDS found no
 * CPH holder record for them, or their profile if KRDS couldn't be checked.
 * @param {import('@hapi/hapi').Request} request
 */
function noBusinessPath(request) {
  if (request.auth.credentials.krdsAccount?.hasDelegatedAccess) {
    return YOUR_ACCESS_PATH
  }
  return request.auth.credentials.krdsAccount ? NO_ACCESS_PATH : PROFILE_PATH
}

/**
 * GET /access-confirmed: shown once, after the first sign-in that matched the
 * user's email to a CPH holder record in SAM (US-EXT-01). Continue takes them
 * on to their business overview, or where they were going.
 */
export const accessConfirmedController = {
  handler(request, h) {
    const { krdsAccount } = request.auth.credentials
    const holdings = krdsAccount?.cphHolderHoldings ?? []

    if (!holdings.length) {
      return h.redirect(PROFILE_PATH)
    }

    const businesses = businessesFor(request)

    return h.view('access/access-confirmed', {
      pageTitle: 'You are confirmed as the CPH holder',
      holdings,
      businessName:
        businesses.length === 1 && businesses[0].name
          ? businesses[0].name
          : null,
      continueUrl: toSafeRedirect(request.query.returnUrl, BUSINESS_PATH)
    })
  }
}

/**
 * GET /no-access: shown after sign-in when KRDS found no CPH holder record
 * for the user's email, so they have no role in this service (US-EXT-01 AC2).
 */
export const noAccessController = {
  handler(request, h) {
    const { user, krdsAccount } = request.auth.credentials
    if (krdsAccount?.hasDelegatedAccess) return h.redirect(YOUR_ACCESS_PATH)

    // Only say there's no match when KRDS actually answered with none.
    if (!krdsAccount || businessesFor(request).length) {
      return h.redirect(PROFILE_PATH)
    }

    return h.view('access/no-access', {
      pageTitle: 'You cannot use this service with this email address',
      heading: 'You cannot use this service with this email address',
      email: user.email
    })
  }
}

/**
 * GET /business: the business overview, where a CPH holder or keeper
 * administrator lands after sign-in. Lists the holdings they administer and
 * their role on each.
 */
export const businessController = {
  async handler(request, h) {
    await recheckKeeperAdministrator(request)
    const businesses = businessesFor(request)

    if (!businesses.length) {
      return h.redirect(noBusinessPath(request))
    }

    const business = currentBusiness(request)

    if (!business) {
      return h.redirect(CHOOSE_BUSINESS_PATH)
    }

    return h.view('access/business', {
      pageTitle: `Business overview: ${businessName(business)}`,
      businessName: businessName(business),
      roleName: adminRoleName(business.role),
      holdings: business.holdings.map((holding) => ({
        ...holding,
        roleName: adminRoleName(holding.role)
      })),
      people: await countPeople(request, business),
      canChangeBusiness:
        businesses.length > 1 ||
        Boolean(request.auth.credentials.krdsAccount.hasDelegatedAccess)
    })
  }
}

// Someone can hold some of a business's CPHs and be a delegate on others, so
// the two choices need different values.
const delegateValue = (business) => `delegate:${business.id}`

/**
 * The businesses the user can work for: those they administer, as CPH holder
 * or keeper administrator, then those they're a delegate for (LKPR-396).
 * Someone who administers a business can still choose it if KRDS can't list
 * the others.
 */
async function getChoices(request) {
  await recheckKeeperAdministrator(request)
  const held = businessesFor(request)

  if (!request.auth.credentials.krdsAccount?.hasDelegatedAccess) {
    return { held, delegated: [], unavailable: false }
  }

  try {
    const delegated = await getDelegatedBusinesses(request)
    // Asked again, as that can add holdings they've been promoted on.
    return { held: businessesFor(request), delegated, unavailable: false }
  } catch (error) {
    if (!held.length || error.status === 401) {
      throw error
    }
    request.logger.warn(
      { status: Number.isInteger(error.status) ? error.status : null },
      'Could not list the businesses the user is a delegate for'
    )
    return { held, delegated: [], unavailable: true }
  }
}

/** Gets the choices for a handler, or takes over if the user can't choose. */
async function requireChoices(request, h) {
  try {
    return await getChoices(request)
  } catch (error) {
    return recipientApiError(request, h, error, {
      returnUrl: CHOOSE_BUSINESS_PATH,
      logMessage: 'Could not load delegated businesses',
      unavailableMessage: 'We cannot load your businesses. Try again later'
    }).takeover()
  }
}

const choicesOptions = {
  pre: [{ method: requireChoices, assign: 'choices' }]
}

function chooseBusinessView(request, { error = null } = {}) {
  const { held, delegated, unavailable } = request.pre.choices
  const acting = getActingFor(request)
  const selected = acting
    ? delegateValue({ id: acting.businessId })
    : request.yar.get(CURRENT_BUSINESS_KEY)

  const toItem = (business, value, role) => {
    const { length } = business.holdings
    return {
      value,
      text: businessName(business),
      hint: {
        text: `${role} – ${length} ${length === 1 ? 'holding' : 'holdings'}`
      },
      checked: value === selected
    }
  }

  return {
    pageTitle: `${error ? 'Error: ' : ''}Which business are you working for?`,
    heading: 'Which business are you working for?',
    error,
    unavailable,
    items: [
      ...held.map((business) =>
        toItem(business, business.id, adminRoleName(business.role))
      ),
      ...delegated.map((business) =>
        toItem(business, delegateValue(business), 'Delegate')
      )
    ]
  }
}

function workForHeld(request, h, business) {
  clearActingFor(request)
  request.yar.set(CURRENT_BUSINESS_KEY, business.id)

  return h.redirect(BUSINESS_PATH)
}

// Their own business stays the current one: being a delegate for another must
// never reach the pages that manage access.
function workForDelegated(request, h, business) {
  setActingFor(request, {
    businessId: business.id,
    businessName: businessName(business)
  })

  return h.redirect(CHOOSE_HOLDING_PATH)
}

/**
 * GET /choose-business: asks someone with several businesses, as their CPH
 * holder or a delegate, which one they're working for (as in the prototype).
 */
export const chooseBusinessController = {
  options: choicesOptions,
  handler(request, h) {
    const { held, delegated, unavailable } = request.pre.choices

    if (!held.length && !delegated.length) {
      return h.redirect(noBusinessPath(request))
    }

    if (held.length + delegated.length === 1 && !unavailable) {
      return held.length
        ? workForHeld(request, h, held[0])
        : workForDelegated(request, h, delegated[0])
    }

    return h.view('access/choose-business', chooseBusinessView(request))
  }
}

/** POST /choose-business: remembers the chosen business for the session. */
export const chooseBusinessPostController = {
  options: choicesOptions,
  handler(request, h) {
    const { held, delegated } = request.pre.choices
    const chosen = request.payload?.business
    const ownBusiness = held.find((business) => business.id === chosen)

    if (ownBusiness) {
      return workForHeld(request, h, ownBusiness)
    }

    const delegatedBusiness = delegated.find(
      (business) => delegateValue(business) === chosen
    )

    if (delegatedBusiness) {
      return workForDelegated(request, h, delegatedBusiness)
    }

    return h
      .view(
        'access/choose-business',
        chooseBusinessView(request, {
          error: 'Select the business you are working for'
        })
      )
      .code(400)
  }
}
