// Never pass an authentication error itself to the logger: JOSE errors can
// contain decoded claims, and provider/network errors can contain credentials.
const CATEGORIES = new Set([
  'network',
  'provider_response',
  'invalid_response',
  'configuration',
  'token_verification'
])

const CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_JWT_EXPIRED',
  'ERR_JWT_CLAIM_VALIDATION_FAILED',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
  'ERR_JWS_INVALID',
  'ERR_JWT_INVALID',
  'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JWKS_NO_MATCHING_KEY',
  'ERR_JWKS_TIMEOUT',
  'ERR_JWKS_INVALID',
  'ERR_JWK_INVALID',
  'nonce_missing',
  'nonce_mismatch',
  'subject_missing',
  'service_id_mismatch'
])

/** Return only fixed categories/codes and a numeric HTTP status, never PII. */
export function getAuthDiagnostic(error) {
  const diagnostic = {
    category: CATEGORIES.has(error?.category) ? error.category : 'unexpected'
  }
  if (
    Number.isInteger(error?.statusCode) &&
    error.statusCode >= 300 &&
    error.statusCode <= 599
  ) {
    diagnostic.statusCode = error.statusCode
  }
  for (const candidate of [error, error?.cause, error?.cause?.cause]) {
    if (CODES.has(candidate?.code)) {
      diagnostic.code = candidate.code
      break
    }
    if (['TimeoutError', 'AbortError'].includes(candidate?.name)) {
      diagnostic.code = 'request_timeout'
      break
    }
  }
  return diagnostic
}
