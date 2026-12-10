// Client for the Keeper Reference Data Service (KRDS, ls-keeper-data-api).
//
// POST /api/v2/user-accounts is called on every sign-in. KRDS creates or
// refreshes the user's account from their identity claims and rebuilds their
// CPH associations by matching the email address against the CPH holder
// records mastered in SAM (LKPR-391, US-EXT-01).
//
// GET /api/v2/holdings/{county}/{parish}/{holding} gives a holding's address
// and parties, used for the business overview.
//
// POST /api/v2/delegations invites a person to be a delegate (LKPR-394), and
// GET lists the people who have been.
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
 * @property {string | null} partyId - The SAM party that holds the CPH (its
 *   customer number).
 */

/**
 * @typedef {object} KrdsAccount
 * @property {string} id - The KRDS user account id.
 * @property {CphHolding[]} cphHolderHoldings - Holdings where the user is the
 *   CPH holder. Empty when their email matches no CPH holder record in SAM.
 * @property {string | null} associationsRefreshedAt
 * @property {boolean} created - True when KRDS created the account on this
 *   call (201), meaning this is the user's first sign-in.
 * @property {import('./businesses.js').Business[]} [businesses] - The
 *   holdings grouped by business, added at sign-in.
 */

/**
 * @typedef {object} HoldingDetail
 * @property {string} cphNumber
 * @property {string | null} name
 * @property {string | null} address - One line, e.g. "Hillside Lane, Ashford, TN25 4AB".
 * @property {{ customerNumber: string, name: string | null }[]} parties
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
 * Maps a KRDS HoldingDetail to what this service shows.
 * @param {Record<string, any>} body
 * @returns {HoldingDetail}
 */
export function toHoldingDetail(body) {
  const address = body?.location?.address ?? {}
  const associations = Array.isArray(body?.associations)
    ? body.associations
    : []

  return {
    cphNumber: asText(body?.identifier) ?? '',
    name: asText(body?.name),
    address:
      [
        address.addressLine1,
        address.addressLine2,
        address.locality,
        address.postTown,
        address.postcode
      ]
        .map(asText)
        .filter(Boolean)
        .join(', ') || null,
    parties: associations
      .filter((association) => asText(association?.customerNumber))
      .map((association) => ({
        customerNumber: association.customerNumber,
        name: asText(association.name)
      }))
  }
}

/**
 * @typedef {object} Delegation
 * @property {string | null} id
 * @property {string} name
 * @property {string} email - In lower case.
 * @property {string} role
 * @property {string} status - e.g. invited or expired.
 * @property {string[]} cphNumbers
 * @property {string | null} invitedBy
 * @property {string | null} sent
 * @property {string | null} expires
 */

/**
 * @param {Record<string, unknown>} body - A KRDS DelegationDto.
 * @returns {Delegation}
 */
