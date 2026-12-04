import { validateSessionConfig } from './validate-session-config.js'

const session = {
  cookie: {
    password: 'synthetic-private-session-secret-for-testing',
    secure: true
  },
  cache: { engine: 'redis' }
}

describe('deployed session configuration', () => {
  test.each(['dev', 'test', 'perf-test', 'ext-test', 'prod'])(
    'accepts secure Redis sessions in %s',
    (environment) => {
      expect(() =>
        validateSessionConfig({ environment, session })
      ).not.toThrow()
    }
  )

  test.each(['', 'short', 'the-password-must-be-at-least-32-characters-long'])(
    'rejects missing, weak or public cookie passwords',
    (password) => {
      expect(() =>
        validateSessionConfig({
          environment: 'test',
          session: { ...session, cookie: { ...session.cookie, password } }
        })
      ).toThrow('SESSION_COOKIE_PASSWORD')
    }
  )

  test('rejects non-secure cookies in CDP', () => {
    expect(() =>
      validateSessionConfig({
        environment: 'dev',
        session: { ...session, cookie: { ...session.cookie, secure: false } }
      })
    ).toThrow('SESSION_COOKIE_SECURE')
  })

  test('rejects per-instance memory sessions in CDP', () => {
    expect(() =>
      validateSessionConfig({
        environment: 'prod',
        session: { ...session, cache: { engine: 'memory' } }
      })
    ).toThrow('SESSION_CACHE_ENGINE')
  })

  test('keeps local development possible without Redis or HTTPS', () => {
    expect(() =>
      validateSessionConfig({
        environment: 'local',
        session: {
          cookie: { password: 'local', secure: false },
          cache: { engine: 'memory' }
        }
      })
    ).not.toThrow()
  })
})
