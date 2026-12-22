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
// POST /api/v2/delegations invites a person to be a delegate (LKPR-394) or a
// keeper administrator (LKPR-392). POST /api/v2/delegations/eligibility checks
// a person can be appointed, and records it if they can't (LKPR-392).
// PUT /api/v2/delegations/{id}/role promotes a delegate to keeper administrator
// on some of their holdings (LKPR-433).
// GET /api/v2/delegations/people lists everyone with access to a business: its
// CPH holders, keeper administrators and delegates (LKPR-436).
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
 *   businesses the user administers, as CPH holder or keeper administrator,
 *   added at sign-in.
 * @property {boolean} [hasDelegatedAccess] - True if the user is an active
 *   delegate for someone, added at sign-in.
 */

/**
 * @typedef {object} HoldingDetail
 * @property {string} cphNumber
 * @property {string | null} name
 * @property {string | null} address - One line, e.g. "Hillside Lane, Ashford, TN25 4AB".
 * @property {{ customerNumber: string, name: string | null }[]} parties
 */

const asText = (value) => (typeof value === 'string' ? value : null)
const asTexts = (value) =>
  Array.isArray(value) ? value.filter((item) => asText(item)) : []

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
 * @typedef {object} Person
 * @property {string | null} id - The delegation, or null for a CPH holder.
 * @property {string} name
 * @property {string} email
 * @property {string} role - cph-holder, keeper-administrator or delegate.
 * @property {string} status - active, invited or expired.
 * @property {string[]} cphNumbers
 * @property {string[]} keeperAdministratorCphNumbers - The holdings a
 *   delegate has been promoted on, or all of a keeper administrator's.
 * @property {string | null} lastSignIn - Null for an invitation, and for
 *   anyone who hasn't signed in yet.
 * @property {string | null} invitedBy
 * @property {string | null} sent
 * @property {string | null} expires
 */

/**
 * @param {Record<string, unknown>} body - A KRDS PersonWithAccessDto.
 * @returns {Person}
 */
