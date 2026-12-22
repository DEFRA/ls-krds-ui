import Boom from '@hapi/boom'
import { businessDisplayName } from '#/server/common/helpers/krds/businesses.js'
import { INVITATION_ID_PATTERN } from '#/server/common/helpers/invitation-url.js'
import { recipientApi, recipientApiError } from '../invitation/api.js'

import { PEOPLE_MESSAGE_KEY, ROLE_NAMES } from './people.js'

function managementContext(request) {
  const { id } = request.params
  if (!INVITATION_ID_PATTERN.test(id ?? '')) {
    throw Boom.notFound('Delegation is not available')
  }
  return { id, business: request.pre.business, ...recipientApi(request) }
}

function managementError(request, h, error, id) {
  return recipientApiError(request, h, error, {
    returnUrl: `/people/${id}/manage`,
    privateInvitation: true,
    response: true,
    logMessage: 'Could not manage invitation',
    unavailableMessage: 'We cannot manage this invitation. Try again later'
  })
}

export async function manageController(request, h) {
  const { id, business, client, idToken } = managementContext(request)
  let details
  try {
    details = await client.getManagedDelegation(id, business.id, idToken)
  } catch (error) {
    return managementError(request, h, error, id)
  }
  if (
    details.invitation.id !== id ||
    details.invitation.businessId !== business.id
  ) {
    throw Boom.notFound('Delegation is not available')
  }
  return h
    .view('delegates/manage', {
      pageTitle: 'Manage delegation',
      businessName: businessDisplayName(business),
      offered: details.invitation,
      roleName: ROLE_NAMES[details.invitation.role] ?? details.invitation.role,
      holdings: details.holdings,
      pending: details.invitation.status === 'invited'
    })
    .header('Cache-Control', 'private, no-store')
}

export async function withdrawController(request, h) {
  const { id, business, client, idToken } = managementContext(request)
  try {
    await client.withdrawInvitation(id, business.id, idToken)
  } catch (error) {
    return managementError(request, h, error, id)
  }
  request.yar.set(
    PEOPLE_MESSAGE_KEY,
    'Invitation withdrawn. The recipient can no longer accept it.'
  )
  return h.redirect('/people').code(303)
}
