import { toSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'

const PROFILE_PATH = '/profile'

/**
 * GET /access-confirmed: shown once, after the first sign-in that matched the
 * user's email to a CPH holder record in SAM (US-EXT-01). Continue takes them
 * on to where they were going.
 */
export const accessConfirmedController = {
  handler(request, h) {
    const { krdsAccount } = request.auth.credentials
    const holdings = krdsAccount?.cphHolderHoldings ?? []

    if (!holdings.length) {
      return h.redirect(PROFILE_PATH)
    }

    return h.view('access/access-confirmed', {
      pageTitle: 'You are confirmed as the CPH holder',
      holdings,
      continueUrl: toSafeRedirect(request.query.returnUrl, PROFILE_PATH)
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
