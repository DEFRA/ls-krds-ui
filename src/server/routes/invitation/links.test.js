import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { resetDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import { resetKrdsClient } from '#/server/common/helpers/krds/krds.js'
import { buildInvitationUrl } from '#/server/common/helpers/invitation-url.js'
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  startFakeOidcProvider
} from '#/test-helpers/fake-oidc-provider.js'
import {
  FAKE_KRDS_CLIENT_ID,
  FAKE_KRDS_CLIENT_SECRET,
  samHolderRecords,
  startFakeKrds
} from '#/test-helpers/fake-krds.js'
import {
  createCookieJar,
  injectWithJar,
  signIn
} from '#/test-helpers/sign-in.js'

const id = '39b1fb7b-e705-4670-ad8c-20ddf31dc0f3'
const pending = {
  id,
  businessId: 'C1000001',
  delegateName: 'Ivy Individual',
  delegateEmail: 'individual@example.com',
  status: 'invited',
  cphNumbers: ['12/345/0001'],
  invitationExpiresDate: '2099-12-15T12:00:00Z'
}

describe('invitation test links', () => {
  let provider, krds, server
  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    krds = await startFakeKrds({
      sam: { 'holder@example.com': samHolderRecords['agent@example.com'] }
    })
    config.set('appBaseUrl', 'http://localhost:3000')
    config.set('auth.oidc.discoveryUrl', provider.discoveryUrl)
    config.set('auth.oidc.clientId', FAKE_CLIENT_ID)
    config.set('auth.oidc.clientSecret', FAKE_CLIENT_SECRET)
    config.set('krds.baseUrl', krds.baseUrl)
    config.set('krds.clientId', FAKE_KRDS_CLIENT_ID)
    config.set('krds.clientSecret', FAKE_KRDS_CLIENT_SECRET)
    resetDefraIdClient()
    resetKrdsClient()
    server = await createServer()
    await server.initialize()
  })
  beforeEach(() => {
    config.set('features.invitationLinks', true)
    config.set('environment', 'local')
    config.set('appBaseUrl', 'http://localhost:3000')
    krds.listDelegations([{ ...pending }])
  })
  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('features.invitationLinks', false)
    config.set('environment', 'local')
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })
  async function visit(
    email = 'holder@example.com',
    url = '/invitation-links'
  ) {
    const jar = createCookieJar()
    await signIn({ server, provider, jar, claims: { sub: email, email } })
    return injectWithJar(server, jar, { method: 'GET', url })
  }
  test('requires sign-in', async () => {
    expect((await server.inject('/invitation-links')).statusCode).toBe(302)
  })
  test('is hidden when disabled, including its link on People', async () => {
    config.set('features.invitationLinks', false)
    expect((await visit()).statusCode).toBe(404)
    expect((await visit('holder@example.com', '/people')).result).not.toContain(
      '/invitation-links'
    )
  })
  test.each(['prod', 'production', 'unknown'])(
    'is unavailable in %s even with the flag enabled',
    async (environment) => {
      config.set('environment', environment)
      expect((await visit()).statusCode).toBe(404)
    }
  )
  test('requires a CPH holder business', async () => {
    expect((await visit('individual@example.com')).statusCode).toBe(403)
  })
  test('shows copyable URLs from APP_BASE_URL and a link on People', async () => {
    const page = await visit()
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain(`http://localhost:3000/invitation?id=${id}`)
    expect(page.result).toContain('individual@example.com')
    expect(page.headers['cache-control']).toContain('no-store')
    expect(page.headers['referrer-policy']).toBe('no-referrer')
    expect((await visit('holder@example.com', '/people')).result).toContain(
      '/invitation-links'
    )
  })
  test('excludes other businesses, expired, non-pending and malformed invitations', async () => {
    krds.listDelegations([
      { ...pending, businessId: 'C999', delegateName: 'Other business' },
      {
        ...pending,
        invitationExpiresDate: '2000-01-01',
        delegateName: 'Old invitation'
      },
      { ...pending, status: 'active', delegateName: 'Accepted invitation' },
      { ...pending, id: 'invalid', delegateName: 'Invalid invitation' }
    ])
    const page = await visit(
      'holder@example.com',
      '/invitation-links?businessId=C999&accountId=other'
    )
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain('There are no pending invitations')
    for (const name of [
      'Other business',
      'Old invitation',
      'Accepted invitation',
      'Invalid invitation'
    ]) {
      expect(page.result).not.toContain(name)
    }
  })
  test('returns a safe failure when the API is unavailable', async () => {
    krds.listDelegations(null)
    const page = await visit()
    expect(page.statusCode).toBe(503)
    expect(page.result).not.toContain('individual@example.com')
  })
  test('uses the configured HTTPS origin for deployed invitation URLs', () => {
    config.set('appBaseUrl', 'https://ls-krds-ui.test.cdp-int.defra.cloud')
    expect(buildInvitationUrl(id)).toBe(
      `https://ls-krds-ui.test.cdp-int.defra.cloud/invitation?id=${id}`
    )
  })
  test.each(['../../elsewhere', `${id}&email=other@example.com`, null])(
    'refuses malformed IDs: %s',
    (value) => {
      expect(() => buildInvitationUrl(value)).toThrow('Invalid invitation ID')
    }
  )
})
