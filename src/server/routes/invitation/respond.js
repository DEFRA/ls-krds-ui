import Boom from '@hapi/boom'
import { markDelegatedAccess } from '#/server/common/helpers/auth/auth-session.js'
import {
  refreshAccess,
  syncAccess
} from '#/server/common/helpers/krds/access.js'
import {
  asDelegate,
  businessesFor
} from '#/server/common/helpers/krds/businesses.js'
import { BUSINESS_PATH } from '#/server/routes/access/paths.js'
import { invitationId, recipientApi, recipientApiError } from './api.js'

export async function respondToInvitation(request, h) {
  const id = invitationId(request)
  const decision = request.payload?.decision
  if (!['accept', 'decline'].includes(decision)) {
    throw Boom.badRequest('Choose how to respond to the invitation')
  }
  const { client, idToken } = recipientApi(request)
  try {
    if (decision === 'accept') {
      await client.acceptInvitation(id, idToken)
      await refreshAfterAccepting(request)
    } else {
      await client.declineInvitation(id, idToken)
    }
  } catch (error) {
    return recipientApiError(request, h, error, {
      returnUrl: `/invitation?id=${id}`,
      privateInvitation: true,
      response: true,
      logMessage: 'Could not respond to invitation',
      unavailableMessage: 'We cannot save your response. Try again later'
    })
  }
  return h.redirect(`/invitation?id=${id}`).code(303)
}

/**
 * Gives the session the access just accepted: a keeper administrator's
 * business to manage (LKPR-392), or a delegate's holdings. If KRDS can't be
 * asked, the user can still reach their delegated holdings, and a keeper
 * administrator's business appears at their next sign-in.
 */
async function refreshAfterAccepting(request) {
  try {
    await refreshAccess(request)
  } catch (error) {
    request.logger.warn(error, 'Could not refresh access after accepting')
    markDelegatedAccess(request)
  }
}

export async function myHoldings(request, h) {
  const { client, idToken } = recipientApi(request)
  let delegations
  try {
    const all = await client.getMyDelegations(idToken)
    await syncAccess(request, all)
    // Keeper administrators manage theirs from the business overview.
    delegations = asDelegate(all)
  } catch (error) {
    return recipientApiError(request, h, error, {
      returnUrl: '/my-holdings',
      logMessage: 'Could not load delegated holdings',
      unavailableMessage:
        'We cannot load your delegated holdings. Try again later'
    })
  }
  if (!delegations.length && businessesFor(request).length) {
    return h.redirect(BUSINESS_PATH)
  }
  return h
    .view('invitation/holdings', {
      pageTitle: 'Your delegated holdings',
      delegations
    })
    .header('Cache-Control', 'private, no-store')
    .header('Referrer-Policy', 'no-referrer')
}
