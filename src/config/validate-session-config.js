const LOCAL_COOKIE_PASSWORD = 'the-password-must-be-at-least-32-characters-long'

/** Deployed authentication must use private cookies and a shared session cache. */
export function validateSessionConfig({ environment, session }) {
  if (environment === 'local') {
    return
  }

  if (
    typeof session.cookie.password !== 'string' ||
    session.cookie.password.length < 32 ||
    session.cookie.password === LOCAL_COOKIE_PASSWORD
  ) {
    throw new Error(
      'SESSION_COOKIE_PASSWORD must be a private secret of at least 32 characters in CDP'
    )
  }
  if (!session.cookie.secure) {
    throw new Error('SESSION_COOKIE_SECURE must be true in CDP')
  }
  if (session.cache.engine !== 'redis') {
    throw new Error('SESSION_CACHE_ENGINE must be redis in CDP')
  }
}
