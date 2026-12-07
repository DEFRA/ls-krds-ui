// Client for the Keeper Reference Data Service (KRDS, ls-keeper-data-api).
//
// POST /api/v2/user-accounts is called on every sign-in. KRDS creates or
// refreshes the user's account from their identity claims and rebuilds their
// CPH associations by matching the email address against the CPH holder
// records mastered in SAM (LKPR-391, US-EXT-01).
//
// KRDS accepts Basic auth with a client id and secret from its access control
// list. Request bodies are snake_case; responses are camelCase.

/** The SAM party role that makes someone the CPH holder. */
export const CPH_HOLDER_ROLE = 'holder'

export class KrdsError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, cause?: unknown }} [options]
   */
  constructor(message, { status, cause } = {}) {
    super(message, { cause })
    this.name = 'KrdsError'
    this.status = status ?? null
  }
}

/**
 * @typedef {object} CphHolding
 * @property {string} cphNumber - e.g. 12/345/0001.
 * @property {string | null} holdingName
 * @property {string | null} holdingId
 * @property {string | null} partyId - The SAM party that holds the CPH.
 */

/**
 * @typedef {object} KrdsAccount
 * @property {string} id - The KRDS user account id.
 * @property {CphHolding[]} cphHolderHoldings - Holdings where the user is the
 *   CPH holder. Empty when their email matches no CPH holder record in SAM.
 * @property {string | null} associationsRefreshedAt
 * @property {boolean} created - True when KRDS created the account on this
 *   call (201), meaning this is the user's first sign-in.
 */

const asText = (value) => (typeof value === 'string' ? value : null)

/**
 * Maps a KRDS user account to what this service keeps. Only associations with
 * the holder role count: KRDS can be configured to return other party roles,
 * such as owner, which do not make someone the CPH holder.
 * @param {Record<string, unknown>} body - A KRDS UserAccountDto.
 * @param {{ created?: boolean }} [options]
 * @returns {KrdsAccount}
 */
export function toKrdsAccount(body, { created = false } = {}) {
  const associations = Array.isArray(body?.cphAssociations)
    ? body.cphAssociations
    : []

  return {
    id: asText(body?.id) ?? '',
    cphHolderHoldings: associations
      .filter(
        (association) =>
          asText(association?.role)?.toLowerCase() === CPH_HOLDER_ROLE &&
          asText(association?.cphNumber)
      )
      .map((association) => ({
        cphNumber: association.cphNumber,
        holdingName: asText(association.holdingName),
        holdingId: asText(association.holdingId),
        partyId: asText(association.partyId)
      })),
    associationsRefreshedAt: asText(body?.associationsRefreshedDate),
    created
  }
}

/**
 * @param {object} options
 * @param {string} options.baseUrl - KRDS origin, with or without a trailing slash.
 * @param {string | null} options.clientId
 * @param {string | null} options.clientSecret
 * @param {number} [options.timeoutMs]
 * @param {() => Record<string, string>} [options.getHeaders] - Extra headers
 *   per request, such as the tracing header.
 */
export function createKrdsClient({
  baseUrl,
  clientId,
  clientSecret,
  timeoutMs = 5000,
  getHeaders = () => ({})
}) {
  const userAccountsUrl = new URL(
    'api/v2/user-accounts',
    `${baseUrl.replace(/\/+$/, '')}/`
  )
  const authorization =
    clientId && clientSecret
      ? `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
      : null

  /**
   * Creates or refreshes the user's KRDS account and rebuilds their CPH
   * associations from SAM.
   * @param {object} claims
   * @param {string} claims.sub
   * @param {string} claims.email
   * @param {string} claims.givenName
   * @param {string} claims.familyName
   * @returns {Promise<KrdsAccount>}
   */
  async function ensureUserAccount({ sub, email, givenName, familyName }) {
    let response
    try {
      response = await fetch(userAccountsUrl, {
        method: 'POST',
        headers: {
          ...getHeaders(),
          accept: 'application/json',
          'content-type': 'application/json',
          ...(authorization && { authorization })
        },
        body: JSON.stringify({
          sub,
          email,
          given_name: givenName,
          family_name: familyName
        }),
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (error) {
      throw new KrdsError('Request to KRDS user-accounts failed', {
        cause: error
      })
    }

    if (!response.ok) {
      // The body is not read: KRDS validation errors can echo the claims.
      throw new KrdsError(`KRDS user-accounts returned ${response.status}`, {
        status: response.status
      })
    }

    let body
    try {
      body = await response.json()
    } catch (error) {
      throw new KrdsError(
        'KRDS user-accounts returned a body that is not JSON',
        {
          status: response.status,
          cause: error
        }
      )
    }

    return toKrdsAccount(body, { created: response.status === 201 })
  }

  return { ensureUserAccount }
}
