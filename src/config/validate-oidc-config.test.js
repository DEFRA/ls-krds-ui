import { validateOidcConfig } from './validate-oidc-config.js'

const settings = {
  environment: 'test',
  appBaseUrl: 'https://ls-krds-ui.test.cdp-int.defra.cloud',
  oidc: {
    provider: 'defra-ci',
    discoveryUrl: 'https://identity.example/.well-known/openid-configuration',
    clientId: 'lis-client',
    clientSecret: 'synthetic-lis-secret',
    requireNonce: true,
    redirectPath: '/sso'
  }
}

describe('Defra CI configuration', () => {
  test('accepts an HTTPS service with the LIS registration', () => {
    expect(() => validateOidcConfig(settings)).not.toThrow()
  })

  test.each(['test', 'perf-test', 'ext-test', 'prod'])(
    'rejects the stub in CDP %s',
    (environment) => {
      expect(() =>
        validateOidcConfig({
          ...settings,
          environment,
          oidc: { ...settings.oidc, provider: 'stub' }
        })
      ).toThrow('OIDC_PROVIDER')
    }
  )

  test('allows the local and dev stub nonce workaround', () => {
    for (const environment of ['local', 'dev']) {
      expect(() =>
        validateOidcConfig({
          environment,
          appBaseUrl: 'http://localhost:3000',
          oidc: { provider: 'stub', requireNonce: false }
        })
      ).not.toThrow()
    }
  })

  test.each([
    ['requireNonce', false, 'OIDC_REQUIRE_NONCE'],
    ['clientId', '', 'OIDC_CLIENT_ID'],
    ['clientSecret', null, 'OIDC_CLIENT_SECRET'],
    ['clientSecret', 'test_value', 'OIDC_CLIENT_SECRET'],
    ['discoveryUrl', 'http://localhost:3200/discovery', 'OIDC_DISCOVERY_URL'],
    [
      'discoveryUrl',
      'https://cdp-defra-id-stub.dev.cdp-int.defra.cloud/discovery',
      'OIDC_DISCOVERY_URL'
    ],
    ['redirectPath', '//another.example/sso', 'OIDC_REDIRECT_PATH'],
    ['redirectPath', '/\\another.example/sso', 'OIDC_REDIRECT_PATH']
  ])('rejects invalid %s configuration', (key, value, message) => {
    expect(() =>
      validateOidcConfig({
        ...settings,
        oidc: { ...settings.oidc, [key]: value }
      })
    ).toThrow(message)
  })

  test('rejects an HTTP callback origin', () => {
    expect(() =>
      validateOidcConfig({
        ...settings,
        appBaseUrl: 'http://ls-krds-ui.test.cdp-int.defra.cloud'
      })
    ).toThrow('APP_BASE_URL')
  })

  test.each(
    Array.from({ length: 33 }, (_, index) => (index === 32 ? 127 : index))
  )(
    'rejects callback paths containing ASCII control character %i',
    (character) => {
      expect(() =>
        validateOidcConfig({
          ...settings,
          oidc: {
            ...settings.oidc,
            redirectPath: `/${String.fromCharCode(character)}/another.example/sso`
          }
        })
      ).toThrow('OIDC_REDIRECT_PATH')
    }
  )

  test('accepts a nested callback path on this service', () => {
    expect(() =>
      validateOidcConfig({
        ...settings,
        oidc: { ...settings.oidc, redirectPath: '/auth/sso' }
      })
    ).not.toThrow()
  })
})