export function toPerson(body) {
  return {
    id: asText(body?.delegationId),
    name: asText(body?.name) ?? '',
    email: asText(body?.email) ?? '',
    role: asText(body?.role) ?? '',
    status: asText(body?.status) ?? '',
    cphNumbers: asTexts(body?.cphNumbers),
    keeperAdministratorCphNumbers: asTexts(body?.keeperAdministratorCphNumbers),
    lastSignIn: asText(body?.lastSignInDate),
    invitedBy: asText(body?.invitedBy),
    sent: asText(body?.invitationSentDate),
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
   * Invites a person to be a delegate (LKPR-394) or a keeper administrator
   * (LKPR-392). KRDS checks the delegator administers every holding, as its
   * CPH holder or a keeper administrator, and records the invitation in its
   * audit trail. The invitation grants no access until it's accepted.
   * @param {object} invitation
   * @param {string} invitation.delegatorAccountId - The inviter's KRDS account id.
   * @param {string} invitation.businessId
   * @param {string} invitation.delegateName
   * @param {string} invitation.delegateEmail
   * @param {string[]} invitation.cphNumbers
   * @param {'delegate' | 'keeper-administrator'} invitation.role
   * @returns {Promise<{ invitationExpiresDate: string | null }>}
   * @throws {KrdsError} With status 409 if the person already has access to
   *   the business or an invitation waiting, or 400 if they're the delegator.
   */
  async function createDelegation({
    delegatorAccountId,
    businessId,
    delegateName,
    delegateEmail,
    cphNumbers,
    role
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
          cphNumbers,
          role
        })
      }
    )

    return { invitationExpiresDate: asText(body?.invitationExpiresDate) }
  }

  /**
   * Checks a person can be appointed to a business (LKPR-392, US-KA-01 AC2).
   * They can't be the appointer, or already have access or an invitation
   * waiting. KRDS records a refusal in its audit trail (AC4).
   * @param {object} appointment
   * @param {string} appointment.appointerAccountId
   * @param {string} appointment.businessId
   * @param {string} appointment.name
   * @param {string} appointment.email
   * @param {'delegate' | 'keeper-administrator'} appointment.role
   * @returns {Promise<{ eligible: boolean, reason: 'self' | 'existing' | null }>}
   */
  async function checkAppointment(appointment) {
    const { body } = await requestJson(
      'eligibility',
      new URL('api/v2/delegations/eligibility', base),
      { method: 'POST', body: JSON.stringify(appointment) }
    )

    return {
      eligible: body?.eligible === true,
      reason: asText(body?.reason)
    }
  }

  /**
   * Changes a person's role on some of their holdings (LKPR-433), or on one
   * when it's back to a delegate (LKPR-438).
   * KRDS checks the actor administers them, and records the change in its
   * audit trail. Their role on other holdings doesn't change.
   * @param {string} delegationId
   * @param {object} change
   * @param {string} change.actorAccountId - The KRDS account making the change.
   * @param {string[]} change.cphNumbers
   * @param {'keeper-administrator' | 'delegate'} change.role
   * @throws {KrdsError} With status 403 if the actor doesn't administer them
   *   all, or 404 or 409 if the person's access has changed.
   */
  async function changeRole(delegationId, change) {
    await requestJson(
      'role',
      new URL(
        `api/v2/delegations/${encodeURIComponent(delegationId)}/role`,
        base
      ),
      { method: 'PUT', body: JSON.stringify(change) }
    )
  }

  /**
   * Lists everyone who can act for a business, or has been invited to: its
   * CPH holders, keeper administrators and delegates, by name. KRDS checks the
   * account administers the business.
   * @param {{ accountId: string, businessId: string }} query
   * @returns {Promise<Person[]>}
   */
  async function listPeople(query) {
    const url = new URL('api/v2/delegations/people', base)
    url.search = new URLSearchParams(query).toString()
    const { body } = await requestJson('people', url)

    return Array.isArray(body) ? body.map(toPerson) : []
  }

  /** The API verifies the ID token independently; identity never comes from browser input. */
  async function getInvitation(invitationId, idToken) {
    return invitationDetails(
      new URL(`api/v2/delegations/${encodeURIComponent(invitationId)}`, base),
      idToken
    )
  }

  async function invitationDetails(url, idToken) {
    const { body } = await requestJson('invitation', url, {
      headers: { 'X-Defra-Id-Token': idToken }
    })
    if (!body?.invitation || !Array.isArray(body.holdings)) {
      throw new KrdsError('KRDS invitation returned invalid details')
    }
    return body
  }

  async function respondToInvitation(invitationId, idToken, decision) {
    await requestJson(
      'invitation-response',
      new URL(
        `api/v2/delegations/${encodeURIComponent(invitationId)}/${decision}`,
        base
      ),
      { method: 'POST', headers: { 'X-Defra-Id-Token': idToken } }
    )
  }

  return {
    getInvitation,
    async getManagedDelegation(id, businessId, idToken) {
      const url = new URL(
        `api/v2/delegations/${encodeURIComponent(id)}/manage`,
        base
      )
      url.searchParams.set('businessId', businessId)
      return invitationDetails(url, idToken)
    },
    async withdrawInvitation(id, businessId, idToken) {
      const { body } = await requestJson(
        'withdraw-invitation',
        new URL(`api/v2/delegations/${encodeURIComponent(id)}/withdraw`, base),
        {
          method: 'POST',
          headers: { 'X-Defra-Id-Token': idToken },
          body: JSON.stringify({ businessId })
        }
      )
      if (body?.id !== id || body?.status !== 'withdrawn') {
        throw new KrdsError('KRDS did not confirm invitation withdrawal')
      }
    },
    acceptInvitation: (id, token) => respondToInvitation(id, token, 'accept'),
    declineInvitation: (id, token) => respondToInvitation(id, token, 'decline'),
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
    checkAppointment,
    changeRole,
    listPeople
  }
}
