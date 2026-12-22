import Boom from '@hapi/boom'

import { config } from '#/config/config.js'
import {
  clearAuthFlow,
  endAuthSession,
  getAuthFlow,
  getAuthSession,
  setAuthFlow,
  startAuthSession
} from '#/server/common/helpers/auth/auth-session.js'
import { toDefraIdUser } from '#/server/common/helpers/auth/claims.js'
import { getDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import { getAuthDiagnostic } from '#/server/common/helpers/auth/diagnostics.js'
import { createAuthFlow } from '#/server/common/helpers/auth/oidc-client.js'
import { toSafeRedirect } from '#/server/common/helpers/is-safe-redirect.js'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import { buildAccess } from '#/server/common/helpers/krds/access.js'
import { LOGIN_PATH } from '#/server/plugins/auth.js'
import {
  ACCESS_CONFIRMED_PATH,
  BUSINESS_PATH,
  NO_ACCESS_PATH
} from '#/server/routes/access/paths.js'

export const SIGN_OUT_PATH = '/signout'
export const SIGNED_OUT_PATH = '/auth/signed-out'

// OAuth error codes from RFC 6749 4.1.2.1 and OIDC Core 3.1.2.6. Anything else
// the provider sends back is logged as "unknown", never echoed.
const KNOWN_IDP_ERRORS = new Set([
  'invalid_request',
  'unauthorized_client',
  'access_denied',
  'unsupported_response_type',
  'invalid_scope',
  'server_error',
  'temporarily_unavailable',
  'interaction_required',
  'login_required',
  'account_selection_required',
  'consent_required'
])

/**
 * Asks KRDS to create or refresh the user's account, which grants the CPH
 * holder role on every holding whose SAM CPH holder record has the user's
 * email address (LKPR-391). A KRDS failure doesn't stop sign-in: the user
 * carries on without the role, and the next sign-in tries again.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/server/common/helpers/auth/claims.js').DefraIdUser} user
 * @returns {Promise<import('#/server/common/helpers/krds/krds-client.js').KrdsAccount | null>}
 */
async function ensureKrdsAccount(request, user, idToken) {
  const krds = getKrdsClient()

  if (!krds) {
    request.logger.warn('KRDS_BASE_URL is not set: CPH holder check skipped')
    return null
  }

  try {
    const account = await krds.ensureUserAccount({
      sub: user.id,
      email: user.email,
      givenName: user.firstName,
      familyName: user.lastName
    })

    request.logger.info(
      `KRDS account refreshed with ${account.cphHolderHoldings.length} CPH holder holdings`
    )

    let delegations = []
    try {
      delegations = await krds.getMyDelegations(idToken)
    } catch {
      request.logger.warn('Could not check active delegated access')
    }
    return {
      ...account,
      ...(await buildAccess(krds, account, delegations, request.logger))
    }
  } catch (error) {
    request.logger.error(error, 'Could not refresh the KRDS user account')
    return null
  }
}

/**
 * GET /auth/login: starts sign-in. A signed-in user goes straight to the
 * return URL; anyone else is sent to Defra ID with a fresh state, nonce and
 * PKCE challenge, which are kept in the session for the callback.
 */
export const loginController = {
  options: { auth: false },
  async handler(request, h) {
    const returnUrl = toSafeRedirect(request.query.returnUrl)

    if (getAuthSession(request)) {
      return h.redirect(returnUrl)
    }

    const authFlow = { ...createAuthFlow(), returnUrl }

    let authorizationUrl
    try {
      authorizationUrl =
        await getDefraIdClient().buildAuthorizationUrl(authFlow)
    } catch (error) {
      request.logger.error(
        { stage: 'authorization', ...getAuthDiagnostic(error) },
        'Could not start sign-in with Defra ID'
      )
      throw Boom.serverUnavailable('Sign-in is not available')
    }

    setAuthFlow(request, authFlow)

    return h.redirect(authorizationUrl)
  }
}

/**
 * GET /sso: the callback Defra ID redirects to with a code and state.
 */
export const callbackController = {
  options: { auth: false },
  async handler(request, h) {
    const { code, state, error } = request.query

    if (error) {
      const idpError = KNOWN_IDP_ERRORS.has(error) ? error : 'unknown'
      request.logger.warn(`Defra ID returned an error: ${idpError}`)
      clearAuthFlow(request)
      throw Boom.badRequest('Sign-in was not completed')
    }

    const authFlow = getAuthFlow(request)

    // No flow, or a state we didn't issue: a replayed or forged callback
    // (e.g. the back button after signing in). Restarting sign-in sends a
    // signed-in user straight on and gives anyone else a fresh attempt.
    if (!authFlow || !state || state !== authFlow.state || !code) {
      request.logger.info('Stale or unexpected sign-in callback, restarting')
      clearAuthFlow(request)
      return h.redirect(LOGIN_PATH)
    }

    // Single use, whatever happens next.
    clearAuthFlow(request)

    let claims
    let tokens
    let stage = 'token_exchange'
    try {
      const client = getDefraIdClient()
      tokens = await client.exchangeCode(code, authFlow.codeVerifier)
      stage = 'token_verification'
      claims = await client.verifyIdToken(tokens.id_token, authFlow.nonce)
    } catch (error) {
      // Verification errors can contain the decoded token, including PII.
      request.logger.error(
        { stage, ...getAuthDiagnostic(error) },
        'Defra ID sign-in failed'
      )
      throw Boom.unauthorized('Sign-in failed')
    }

    const user = toDefraIdUser(claims)
    const krdsAccount = await ensureKrdsAccount(request, user, tokens.id_token)

    startAuthSession(request, {
      user,
      krdsAccount,
      idToken: tokens.id_token,
      authenticatedAt: new Date().toISOString()
    })

    request.logger.info('User signed in with Defra ID')

    return h.redirect(
      afterSignIn(krdsAccount, toSafeRedirect(authFlow.returnUrl))
    )
  }
}

/**
 * Where a user goes once signed in, following the prototype's sign-in journey
 * (US-EXT-01):
 * - first sign-in, and the email matches a CPH holder: the confirmation page,
 *   which continues to the business overview
 * - later sign-ins as a CPH holder, and any sign-in as a keeper administrator
 *   (LKPR-392): the business overview
 * - only a delegate: their access
 * - none of these: the page saying they can't use the service
 * - if KRDS could not be checked: where they were going
 * A CPH holder who was going to a particular page goes there instead of the
 * business overview.
 * @param {import('#/server/common/helpers/krds/krds-client.js').KrdsAccount | null} krdsAccount
 * @param {string} returnUrl - Already checked to be a same-site path.
 */
function afterSignIn(krdsAccount, returnUrl) {
  // A pending recipient need not hold CPHs. Viewing an invitation gives no
  // business access; the API independently checks the intended recipient.
  if (
    ['/invitation', '/my-holdings', '/your-access'].includes(
      new URL(returnUrl, 'https://service.invalid').pathname
    )
  ) {
    return returnUrl
  }

  if (!krdsAccount) {
    return returnUrl
  }

  if (!krdsAccount.businesses?.length) {
    if (krdsAccount.hasDelegatedAccess) return '/your-access'
    return NO_ACCESS_PATH
  }

  const destination = returnUrl === '/' ? BUSINESS_PATH : returnUrl

  // The confirmation is about being matched as the CPH holder.
  if (krdsAccount.created && krdsAccount.cphHolderHoldings.length) {
    return `${ACCESS_CONFIRMED_PATH}?returnUrl=${encodeURIComponent(destination)}`
  }

  return destination
}

/**
 * GET /signout: asks a signed-in user to confirm. The form posts back with a
 * CSRF token, so another site can't sign the user out.
 */
export const signOutConfirmController = {
  options: { auth: { mode: 'try' } },
  async handler(request, h) {
    if (!request.auth.isAuthenticated) {
      return h.redirect('/')
    }

    try {
      request.app.signOutOrigins = [
        ...(await getDefraIdClient().getLogoutOrigins()),
        new URL(config.get('appBaseUrl')).origin
      ]
    } catch (error) {
      request.logger.warn(
        { stage: 'sign_out_origins', ...getAuthDiagnostic(error) },
        'Could not load the Defra ID sign-out origins'
      )
    }

    return h.view('auth/sign-out', {
      pageTitle: 'Are you sure you want to sign out?',
      heading: 'Are you sure you want to sign out?'
    })
  }
}

/**
 * POST /signout: ends our session, then sends the user to Defra ID to end
 * theirs, which returns them to the signed-out page.
 */
export const signOutController = {
  options: { auth: { mode: 'try' } },
  async handler(request, h) {
    const authSession = getAuthSession(request)

    if (!authSession) {
      return h.redirect('/')
    }

    const postLogoutRedirectUri = new URL(
      SIGNED_OUT_PATH,
      config.get('appBaseUrl')
    ).toString()

    let logoutUrl = null
    try {
      logoutUrl = await getDefraIdClient().buildLogoutUrl({
        idToken: authSession.idToken,
        postLogoutRedirectUri
      })
    } catch (error) {
      request.logger.error(
        { stage: 'sign_out', ...getAuthDiagnostic(error) },
        'Could not build the Defra ID sign-out URL'
      )
    } finally {
      // Cleared whatever happens, so a failure can't leave the session usable.
      endAuthSession(request)
    }

    request.logger.info('User signed out')

    return h.redirect(logoutUrl ?? SIGNED_OUT_PATH)
  }
}

/** GET /auth/signed-out: where Defra ID returns the user after sign-out. */
export const signedOutController = {
  options: { auth: false },
  handler(_request, h) {
    return h.view('auth/signed-out', {
      pageTitle: 'You have signed out',
      heading: 'You have signed out'
    })
  }
}
