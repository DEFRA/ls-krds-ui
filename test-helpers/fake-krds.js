// A minimal Keeper Reference Data Service (ls-keeper-data-api) for tests:
// POST /api/v2/user-accounts on a real local HTTP server, answering like KRDS
// does from a list of SAM party roles keyed by email address.

import crypto from 'node:crypto'
import http from 'node:http'
import { createRemoteJWKSet, jwtVerify } from 'jose'

export const FAKE_KRDS_CLIENT_ID = 'ls-krds-ui'
export const FAKE_KRDS_CLIENT_SECRET = 'test-krds-secret'

/** A CPH holder record for the default fake Defra ID user (agent@example.com). */
export const samHolderRecords = {
  'agent@example.com': [
    {
      cphNumber: '12/345/0001',
      role: 'holder',
      partyId: 'C1000001',
      holdingId: 'H1000001',
      holdingName: 'Hillside Farm'
    },
    {
      cphNumber: '12/345/0002',
      role: 'holder',
      partyId: 'C1000001',
      holdingId: 'H1000002',
      holdingName: 'Brook Field'
    },
    {
      cphNumber: '44/112/0007',
      role: 'owner',
      partyId: 'C1000009',
      holdingId: 'H1000009',
      holdingName: 'Meadow View'
    }
  ],
  // The CPH holder for two businesses.
  'partner@example.com': [
    {
      cphNumber: '12/345/0001',
      role: 'holder',
      partyId: 'C1000001',
      holdingId: 'H1000001',
      holdingName: 'Hillside Farm'
    },
    {
      cphNumber: '55/666/0001',
      role: 'holder',
      partyId: 'C2000002',
      holdingId: 'H2000001',
      holdingName: 'Valley Farm'
    }
  ]
}

/** Holding details by CPH, as GET /api/v2/holdings/{county}/{parish}/{holding} gives them. */
export const samHoldingDetails = {
  '12/345/0001': {
    identifier: '12/345/0001',
    name: 'Hillside Farm',
    location: {
      address: {
        addressLine1: 'Hillside Lane',
        postTown: 'Ashford',
        postcode: 'TN25 4AB'
      }
    },
    associations: [
      { customerNumber: 'C1000001', name: 'Hillside Farm Ltd', roles: [] }
    ]
  },
  '12/345/0002': {
    identifier: '12/345/0002',
    name: 'Brook Field',
    location: {
      address: {
        addressLine1: 'Brook Street',
        locality: 'Hamstreet',
        postcode: 'TN26 2HG'
      }
    },
    associations: [
      { customerNumber: 'C1000001', name: 'Hillside Farm Ltd', roles: [] }
    ]
  },
  '55/666/0001': {
    identifier: '55/666/0001',
    name: 'Valley Farm',
    location: { address: { postcode: 'LS1 1AA' } },
    associations: [
      { customerNumber: 'C2000002', name: 'Valley Partners', roles: [] }
    ]
  }
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => resolve(body))
    request.on('error', reject)
  })
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

/**
 * @param {object} [options]
 * @param {Record<string, object[]>} [options.sam] - SAM party roles by email.
 */
