import { invitationId, recipientApi, recipientApiError } from './api.js'
import { invitationLinksController } from './links.js'
import { respondToInvitation, myHoldings } from './respond.js'

function invitationHeading(offered, business) {
  if (offered.status === 'invited') {
    return `${offered.invitedBy || 'Someone'} has invited you to help with ${business}`
  }
  return (
    {
      active: 'Invitation accepted',
      declined: 'Invitation declined',
      withdrawn: 'Invitation withdrawn'
    }[offered.status] ?? 'This invitation is no longer pending'
  )
}

export const invitation = {
  plugin: {
    name: 'invitation',
    register(server) {
      server.route([
        { method: 'POST', path: '/invitation', handler: respondToInvitation },
        { method: 'GET', path: '/my-holdings', handler: myHoldings }
      ])
      server.route({
        method: 'GET',
        path: '/invitation-links',
        handler: invitationLinksController
      })
      server.route({
        method: 'GET',
        path: '/invitation',
        async handler(request, h) {
          const id = invitationId(request)
          const { client, idToken } = recipientApi(request)
          let details
          try {
            details = await client.getInvitation(id, idToken)
          } catch (error) {
            return recipientApiError(request, h, error, {
              returnUrl: `/invitation?id=${id}`,
              privateInvitation: true,
              logMessage: 'Could not load invitation',
              unavailableMessage:
                'We cannot load your invitation. Try again later'
            })
          }
          const { invitation: offered, businessName, holdings } = details
          const business = businessName || `Business ${offered.businessId}`
          const pending = offered.status === 'invited'
          const heading = invitationHeading(offered, business)
          const keeperAdministrator = offered.role === 'keeper-administrator'
          return h
            .view('invitation/index', {
              pageTitle: heading,
              heading,
              offered,
              business,
              holdings,
              keeperAdministrator,
              roleName: keeperAdministrator
                ? 'Keeper administrator'
                : 'Delegate',
              pending,
              accepted: offered.status === 'active',
              declined: offered.status === 'declined',
              withdrawn: offered.status === 'withdrawn',
              expired: offered.status === 'expired'
            })
            .header('Cache-Control', 'private, no-store')
            .header('Referrer-Policy', 'no-referrer')
        }
      })
    }
  }
}
