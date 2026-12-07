import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { resetDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import { resetKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  FAKE_SERVICE_ID,
  defraIdClaims,
  startFakeOidcProvider
} from '#/test-helpers/fake-oidc-provider.js'
import {
  FAKE_KRDS_CLIENT_ID,
  FAKE_KRDS_CLIENT_SECRET,
  startFakeKrds
} from '#/test-helpers/fake-krds.js'
import {
  createCookieJar,
  injectWithJar,
  signIn
} from '#/test-helpers/sign-in.js'

// LKPR-391 (US-EXT-01): the CPH holder role comes from SAM, via KRDS, at sign-in.
describe('#profile CPH holder role', () => {
  let server
  let provider
  let krds

  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    krds = await startFakeKrds()

    config.set('appBaseUrl', 'http://localhost:3000')
    config.set('auth.oidc.discoveryUrl', provider.discoveryUrl)
    config.set('auth.oidc.clientId', FAKE_CLIENT_ID)
    config.set('auth.oidc.clientSecret', FAKE_CLIENT_SECRET)
    config.set('auth.oidc.serviceId', FAKE_SERVICE_ID)
    config.set('krds.baseUrl', krds.baseUrl)
    config.set('krds.clientId', FAKE_KRDS_CLIENT_ID)
    config.set('krds.clientSecret', FAKE_KRDS_CLIENT_SECRET)
    config.set('krds.timeoutMs', 1000)
    resetDefraIdClient()
    resetKrdsClient()

    server = await createServer()
    await server.initialize()
  })

  afterEach(() => {
    config.set('krds.baseUrl', krds.baseUrl)
    resetKrdsClient()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })

  async function signInAndViewProfile(claims) {
    const jar = createCookieJar()
    const { callback } = await signIn({ server, provider, jar, claims })
    const profile = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/profile'
    })
    return { callback, profile }
  }

  test('Should send the Defra ID claims to KRDS at sign-in', async () => {
    await signInAndViewProfile()

    expect(krds.requests.at(-1).body).toEqual({
      sub: defraIdClaims.sub,
      email: 'agent@example.com',
      given_name: 'Ada',
      family_name: 'Agent'
    })
  })

  test('Should grant the CPH holder role when the email matches SAM', async () => {
    const { callback, profile } = await signInAndViewProfile()

    // The first sign-in goes via /access-confirmed (see access tests).
    expect(callback.statusCode).toBe(statusCodes.redirect)
    expect(profile.statusCode).toBe(statusCodes.ok)
    expect(profile.result).toContain('data-testid="cph-holder-holdings"')
    expect(profile.result).toContain('12/345/0001')
    expect(profile.result).toContain('Hillside Farm')
    expect(profile.result).toContain('12/345/0002')
    expect(profile.result).toContain('Brook Field')
  })

  test('Should not treat other SAM party roles as the CPH holder', async () => {
    const { profile } = await signInAndViewProfile()

    expect(profile.result).not.toContain('44/112/0007')
    expect(profile.result).not.toContain('Meadow View')
  })

  test('Should not grant the role when the email matches no CPH holder', async () => {
    const { profile } = await signInAndViewProfile({
      sub: '0b9c7a52-5d1e-4c43-9d55-3f4e2a1b0c99',
      email: 'nobody@example.com'
    })

    expect(profile.statusCode).toBe(statusCodes.ok)
    expect(profile.result).toContain('data-testid="cph-holder-none"')
    expect(profile.result).not.toContain('data-testid="cph-holder-holdings"')
  })

  test('Should still sign the user in when KRDS is unavailable', async () => {
    krds.replyNextWith({ status: 503, body: { message: 'loading' } })

    const { callback, profile } = await signInAndViewProfile()

    expect(callback.headers.location).toBe('/profile')
    expect(profile.statusCode).toBe(statusCodes.ok)
    expect(profile.result).toContain('data-testid="cph-holder-unchecked"')
  })

  test('Should still sign the user in when KRDS is not configured', async () => {
    const before = krds.requests.length
    config.set('krds.baseUrl', null)
    resetKrdsClient()

    const { profile } = await signInAndViewProfile()

    expect(krds.requests).toHaveLength(before)
    expect(profile.statusCode).toBe(statusCodes.ok)
    expect(profile.result).toContain('data-testid="cph-holder-unchecked"')
  })
})