export async function startFakeKrds({
  sam = samHolderRecords,
  holdings = samHoldingDetails,
  invitationIssuer = null
} = {}) {
  const invitationKeys = invitationIssuer
    ? createRemoteJWKSet(new URL(`${invitationIssuer}/jwks`))
    : null
  const accounts = new Map()
  const requests = []
  const holdingRequests = []
  const delegationRequests = []
  const eligibilityRequests = []
  const roleRequests = []
  const withdrawalRequests = []
  let delegations = []
  let eligibilityStatus = null
  let nextDelegationStatus = null
  let nextRoleStatus = null
  let nextInvitationStatus = null
  let nextManagementStatus = null
  let nextManagementBody
  let myDelegationsStatus = null
  let nextResponse = null
  let failHoldings = false
  const expectedAuthorization = `Basic ${Buffer.from(
    `${FAKE_KRDS_CLIENT_ID}:${FAKE_KRDS_CLIENT_SECRET}`
  ).toString('base64')}`

  /**
   * As KRDS lists people: the CPH holders who have signed in, then the
   * delegations set by listDelegations(), as PersonWithAccessDto.
   */
  function peopleWithAccess(businessId) {
    // One per email: tests sign the same person in under several subjects.
    const byEmail = new Map(
      [...accounts.values()].map((account) => [account.email, account])
    )
    const holders = [...byEmail.values()]
      .map((account) => ({
        account,
        cphNumbers: (sam[account.email] ?? [])
          .filter(
            (record) =>
              record.role === 'holder' && record.partyId === businessId
          )
          .map((record) => record.cphNumber)
      }))
      .filter(({ cphNumbers }) => cphNumbers.length)
      .map(({ account, cphNumbers }) => ({
        name: account.displayName,
        email: account.email,
        role: 'cph-holder',
        status: 'active',
        cphNumbers,
        lastSignInDate: '2026-12-03T09:00:00Z'
      }))
    const delegates = delegations
      .filter((delegation) => delegation.businessId === businessId)
      .filter((delegation) => delegation.status !== 'withdrawn')
      .map((delegation) => ({
        name: delegation.delegateName,
        email: delegation.delegateEmail,
        role: delegation.role,
        status: delegation.status,
        cphNumbers: delegation.cphNumbers,
        keeperAdministratorCphNumbers:
          delegation.role === 'keeper-administrator'
            ? delegation.cphNumbers
            : (delegation.keeperAdministratorCphNumbers ?? []),
        lastSignInDate: delegation.lastSignInDate ?? null,
        delegationId: delegation.id ?? crypto.randomUUID(),
        invitedBy: delegation.invitedBy,
        invitationSentDate: delegation.createdDate,
        invitationExpiresDate: delegation.invitationExpiresDate
      }))

    return [...holders, ...delegates]
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    const managed = /^\/api\/v2\/delegations\/([^/]+)\/(manage|withdraw)$/.exec(
      url.pathname
    )
    if (
      managed &&
      ((managed[2] === 'manage' && request.method === 'GET') ||
        (managed[2] === 'withdraw' && request.method === 'POST'))
    ) {
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      let identity
      try {
        const verified = await jwtVerify(
          request.headers['x-defra-id-token'],
          invitationKeys,
          {
            issuer: invitationIssuer,
            audience: 'test-client-id',
            algorithms: ['RS256']
          }
        )
        identity = verified.payload
        if (!identity.sub || !identity.email) {
          return response.writeHead(401).end()
        }
      } catch {
        return response.writeHead(401).end()
      }
      if (nextManagementStatus) {
        const status = nextManagementStatus
        const body = nextManagementBody
        nextManagementStatus = null
        nextManagementBody = undefined
        if (body !== undefined) {
          return sendJson(response, status, body)
        }
        return response.writeHead(status).end()
      }
      const payload =
        request.method === 'POST' ? JSON.parse(await readBody(request)) : null
      const businessId =
        payload?.businessId ?? url.searchParams.get('businessId')
      const actor = accounts.get(identity.sub)
      const held = new Set(
        (sam[actor?.email] ?? [])
          .filter(
            (item) => item.role === 'holder' && item.partyId === businessId
          )
          .map((item) => item.cphNumber)
      )
      if (actor) {
        for (const grant of delegations ?? []) {
          if (
            grant.status !== 'active' ||
            grant.businessId !== businessId ||
            grant.delegateSubject !== identity.sub
          ) {
            continue
          }
          const administered =
            grant.role === 'keeper-administrator'
              ? grant.cphNumbers
              : grant.cphNumbers.filter((cph) =>
                  grant.keeperAdministratorCphNumbers?.includes(cph)
                )
          for (const cph of administered) held.add(cph)
        }
      }
      if (!held.size) return response.writeHead(403).end()
      const offered = delegations?.find(
        (item) => item.id === managed[1] && item.businessId === businessId
      )
      if (!offered) return response.writeHead(404).end()
      if (
        !offered.cphNumbers.length ||
        !offered.cphNumbers.every((cph) => held.has(cph))
      ) {
        return response.writeHead(403).end()
      }
      if (request.method === 'POST') {
        withdrawalRequests.push({
          id: offered.id,
          subject: identity.sub,
          businessId,
          payload
        })
        if (offered.status === 'withdrawn') {
          return sendJson(response, 200, offered)
        }
        if (
          offered.status !== 'invited' ||
          Date.parse(offered.invitationExpiresDate) <= Date.now()
        ) {
          return response.writeHead(409).end()
        }
        offered.status = 'withdrawn'
        return sendJson(response, 200, offered)
      }
      return sendJson(response, 200, {
        invitation: {
          ...offered,
          status:
            offered.status === 'invited' &&
            Date.parse(offered.invitationExpiresDate) <= Date.now()
              ? 'expired'
              : offered.status
        },
        businessName: 'Hillside Farm Ltd',
        holdings: offered.cphNumbers.map((cph) => ({
          cphNumber: cph,
          name: holdings[cph]?.name ?? null
        }))
      })
    }
    if (
      url.pathname === '/api/v2/delegations/mine' &&
      request.method === 'GET'
    ) {
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      if (myDelegationsStatus) {
        return response.writeHead(myDelegationsStatus).end()
      }
      if (!invitationKeys) return sendJson(response, 200, [])
      try {
        const { payload } = await jwtVerify(
          request.headers['x-defra-id-token'],
          invitationKeys,
          {
            issuer: invitationIssuer,
            audience: 'test-client-id',
            algorithms: ['RS256']
          }
        )
        return sendJson(
          response,
          200,
          (delegations ?? [])
            .filter(
              (item) =>
                item.status === 'active' && item.delegateSubject === payload.sub
            )
            .map((item) => ({
              ...item,
              businessName: item.businessName ?? 'Hillside Farm Ltd',
              holdings: item.cphNumbers.map((cph) => ({
                cphNumber: cph,
                name: holdings[cph]?.name ?? null
              }))
            }))
        )
      } catch {
        return response.writeHead(401).end()
      }
    }
    const invitationMatch =
      /^\/api\/v2\/delegations\/(?!people$)([^/]+)(\/(?:accept|decline))?$/.exec(
        url.pathname
      )
    if (
      invitationMatch &&
      (request.method === 'GET' ||
        (request.method === 'POST' && invitationMatch[2]))
    ) {
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      if (nextInvitationStatus) {
        const status = nextInvitationStatus
        nextInvitationStatus = null
        return response.writeHead(status).end()
      }
      let payload
      try {
        ;({ payload } = await jwtVerify(
          request.headers['x-defra-id-token'],
          invitationKeys,
          {
            issuer: invitationIssuer,
            audience: 'test-client-id',
            algorithms: ['RS256']
          }
        ))
      } catch {
        return response.writeHead(401).end()
      }
      const offered = delegations?.find(
        (entry) => entry.id === invitationMatch[1]
      )
      if (
        !offered ||
        offered.delegateEmail.toLowerCase() !== payload.email?.toLowerCase()
      ) {
        return response.writeHead(404).end()
      }
      if (request.method === 'POST') {
        const outcome =
          invitationMatch[2] === '/decline' ? 'declined' : 'active'
        if (
          offered.status === outcome &&
          offered.delegateSubject === payload.sub
        ) {
          return sendJson(response, 200, offered)
        }
        if (
          offered.status !== 'invited' ||
          Date.parse(offered.invitationExpiresDate) <= Date.now()
        ) {
          return response.writeHead(409).end()
        }
        offered.status = outcome
        offered.delegateSubject = payload.sub
        return sendJson(response, 200, offered)
      }
      return sendJson(response, 200, {
        invitation: {
          ...offered,
          status:
            offered.status === 'invited' &&
            Date.parse(offered.invitationExpiresDate) <= Date.now()
              ? 'expired'
              : offered.status
        },
        businessName: 'Hillside Farm Ltd',
        holdings: offered.cphNumbers.map((cph) => ({
          cphNumber: cph,
          name: holdings[cph]?.name ?? null
        }))
      })
    }
    const holdingMatch = /^\/api\/v2\/holdings\/(\d+\/\d+\/\d+)$/.exec(
      url.pathname
    )

    if (holdingMatch && request.method === 'GET') {
      holdingRequests.push({ headers: request.headers, cph: holdingMatch[1] })
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      if (failHoldings) {
        return response.writeHead(503).end()
      }
      const detail = holdings[holdingMatch[1]]
      return detail
        ? sendJson(response, 200, detail)
        : response.writeHead(404).end()
    }

    if (
      url.pathname === '/api/v2/delegations/people' &&
      request.method === 'GET'
    ) {
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      if (!delegations) {
        return response.writeHead(503).end()
      }
      return sendJson(
        response,
        200,
        peopleWithAccess(url.searchParams.get('businessId'))
      )
    }

    if (
      url.pathname === '/api/v2/delegations/eligibility' &&
      request.method === 'POST'
    ) {
      const appointment = JSON.parse(await readBody(request))
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      eligibilityRequests.push(appointment)
      if (eligibilityStatus) {
        return response.writeHead(eligibilityStatus).end()
      }
      const email = appointment.email.toLowerCase()
      const appointer = [...accounts.values()].find(
        (account) => account.id === appointment.appointerAccountId
      )
      const existing = (delegations ?? []).some(
        (delegation) =>
          delegation.businessId === appointment.businessId &&
          delegation.delegateEmail.toLowerCase() === email &&
          ['invited', 'active'].includes(delegation.status)
      )
      let reason = null
      if (appointer?.email === email) {
        reason = 'self'
      } else if (existing) {
        reason = 'existing'
      }
      return sendJson(response, 200, { eligible: !reason, reason })
    }

    const roleMatch = /^\/api\/v2\/delegations\/([^/]+)\/role$/.exec(
      url.pathname
    )
    if (roleMatch && request.method === 'PUT') {
      const change = JSON.parse(await readBody(request))
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      roleRequests.push({ id: roleMatch[1], ...change })
      if (nextRoleStatus) {
        const status = nextRoleStatus
        nextRoleStatus = null
        return response.writeHead(status).end()
      }
      const changed = delegations.find(({ id }) => id === roleMatch[1])
      if (!changed) {
        return response.writeHead(404).end()
      }
      const others = (
        changed.role === 'keeper-administrator'
          ? changed.cphNumbers
          : (changed.keeperAdministratorCphNumbers ?? [])
      ).filter((cph) => !change.cphNumbers.includes(cph))
      changed.role = 'delegate'
      changed.keeperAdministratorCphNumbers =
        change.role === 'delegate' ? others : [...others, ...change.cphNumbers]
      return sendJson(response, 200, changed)
    }

    if (url.pathname === '/api/v2/delegations' && request.method === 'POST') {
      const invitation = JSON.parse(await readBody(request))
      if (request.headers.authorization !== expectedAuthorization) {
        return response.writeHead(401).end()
      }
      delegationRequests.push(invitation)
      const status = nextDelegationStatus ?? 201
      nextDelegationStatus = null
      return sendJson(response, status, {
        id: crypto.randomUUID(),
        status: 'invited',
        role: invitation.role ?? 'delegate',
        invitationExpiresDate: '2026-12-14T10:30:00.1234567Z'
      })
    }

    if (url.pathname !== '/api/v2/user-accounts' || request.method !== 'POST') {
      return response.writeHead(404).end()
    }

    const raw = await readBody(request)
    const body = JSON.parse(raw || '{}')
    requests.push({ headers: request.headers, body })

    if (request.headers.authorization !== expectedAuthorization) {
      return response.writeHead(401).end()
    }

    if (nextResponse) {
      const { status, body: override, delayMs = 0 } = nextResponse
      nextResponse = null
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (response.destroyed) {
        return undefined
      }
      if (typeof override === 'string') {
        response.writeHead(status, { 'content-type': 'application/json' })
        return response.end(override)
      }
      return sendJson(response, status, override ?? {})
    }

    if (!body.sub || !body.email || !body.given_name || !body.family_name) {
      return sendJson(response, 422, { errors: { sub: ['required'] } })
    }

    const email = body.email.trim().toLowerCase()
    const created = !accounts.has(body.sub)
    const account = accounts.get(body.sub) ?? { id: crypto.randomUUID() }
    account.email = email
    account.displayName = `${body.given_name} ${body.family_name}`
    accounts.set(body.sub, account)

    return sendJson(response, created ? 201 : 200, {
      id: account.id,
      subject: body.sub,
      email,
      firstName: body.given_name,
      lastName: body.family_name,
      displayName: `${body.given_name} ${body.family_name}`,
      cphAssociations: (sam[email] ?? []).map((record, index) => ({
        id: `party-role-${index + 1}`,
        ...record
      })),
      associationsRefreshedDate: '2026-12-03T09:00:00Z',
      lastUpdatedDate: '2026-12-03T09:00:00Z'
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  return {
    baseUrl,
    /** Every user-accounts request received, newest last. */
    requests,
    /** Every holding detail request received, newest last. */
    holdingRequests,
    /** Every delegation request received, newest last. */
    delegationRequests,
    /** Every eligibility check received, newest last. */
    eligibilityRequests,
    /** Every role change received, newest last. */
    roleRequests,
    /** Answers the next role change with this status. */
    replyToNextRoleChangeWith(status) {
      nextRoleStatus = status
    },
    /** Makes eligibility checks fail with this status, or succeed again. */
    failEligibilityWith(status = null) {
      eligibilityStatus = status
    },
    withdrawalRequests,
    replyToNextManagementWith(status, body) {
      nextManagementStatus = status
      nextManagementBody = body
    },
    replyToNextInvitationWith(status) {
      nextInvitationStatus = status
    },
    /**
     * Sets the delegations, as DelegationDto plus an optional lastSignInDate,
     * listed after the CPH holders. Null makes listing people fail with 503.
     */
    listDelegations(list) {
      delegations = list
    },
    /** Makes listing the user's own delegations fail, or succeed again. */
    failMyDelegationsWith(status = null) {
      myDelegationsStatus = status
    },
    /** Answers the next delegation request with this status. */
    replyToNextDelegationWith(status) {
      nextDelegationStatus = status
    },
    /** Makes holding detail requests fail with 503, or succeed again. */
    failHoldingDetails(fail = true) {
      failHoldings = fail
    },
    /**
     * Answers the next request with this instead of the normal response.
     * @param {{ status: number, body?: object | string, delayMs?: number }} reply
     */
    replyNextWith(reply) {
      nextResponse = reply
    },
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      })
  }
}
