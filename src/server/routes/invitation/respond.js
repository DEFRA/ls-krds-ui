import Boom from '@hapi/boom'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  getAuthSession,
  endAuthSession,
  markDelegatedAccess
} from '#/server/common/helpers/auth/auth-session.js'
import { INVITATION_ID_PATTERN } from '#/server/common/helpers/invitation-url.js'

export async function respondToInvitation(request, h) {
  const { id } = request.query
  if (typeof id !== 'string' || !INVITATION_ID_PATTERN.test(id)) {
    throw Boom.notFound()
  }
  const decision = request.payload?.decision
  if (!['accept', 'decline'].includes(decision)) {
    throw Boom.badRequest('Choose how to respond to the invitation')
  }
  const idToken = getAuthSession(request)?.idToken
  const client = getKrdsClient()
  if (!idToken || !client) throw Boom.serverUnavailable()
  try {
    if (decision === 'accept') {
      await client.acceptInvitation(id, idToken)
      markDelegatedAccess(request)
    } else {
      await client.declineInvitation(id, idToken)
    }
  } catch (error) {
    if (error.status === 401) {
      endAuthSession(request)
      return h.redirect(
        `/auth/login?returnUrl=${encodeURIComponent(`/invitation?id=${id}`)}`
      )
    }
    if ([403, 404].includes(error.status)) throw Boom.notFound()
    if (error.status === 409) {
      throw Boom.conflict(
        'This invitation has changed or expired. Reload it before continuing.'
      )
    }
    request.logger.warn(
      { status: Number.isInteger(error.status) ? error.status : null },
      'Could not respond to invitation'
    )
    throw Boom.serverUnavailable(
      'We cannot save your response. Try again later'
    )
  }
  return h.redirect(`/invitation?id=${id}`).code(303)
}

export async function myHoldings(request, h) {
  const idToken = getAuthSession(request)?.idToken
  const client = getKrdsClient()
  if (!idToken || !client) throw Boom.serverUnavailable()
  let delegations
  try {
    delegations = await client.getMyDelegations(idToken)
  } catch (error) {
    if (error.status === 401) {
      endAuthSession(request)
      return h.redirect('/auth/login?returnUrl=%2Fmy-holdings')
    }
    throw Boom.serverUnavailable(
      'We cannot load your delegated holdings. Try again later'
    )
  }
  return h
    .view('invitation/holdings', {
      pageTitle: 'Your delegated holdings',
      delegations
    })
    .header('Cache-Control', 'private, no-store')
    .header('Referrer-Policy', 'no-referrer')
}
