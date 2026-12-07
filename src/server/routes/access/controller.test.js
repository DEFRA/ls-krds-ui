import crypto from 'node:crypto'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { resetDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import { resetKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  FAKE_SERVICE_ID,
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

// US-EXT-01: where the user lands after sign-in, as in the prototype.
describe('#access after sign-in', () => {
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

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })

  /** Signs in as a user KRDS has never seen, unless `sub` is given. */
  async function signInAs({
    sub = crypto.randomUUID(),
    email = 'agent@example.com',
    returnUrl
  } = {}) {
    const jar = createCookieJar()
    const { callback } = await signIn({
      server,
      provider,
      jar,
      returnUrl,
      claims: { sub, email }
    })
    const get = (url) => injectWithJar(server, jar, { method: 'GET', url })
    return { callback, get, sub }
  }

  test('Should confirm the CPH holder role on the first sign-in that matches', async () => {
    const { callback, get } = await signInAs()

    expect(callback.statusCode).toBe(statusCodes.redirect)
    expect(callback.headers.location).toBe(
      '/access-confirmed?returnUrl=%2Fprofile'
    )

    const page = await get(callback.headers.location)

    expect(page.statusCode).toBe(statusCodes.ok)
    expect(page.result).toContain('You are confirmed as the CPH holder')
    expect(page.result).toContain('2 holdings')
    expect(page.result).toContain('12/345/0001 Hillside Farm')
    expect(page.result).toContain('12/345/0002 Brook Field')
    expect(page.result).not.toContain('44/112/0007')
    expect(page.result).toContain('What you can do as CPH holder')
    expect(page.result).toMatch(/href="\/profile"[^>]*data-testid="continue"/)
  })

  test('Should go straight on when a CPH holder signs in again', async () => {
    const { sub } = await signInAs()

    const { callback } = await signInAs({ sub })

    expect(callback.headers.location).toBe('/profile')
  })

  test('Should keep where the user was going for after the confirmation', async () => {
    const { callback, get } = await signInAs({ returnUrl: '/about' })

    expect(callback.headers.location).toBe(
      '/access-confirmed?returnUrl=%2Fabout'
    )

    const page = await get(callback.headers.location)
    expect(page.result).toMatch(/href="\/about"[^>]*data-testid="continue"/)
  })

  test('Should not continue to another site from the confirmation', async () => {
    const { get } = await signInAs()

    const page = await get('/access-confirmed?returnUrl=https://evil.example')

    expect(page.result).toMatch(/href="\/profile"[^>]*data-testid="continue"/)
  })

  test('Should say the user cannot use the service when no CPH holder matches', async () => {
    const { callback, get } = await signInAs({ email: 'nobody@example.com' })

    expect(callback.headers.location).toBe('/no-access')

    const page = await get('/no-access')

    expect(page.statusCode).toBe(statusCodes.ok)
    expect(page.result).toContain(
      'You cannot use this service with this email address'
    )
    expect(page.result).toContain('<strong>nobody@example.com</strong>')
    expect(page.result).toContain('href="/signout"')
  })

  test('Should go where the user was going when KRDS cannot be checked', async () => {
    krds.replyNextWith({ status: 503, body: { message: 'loading' } })

    const { callback, get } = await signInAs()

    expect(callback.headers.location).toBe('/profile')
    expect((await get('/no-access')).headers.location).toBe('/profile')
  })

  test('Should not show the confirmation to someone who is not a CPH holder', async () => {
    const { get } = await signInAs({ email: 'nobody@example.com' })

    const page = await get('/access-confirmed')

    expect(page.statusCode).toBe(statusCodes.redirect)
    expect(page.headers.location).toBe('/profile')
  })

  test('Should not tell a CPH holder they have no access', async () => {
    const { get } = await signInAs()

    const page = await get('/no-access')

    expect(page.statusCode).toBe(statusCodes.redirect)
    expect(page.headers.location).toBe('/profile')
  })

  test.each(['/access-confirmed', '/no-access'])(
    'Should send a signed-out visitor to %s to sign in first',
    async (url) => {
      const response = await server.inject({ method: 'GET', url })

      expect(response.statusCode).toBe(statusCodes.redirect)
      expect(response.headers.location).toContain('/auth/login')
    }
  )
})
