import Boom from '@hapi/boom'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  getAuthSession,
  endAuthSession
} from '#/server/common/helpers/auth/auth-session.js'

import { INVITATION_ID_PATTERN } from '#/server/common/helpers/invitation-url.js'
import { invitationLinksController } from './links.js'
import { respondToInvitation, myHoldings } from './respond.js'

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
          const { id } = request.query
          if (typeof id !== 'string' || !INVITATION_ID_PATTERN.test(id)) {
            throw Boom.notFound('Invitation is not available')
          }
          const idToken = getAuthSession(request)?.idToken
          const client = getKrdsClient()
          if (!idToken || !client) {
            throw Boom.serverUnavailable(
              'We cannot load your invitation. Try again later'
            )
          }
          let details
          try {
            details = await client.getInvitation(id, idToken)
          } catch (error) {
            if (error.status === 401) {
              // The ID token may expire before the application session. Obtain
              // a fresh token through normal OIDC, preserving the invitation.
              endAuthSession(request)
              return h.redirect(
                `/auth/login?returnUrl=${encodeURIComponent(`/invitation?id=${id}`)}`
              )
            }
            if ([403, 404].includes(error.status)) {
              throw Boom.notFound('Invitation is not available')
            }
            request.logger.warn(
              { status: Number.isInteger(error.status) ? error.status : null },
              'Could not load invitation'
            )
            throw Boom.serverUnavailable(
              'We cannot load your invitation. Try again later'
            )
          }
          const { invitation: offered, businessName, holdings } = details
          const business = businessName || `Business ${offered.businessId}`
          const pending = offered.status === 'invited'
          const heading = pending
            ? `${offered.invitedBy || 'Someone'} has invited you to help with ${business}`
            : offered.status === 'active'
              ? 'Invitation accepted'
              : offered.status === 'declined'
                ? 'Invitation declined'
                : 'This invitation is no longer pending'
          return h
            .view('invitation/index', {
              pageTitle: heading,
              heading,
              offered,
              business,
              holdings,
              pending,
              accepted: offered.status === 'active',
              declined: offered.status === 'declined',
              expired: offered.status === 'expired'
            })
            .header('Cache-Control', 'private, no-store')
            .header('Referrer-Policy', 'no-referrer')
        }
      })
    }
  }
}
