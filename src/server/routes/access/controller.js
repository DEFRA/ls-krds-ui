import { toSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'
import { BUSINESS_PATH, CHOOSE_BUSINESS_PATH } from './paths.js'

const PROFILE_PATH = '/profile'
const CURRENT_BUSINESS_KEY = 'current-business'

/**
 * @param {import('@hapi/hapi').Request} request
 * @returns {import('#/server/common/helpers/krds/businesses.js').Business[]}
 */
function businessesFor(request) {
  return request.auth.credentials.krdsAccount?.businesses ?? []
}

/**
 * The business the user is working for: their only one, or the one they
 * chose. Null if they hold CPHs for several and haven't chosen yet.
 * @param {import('@hapi/hapi').Request} request
 */
function currentBusiness(request) {
  const businesses = businessesFor(request)

  if (businesses.length === 1) {
    return businesses[0]
  }

  const chosenId = request.yar.get(CURRENT_BUSINESS_KEY)
  return businesses.find((business) => business.id === chosenId) ?? null
}

/** @param {import('#/server/common/helpers/krds/businesses.js').Business} business */
function businessName(business) {
  return business.name ?? `Business ${business.id}`.trim()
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

    // Only say there's no match when KRDS actually answered with none.
    if (!krdsAccount || krdsAccount.cphHolderHoldings.length) {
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
 * GET /business: the business overview, where a CPH holder lands after
 * sign-in. Lists the business's holdings and the user's role on each.
 */
export const businessController = {
  handler(request, h) {
    const businesses = businessesFor(request)

    if (!businesses.length) {
      return h.redirect(PROFILE_PATH)
    }

    const business = currentBusiness(request)

    if (!business) {
      return h.redirect(CHOOSE_BUSINESS_PATH)
    }

    return h.view('access/business', {
      pageTitle: `Business overview: ${businessName(business)}`,
      businessName: businessName(business),
      holdings: business.holdings,
      canChangeBusiness: businesses.length > 1
    })
  }
}

/** @param {import('#/server/common/helpers/krds/businesses.js').Business[]} businesses */
function chooseBusinessView(
  businesses,
  { selected = null, error = null } = {}
) {
  return {
    pageTitle: `${error ? 'Error: ' : ''}Which business are you working for?`,
    heading: 'Which business are you working for?',
    error,
    items: businesses.map((business) => ({
      value: business.id,
      text: businessName(business),
      hint: {
        text: `${business.holdings.length} ${business.holdings.length === 1 ? 'holding' : 'holdings'}`
      },
      checked: business.id === selected
    }))
  }
}

/**
 * GET /choose-business: asks someone who is the CPH holder for several
 * businesses which one they're working for (as in the prototype).
 */
export const chooseBusinessController = {
  handler(request, h) {
    const businesses = businessesFor(request)

    if (businesses.length < 2) {
      return h.redirect(businesses.length ? BUSINESS_PATH : PROFILE_PATH)
    }

    return h.view(
      'access/choose-business',
      chooseBusinessView(businesses, {
        selected: request.yar.get(CURRENT_BUSINESS_KEY)
      })
    )
  }
}

/** POST /choose-business: remembers the chosen business for the session. */
export const chooseBusinessPostController = {
  handler(request, h) {
    const businesses = businessesFor(request)
    const chosenId = request.payload?.business
    const chosen = businesses.find((business) => business.id === chosenId)

    if (!chosen) {
      return h
        .view(
          'access/choose-business',
          chooseBusinessView(businesses, {
            error: 'Select the business you are working for'
          })
        )
        .code(400)
    }

    request.yar.set(CURRENT_BUSINESS_KEY, chosen.id)

    return h.redirect(BUSINESS_PATH)
  }
}
