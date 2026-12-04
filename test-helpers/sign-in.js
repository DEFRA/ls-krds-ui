// Helpers for driving sign-in through the fake OIDC provider in route tests.

/** Keeps cookies between injected requests, like a browser would. */
export function createCookieJar() {
  const cookies = new Map()

  return {
    store(response) {
      const setCookie = response.headers['set-cookie'] ?? []
      for (const header of [setCookie].flat()) {
        const [pair] = header.split(';')
        const index = pair.indexOf('=')
        const name = pair.slice(0, index)
        const value = pair.slice(index + 1)
        if (value) {
          cookies.set(name, value)
        } else {
          cookies.delete(name)
        }
      }
      return response
    },
    header() {
      return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    },
    get(name) {
      return cookies.get(name)
    }
  }
}

/** Injects a request with the jar's cookies, storing any it sets. */
export async function injectWithJar(server, jar, options) {
  return jar.store(
    await server.inject({
      ...options,
      headers: { ...options.headers, cookie: jar.header() }
    })
  )
}

/**
 * Runs the whole sign-in through the fake provider.
 * @param {object} options
 * @param {import('@hapi/hapi').Server} options.server
 * @param {Awaited<ReturnType<typeof import('./fake-oidc-provider.js').startFakeOidcProvider>>} options.provider
 * @param {ReturnType<typeof createCookieJar>} options.jar
 * @param {string} [options.returnUrl]
 * @param {object} [options.claims] - Overrides for the ID token claims.
 * @param {object} [options.issueOptions] - Passed to the provider's issueCode,
 *   e.g. `signWith` or `serviceId`, to test rejections.
 */
export async function signIn({
  server,
  provider,
  jar,
  returnUrl = '/profile',
  claims,
  issueOptions = {}
}) {
  const login = await injectWithJar(server, jar, {
    method: 'GET',
    url: `/auth/login?returnUrl=${encodeURIComponent(returnUrl)}`
  })
  const authorizeUrl = new URL(login.headers.location)
  const code = provider.issueCode({
    nonce: authorizeUrl.searchParams.get('nonce'),
    codeChallenge: authorizeUrl.searchParams.get('code_challenge'),
    claims,
    ...issueOptions
  })
  const state = authorizeUrl.searchParams.get('state')

  return {
    state,
    code,
    callback: await injectWithJar(server, jar, {
      method: 'GET',
      url: `/sso?code=${code}&state=${state}`
    })
  }
}