function toDelegation(body) {
  return {
    id: asText(body?.id),
    name: asText(body?.delegateName) ?? '',
    email: asText(body?.delegateEmail) ?? '',
    role: asText(body?.role) ?? '',
    status: asText(body?.status) ?? '',
    cphNumbers: Array.isArray(body?.cphNumbers) ? body.cphNumbers : [],
    invitedBy: asText(body?.invitedBy),
    sent: asText(body?.createdDate),
    expires: asText(body?.invitationExpiresDate)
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
  const base = `${baseUrl.replace(/\/+$/, '')}/`
  const authorization =
    clientId && clientSecret
      ? `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`
      : null

  /**
   * Calls KRDS and parses the JSON answer. Error bodies are never read: KRDS
   * validation errors can echo the claims.
   * @param {string} name - Used in error messages, e.g. "user-accounts".
   * @param {URL} url
   * @param {RequestInit} [init]
   * @returns {Promise<{ status: number, body: any }>}
   */
  async function requestJson(name, url, init = {}) {
    let response
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          ...init.headers,
          ...getHeaders(),
          accept: 'application/json',
          ...(init.body && { 'content-type': 'application/json' }),
          ...(authorization && { authorization })
        },
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch (error) {
      throw new KrdsError(`Request to KRDS ${name} failed`, { cause: error })
    }

    if (!response.ok) {
      throw new KrdsError(`KRDS ${name} returned ${response.status}`, {
        status: response.status
      })
    }

    try {
      return { status: response.status, body: await response.json() }
    } catch (error) {
      throw new KrdsError(`KRDS ${name} returned a body that is not JSON`, {
        status: response.status,
        cause: error
      })
    }
  }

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
    const { status, body } = await requestJson(
      'user-accounts',
      new URL('api/v2/user-accounts', base),
      {
        method: 'POST',
        body: JSON.stringify({
          sub,
          email,
          given_name: givenName,
          family_name: familyName
        })
      }
    )

    return toKrdsAccount(body, { created: status === 201 })
  }

  /**
   * Gets a holding's details from the SAM read model, including its address
   * and the parties associated with it.
   * @param {string} cphNumber - e.g. 12/345/0001.
   * @returns {Promise<HoldingDetail>}
   */
  async function getHoldingDetail(cphNumber) {
    const path = cphNumber.split('/').map(encodeURIComponent).join('/')
    const { body } = await requestJson(
      'holdings',
      new URL(`api/v2/holdings/${path}`, base)
    )

    return toHoldingDetail(body)
  }

  /**
   * Invites a person to be a delegate (LKPR-394). KRDS checks the delegator is
   * the CPH holder for every holding, and records the invitation in its audit
   * trail. The invitation grants no access until it's accepted.
   * @param {object} invitation
   * @param {string} invitation.delegatorAccountId - The inviter's KRDS account id.
   * @param {string} invitation.businessId
   * @param {string} invitation.delegateName
   * @param {string} invitation.delegateEmail
   * @param {string[]} invitation.cphNumbers
   * @returns {Promise<{ invitationExpiresDate: string | null }>}
   * @throws {KrdsError} With status 409 if the person already has access to
   *   the business or an invitation waiting.
   */
  async function createDelegation({
    delegatorAccountId,
    businessId,
    delegateName,
    delegateEmail,
    cphNumbers
  }) {
    const { body } = await requestJson(
      'delegations',
      new URL('api/v2/delegations', base),
      {
        method: 'POST',
        body: JSON.stringify({
          delegatorAccountId,
          businessId,
          delegateName,
          delegateEmail,
          cphNumbers
        })
      }
    )

    return { invitationExpiresDate: asText(body?.invitationExpiresDate) }
  }

  /**
   * Lists the people who have, or have been invited to have, delegated access
   * to a business. KRDS checks the account is a CPH holder for it.
   * @param {{ accountId: string, businessId: string }} query
   * @returns {Promise<Delegation[]>}
   */
  async function listDelegations(query) {
    const url = new URL('api/v2/delegations', base)
    url.search = new URLSearchParams(query).toString()
    const { body } = await requestJson('delegations', url)

    return Array.isArray(body) ? body.map(toDelegation) : []
  }

  /** The API verifies the ID token independently; identity never comes from browser input. */
  async function getInvitation(invitationId, idToken) {
    const { body } = await requestJson(
      'invitation',
      new URL(`api/v2/delegations/${encodeURIComponent(invitationId)}`, base),
      { headers: { 'X-Defra-Id-Token': idToken } }
    )
    if (!body?.invitation || !Array.isArray(body.holdings)) {
      throw new KrdsError('KRDS invitation returned invalid details')
    }
    return body
  }

  return {
    getInvitation,
    async acceptInvitation(invitationId, idToken) {
      await requestJson(
        'invitation-response',
        new URL(
          `api/v2/delegations/${encodeURIComponent(invitationId)}/accept`,
          base
        ),
        { method: 'POST', headers: { 'X-Defra-Id-Token': idToken } }
      )
    },
    async declineInvitation(invitationId, idToken) {
      await requestJson(
        'invitation-response',
        new URL(
          `api/v2/delegations/${encodeURIComponent(invitationId)}/decline`,
          base
        ),
        { method: 'POST', headers: { 'X-Defra-Id-Token': idToken } }
      )
    },
    async getMyDelegations(idToken) {
      const { body } = await requestJson(
        'my-delegations',
        new URL('api/v2/delegations/mine', base),
        { headers: { 'X-Defra-Id-Token': idToken } }
      )
      if (!Array.isArray(body)) {
        throw new KrdsError('Invalid delegated holdings')
      }
      return body
    },
    ensureUserAccount,
    getHoldingDetail,
    createDelegation,
    listDelegations
  }
}
