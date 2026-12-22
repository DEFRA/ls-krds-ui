import Boom from '@hapi/boom'
import { markDelegatedAccess } from '#/server/common/helpers/auth/auth-session.js'
import { refreshAccess } from '#/server/common/helpers/krds/access.js'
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
 * asked, the user can still reach their access, and a keeper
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
