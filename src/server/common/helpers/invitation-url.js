import { config } from '#/config/config.js'

export const INVITATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function buildInvitationUrl(id) {
  if (typeof id !== 'string' || !INVITATION_ID_PATTERN.test(id)) {
    throw new Error('Invalid invitation ID')
  }
  const url = new URL('/invitation', config.get('appBaseUrl'))
  url.searchParams.set('id', id)
  return url.toString()
}

export function invitationLinksEnabled() {
  return (
    config.get('features.invitationLinks') &&
    ['local', 'dev', 'test', 'ext-test', 'perf-test'].includes(
      config.get('environment')
    )
  )
}
