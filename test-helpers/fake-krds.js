// A minimal Keeper Reference Data Service (ls-keeper-data-api) for tests:
// POST /api/v2/user-accounts on a real local HTTP server, answering like KRDS
// does from a list of SAM party roles keyed by email address.

import crypto from 'node:crypto'
import http from 'node:http'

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
  ]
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
export async function startFakeKrds({ sam = samHolderRecords } = {}) {
  const accounts = new Map()
  const requests = []
  let nextResponse = null
  const expectedAuthorization = `Basic ${Buffer.from(
    `${FAKE_KRDS_CLIENT_ID}:${FAKE_KRDS_CLIENT_SECRET}`
  ).toString('base64')}`

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')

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
    /** Every request received, newest last. */
    requests,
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
