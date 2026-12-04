/** Reject incomplete real-provider settings without including secret values. */
export function validateOidcConfig({ environment, appBaseUrl, oidc }) {
  if (
    ['test', 'perf-test', 'ext-test', 'prod'].includes(environment) &&
    oidc.provider !== 'defra-ci'
  ) {
    throw new Error('OIDC_PROVIDER must be defra-ci in this CDP environment')
  }

  if (oidc.provider !== 'defra-ci') {
    return
  }

  if (!oidc.requireNonce) {
    throw new Error('OIDC_REQUIRE_NONCE must be true for Defra CI')
  }
  if (!oidc.clientId?.trim()) {
    throw new Error('OIDC_CLIENT_ID is required for Defra CI')
  }
  if (!oidc.clientSecret?.trim() || oidc.clientSecret === 'test_value') {
    throw new Error(
      'OIDC_CLIENT_SECRET must be set to the LIS registration secret'
    )
  }

  for (const [name, value] of [
    ['APP_BASE_URL', appBaseUrl],
    ['OIDC_DISCOVERY_URL', oidc.discoveryUrl]
  ]) {
    let url
    try {
      url = new URL(value)
    } catch {
      throw new Error(`${name} must be an HTTPS URL for Defra CI`)
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname.includes('cdp-defra-id-stub')
    ) {
      throw new Error(`${name} must be a real HTTPS endpoint for Defra CI`)
    }
  }

  if (
    !oidc.redirectPath.startsWith('/') ||
    oidc.redirectPath.startsWith('//') ||
    // URL parsing strips tabs and newlines before resolving the origin.
    // eslint-disable-next-line no-control-regex
    /[\\\u0000-\u001f\u007f]/.test(oidc.redirectPath) ||
    oidc.redirectPath.includes('?') ||
    oidc.redirectPath.includes('#') ||
    new URL(oidc.redirectPath, appBaseUrl).origin !== new URL(appBaseUrl).origin
  ) {
    throw new Error('OIDC_REDIRECT_PATH must be a path on this service')
  }
}
