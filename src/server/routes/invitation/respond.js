import Boom from '@hapi/boom'
import { markDelegatedAccess } from '#/server/common/helpers/auth/auth-session.js'
import { invitationId, recipientApi, recipientApiError } from './api.js'

export async function respondToInvitation(request, h) {
  const id = invitationId(request)
  const decision = request.payload?.decision
  if (decision !== 'accept') {
    throw Boom.badRequest('Choose how to respond to the invitation')
  }
  const { client, idToken } = recipientApi(request)
  try {
    await client.acceptInvitation(id, idToken)
    markDelegatedAccess(request)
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

export async function myHoldings(request, h) {
  const { client, idToken } = recipientApi(request)
  let delegations
  try {
    delegations = await client.getMyDelegations(idToken)
  } catch (error) {
    return recipientApiError(request, h, error, {
      returnUrl: '/my-holdings',
      logMessage: 'Could not load delegated holdings',
      unavailableMessage:
        'We cannot load your delegated holdings. Try again later'
    })
  }
  return h
    .view('invitation/holdings', {
      pageTitle: 'Your delegated holdings',
      delegations
    })
    .header('Cache-Control', 'private, no-store')
    .header('Referrer-Policy', 'no-referrer')
}
