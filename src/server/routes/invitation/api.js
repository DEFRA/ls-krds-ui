import Boom from '@hapi/boom'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  getAuthSession,
  endAuthSession
} from '#/server/common/helpers/auth/auth-session.js'
import { INVITATION_ID_PATTERN } from '#/server/common/helpers/invitation-url.js'

export function invitationId(request) {
  const { id } = request.query
  if (typeof id !== 'string' || !INVITATION_ID_PATTERN.test(id)) {
    throw Boom.notFound('Invitation is not available')
  }
  return id
}

export function recipientApi(request) {
  const idToken = getAuthSession(request)?.idToken
  const client = getKrdsClient()
  if (!idToken || !client) {
    throw Boom.serverUnavailable('Invitation service is not available')
  }
  return { client, idToken }
}

export function recipientApiError(request, h, error, options) {
  if (error.status === 401) {
    endAuthSession(request)
    return h.redirect(
      `/auth/login?returnUrl=${encodeURIComponent(options.returnUrl)}`
    )
  }
  if (options.privateInvitation && [403, 404].includes(error.status)) {
    throw Boom.notFound('Invitation is not available')
  }
  if (options.response && error.status === 409) {
    throw Boom.conflict(
      'This invitation has changed or expired. Reload it before continuing.'
    )
  }
  request.logger.warn(
    { status: Number.isInteger(error.status) ? error.status : null },
    options.logMessage
  )
  throw Boom.serverUnavailable(options.unavailableMessage)
}
