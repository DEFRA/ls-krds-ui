import Boom from '@hapi/boom'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  currentBusiness,
  businessDisplayName
} from '#/server/common/helpers/krds/businesses.js'
import {
  invitationLinksEnabled,
  buildInvitationUrl,
  INVITATION_ID_PATTERN
} from '#/server/common/helpers/invitation-url.js'

export async function invitationLinksController(request, h) {
  if (!invitationLinksEnabled()) {
    throw Boom.notFound()
  }
  const business = currentBusiness(request)
  if (!business) {
    throw Boom.forbidden()
  }
  let delegations
  try {
    delegations = await getKrdsClient().listDelegations({
      accountId: request.auth.credentials.krdsAccount.id,
      businessId: business.id
    })
  } catch (error) {
    request.logger.warn(
      { status: Number.isInteger(error.status) ? error.status : null },
      'Could not load invitation test links'
    )
    throw Boom.serverUnavailable(
      'We cannot load invitation links. Try again later'
    )
  }
  const invitations = delegations
    .filter(
      (item) =>
        item.status === 'invited' &&
        INVITATION_ID_PATTERN.test(item.id ?? '') &&
        Date.parse(item.expires) > Date.now()
    )
    .map((item) => ({ ...item, url: buildInvitationUrl(item.id) }))
  return h
    .view('invitation/links', {
      pageTitle: 'Invitation test links',
      businessName: businessDisplayName(business),
      invitations
    })
    .header('Cache-Control', 'private, no-store')
    .header('Referrer-Policy', 'no-referrer')
}
