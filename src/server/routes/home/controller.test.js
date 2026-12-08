import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { resetDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  FAKE_SERVICE_ID,
  startFakeOidcProvider
} from '#/test-helpers/fake-oidc-provider.js'
import { createCookieJar, signIn } from '#/test-helpers/sign-in.js'
import { injectWithJar } from '#/test-helpers/sign-in.js'

describe('#homeController', () => {
  let server
  let provider

  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    config.set('appBaseUrl', 'http://localhost:3000')
    config.set('auth.oidc.discoveryUrl', provider.discoveryUrl)
    config.set('auth.oidc.clientId', FAKE_CLIENT_ID)
    config.set('auth.oidc.clientSecret', FAKE_CLIENT_SECRET)
    config.set('auth.oidc.serviceId', FAKE_SERVICE_ID)
    resetDefraIdClient()

    server = await createServer()
    await server.initialize()
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    resetDefraIdClient()
  })

  test('Should show the start page to a visitor who is not signed in', async () => {
    const { result, statusCode } = await server.inject({
      method: 'GET',
      url: '/'
    })

    expect(statusCode).toBe(statusCodes.ok)
    expect(result).toContain('Start | Manage access to your livestock business')
    expect(result).toContain('Manage access to your livestock business</h1>')
    expect(result).toContain('Before you start')
    expect(result).toMatch(/href="\/auth\/login"[^>]*data-testid="start-now"/)
    expect(result).not.toContain('href="/profile"')
  })

  test('Should send a signed-in user straight to the business overview', async () => {
    const jar = createCookieJar()
    await signIn({ server, provider, jar, returnUrl: '/' })

    const response = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/'
    })

    expect(response.statusCode).toBe(statusCodes.redirect)
    expect(response.headers.location).toBe('/business')
  })
})
