import { getAuthDiagnostic } from './diagnostics.js'
import { OidcError } from './oidc-client.js'

describe('safe authentication diagnostics', () => {
  test('reports provider status without logging the response or URL', () => {
    const error = new OidcError('https://identity.example/?secret=PRIVATE', {
      category: 'provider_response',
      statusCode: 401
    })
    error.response = { error_description: 'private@example.com' }
    expect(getAuthDiagnostic(error)).toEqual({
      category: 'provider_response',
      statusCode: 401
    })
  })

  test.each([
    ['network', 'ENOTFOUND'],
    ['token_verification', 'ERR_JWT_CLAIM_VALIDATION_FAILED'],
    ['token_verification', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED'],
    ['token_verification', 'nonce_mismatch']
  ])('reports allowlisted %s codes: %s', (category, code) => {
    const cause = Object.assign(
      new Error('private@example.com PRIVATE_TOKEN'),
      {
        code,
        payload: { email: 'private@example.com' }
      }
    )
    expect(
      getAuthDiagnostic(new OidcError('PRIVATE', { category, cause }))
    ).toEqual({ category, code })
  })

  test('finds a network error inside the fetch cause', () => {
    const cause = new Error('PRIVATE', {
      cause: Object.assign(new Error('PRIVATE'), { code: 'ECONNREFUSED' })
    })
    expect(
      getAuthDiagnostic(
        new OidcError('PRIVATE', { category: 'network', cause })
      )
    ).toEqual({ category: 'network', code: 'ECONNREFUSED' })
  })

  test('reports timeouts without their free-text messages', () => {
    const cause = new DOMException('PRIVATE_TOKEN', 'TimeoutError')
    expect(
      getAuthDiagnostic(
        new OidcError('PRIVATE', { category: 'network', cause })
      )
    ).toEqual({ category: 'network', code: 'request_timeout' })
  })

  test.each([
    undefined,
    new Error('PRIVATE_TOKEN'),
    {
      category: 'private@example.com',
      code: 'PRIVATE_TOKEN',
      statusCode: 'PRIVATE',
      cause: {
        code: 'PRIVATE_SECRET',
        payload: { email: 'private@example.com' }
      }
    }
  ])('drops unexpected values and all raw error details', (error) => {
    expect(getAuthDiagnostic(error)).toEqual({ category: 'unexpected' })
  })
})
