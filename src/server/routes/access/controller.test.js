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
    const { callback, get } = await signInAs({ returnUrl: '/' })

    expect(callback.statusCode).toBe(statusCodes.redirect)
    expect(callback.headers.location).toBe(
      '/access-confirmed?returnUrl=%2Fbusiness'
    )

    const page = await get(callback.headers.location)

    expect(page.statusCode).toBe(statusCodes.ok)
    expect(page.result).toContain('You are confirmed as the CPH holder')
    expect(page.result).toContain('for <strong>Hillside Farm Ltd</strong>')
    expect(page.result).toContain('12/345/0001 Hillside Farm')
    expect(page.result).toContain('12/345/0002 Brook Field')
    expect(page.result).not.toContain('44/112/0007')
    expect(page.result).toContain('What you can do as CPH holder')
    expect(page.result).toMatch(/href="\/business"[^>]*data-testid="continue"/)
  })

  test('Should name the holdings when KRDS cannot name the business', async () => {
    krds.failHoldingDetails()
    try {
      const { callback, get } = await signInAs()
      const page = await get(callback.headers.location)

      expect(page.result).toContain('for <strong>2 holdings</strong>')
    } finally {
      krds.failHoldingDetails(false)
    }
  })

  test('Should go to the business overview when a CPH holder signs in again', async () => {
    const { sub } = await signInAs({ returnUrl: '/' })

    const { callback } = await signInAs({ sub, returnUrl: '/' })

    expect(callback.headers.location).toBe('/business')
  })

  test('Should go where a CPH holder was going when they sign in again', async () => {
    const { sub } = await signInAs()

    const { callback } = await signInAs({ sub, returnUrl: '/profile' })

    expect(callback.headers.location).toBe('/profile')
  })

  test('Should keep where the user was going for after the confirmation', async () => {
    const { callback, get } = await signInAs({ returnUrl: '/cookies' })

    expect(callback.headers.location).toBe(
      '/access-confirmed?returnUrl=%2Fcookies'
    )

    const page = await get(callback.headers.location)
    expect(page.result).toMatch(/href="\/cookies"[^>]*data-testid="continue"/)
  })

  test('Should not continue to another site from the confirmation', async () => {
    const { get } = await signInAs()

    const page = await get('/access-confirmed?returnUrl=https://evil.example')

    expect(page.result).toMatch(/href="\/business"[^>]*data-testid="continue"/)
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

  describe('business overview', () => {
    test('Should show the business, its holdings and addresses', async () => {
      const { get } = await signInAs()

      const page = await get('/business')

      expect(page.statusCode).toBe(statusCodes.ok)
      expect(page.result).toContain('Business overview')
      expect(page.result).toMatch(
        /data-testid="business-name">Hillside Farm Ltd</
      )
      expect(page.result).toContain('12/345/0001')
      expect(page.result).toContain('Hillside Lane, Ashford, TN25 4AB')
      expect(page.result).toContain('12/345/0002')
      expect(page.result).toContain('Brook Street, Hamstreet, TN26 2HG')
      expect(page.result).not.toContain('44/112/0007')
      expect(page.result).not.toContain('data-testid="change-business"')
      expect(page.result).toContain('href="/business"')
      expect(page.result).toMatch(
        /Signed in as <strong>Ada Agent<\/strong> for Hillside Farm Ltd \(cph holder\)/
      )
      expect(page.result).not.toContain('href="/about"')
    })

    test('Should still list the holdings when KRDS has no details for them', async () => {
      krds.failHoldingDetails()
      try {
        const { get } = await signInAs()

        const page = await get('/business')

        expect(page.statusCode).toBe(statusCodes.ok)
        expect(page.result).toMatch(
          /data-testid="business-name">Business C1000001</
        )
        expect(page.result).toContain('Hillside Farm')
        expect(page.result).toContain('Brook Field')
      } finally {
        krds.failHoldingDetails(false)
      }
    })

    test('Should ask a CPH holder for several businesses which one first', async () => {
      const { get } = await signInAs({ email: 'partner@example.com' })

      const overview = await get('/business')
      expect(overview.headers.location).toBe('/choose-business')

      const choose = await get('/choose-business')
      expect(choose.statusCode).toBe(statusCodes.ok)
      expect(choose.result).toContain('Which business are you working for?')
      expect(choose.result).toContain('Hillside Farm Ltd')
      expect(choose.result).toContain('Valley Partners')
    })

    test('Should show the business the user chose', async () => {
      const { get, post } = await signInAsWithPost({
        email: 'partner@example.com'
      })
      const crumb = crumbFrom(await get('/choose-business'))

      const chosen = await post('/choose-business', {
        crumb,
        business: 'C2000002'
      })
      expect(chosen.headers.location).toBe('/business')

      const page = await get('/business')
      expect(page.result).toMatch(
        /data-testid="business-name">Valley Partners</
      )
      expect(page.result).toContain('55/666/0001')
      expect(page.result).not.toContain('12/345/0001')
      expect(page.result).toContain('data-testid="change-business"')
    })

    test('Should ask again when no business is chosen', async () => {
      const { get, post } = await signInAsWithPost({
        email: 'partner@example.com'
      })
      const crumb = crumbFrom(await get('/choose-business'))

      const response = await post('/choose-business', { crumb })

      expect(response.statusCode).toBe(400)
      expect(response.result).toContain('There is a problem')
      expect(response.result).toContain(
        'Select the business you are working for'
      )
    })

    test('Should skip choosing for a CPH holder of one business', async () => {
      const { get } = await signInAs()

      const page = await get('/choose-business')

      expect(page.headers.location).toBe('/business')
    })

    test('Should tell someone who is not a CPH holder they have no access', async () => {
      const { get } = await signInAs({ email: 'nobody@example.com' })

      for (const url of ['/business', '/choose-business']) {
        const page = await get(url)
        expect(page.headers.location).toBe('/no-access')
      }
      expect((await get('/profile')).result).not.toContain('href="/business"')
    })

    test('Should send someone to their profile when KRDS could not be checked', async () => {
      krds.replyNextWith({ status: 503, body: { message: 'loading' } })
      const { get } = await signInAs()

      for (const url of ['/business', '/choose-business']) {
        const page = await get(url)
        expect(page.headers.location).toBe('/profile')
      }
    })
  })

  async function signInAsWithPost(options) {
    const jar = createCookieJar()
    await signIn({
      server,
      provider,
      jar,
      claims: { sub: crypto.randomUUID(), email: options.email }
    })
    return {
      get: (url) => injectWithJar(server, jar, { method: 'GET', url }),
      post: (url, payload) =>
        injectWithJar(server, jar, { method: 'POST', url, payload })
    }
  }

  function crumbFrom(response) {
    return /name="crumb" value="([^"]+)"/.exec(response.result)[1]
  }

  test.each([
    '/access-confirmed',
    '/no-access',
    '/business',
    '/choose-business'
  ])('Should send a signed-out visitor to %s to sign in first', async (url) => {
    const response = await server.inject({ method: 'GET', url })

    expect(response.statusCode).toBe(statusCodes.redirect)
    expect(response.headers.location).toContain('/auth/login')
  })
})
