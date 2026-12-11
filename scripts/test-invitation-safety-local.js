// Joint UI/API/stub/MongoDB checks. Start both local services first.
// Creates only new synthetic users/invitations in the isolated local database.
// Credentials below are public development fixtures. Tokens/cookies stay in memory.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const ui = 'http://localhost:3000'
const api = 'http://localhost:5555'
const stub = 'http://localhost:3200'
const database = 'ls-keeper-data-invitations-local'
const authorization = `Basic ${Buffer.from('ApiKey:integration-test-secret').toString('base64')}`
const created = new Set()

async function apiRequest(path, init = {}) {
  return fetch(`${api}${path}`, {
    ...init,
    headers: { authorization, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15000)
  })
}

function mongo(expression) {
  const output = execFileSync(
    'docker',
    [
      'exec',
      'kda_mongodb',
      'mongosh',
      '--quiet',
      '--eval',
      `const dbTest = db.getSiblingDB(${JSON.stringify(database)}); print(JSON.stringify(${expression}));`
    ],
    { encoding: 'utf8', timeout: 15000, windowsHide: true }
  )
  return JSON.parse(output.trim().split('\n').at(-1))
}

function record(id) {
  assert.ok(
    created.has(id),
    'Only invitations created by this run may be inspected or changed'
  )
  return mongo(`dbTest.delegations.findOne({_id:${JSON.stringify(id)}})`)
}

function expire(id) {
  assert.ok(
    created.has(id),
    'Only invitations created by this run may be expired'
  )
  const result = mongo(
    `dbTest.delegations.updateOne({_id:${JSON.stringify(id)},status:'invited'},{$set:{invitationExpiresDate:new Date(0)}})`
  )
  assert.equal(
    result.modifiedCount,
    1,
    'Synthetic invitation should become expired'
  )
}

class LocalBrowser {
  cookies = new Map()
  async request(url, init = {}) {
    const target = new URL(url, ui)
    assert.ok(
      [ui, stub].includes(target.origin),
      'Never follow a redirect outside the local test services'
    )
    const response = await fetch(target, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        ...init.headers,
        cookie: [...this.cookies]
          .map(([key, value]) => `${key}=${value}`)
          .join('; ')
      }
    })
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(';')[0]
      const separator = pair.indexOf('=')
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1))
    }
    return response
  }

  async signIn(email, id) {
    let url = `${ui}/auth/login?returnUrl=${encodeURIComponent(`/invitation?id=${id}`)}`
    for (let redirects = 0; redirects < 12; redirects++) {
      const target = new URL(url)
      if (target.origin === stub && target.pathname.endsWith('/authorize')) {
        target.searchParams.set('user', email)
      }
      const response = await this.request(target.toString())
      if (response.status >= 300 && response.status < 400) {
        url = new URL(response.headers.get('location'), target).toString()
        continue
      }
      assert.equal(
        response.status,
        200,
        'Local recipient should finish signing in'
      )
      assert.equal(
        new URL(url).pathname,
        '/invitation',
        'Sign-in must return to the invitation'
      )
      return response.text()
    }
    throw new Error('Local sign-in did not complete')
  }

  async submit(id, decision, crumb) {
    return this.request(`/invitation?id=${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        decision,
        ...(crumb ? { crumb } : {})
      }).toString()
    })
  }
}

function crumb(html) {
  const value = /name="crumb"\s+value="([^"]+)"/.exec(html)?.[1]
  assert.ok(value, 'The displayed invitation form should have CSRF protection')
  return value
}

function responseAudits(row) {
  return row.auditTrail.filter((event) =>
    ['invitation-accepted', 'invitation-declined'].includes(event.action)
  )
}

function assertNoResponse(id) {
  const row = record(id)
  assert.equal(
    row.status,
    'invited',
    'A refused response must leave the stored invitation unchanged'
  )
  assert.ok(
    !row.delegateAccountId,
    'A refused response must not bind delegated access'
  )
  assert.equal(
    responseAudits(row).length,
    0,
    'A refused response must not record success'
  )
}

async function main() {
  for (const origin of [ui, api, stub]) {
    assert.equal(
      (await fetch(`${origin}/health`)).status,
      200,
      'All local services must be healthy'
    )
  }
  // Arthur is the public local SAM fixture. Never alter his account or prior invitations.
  const response = await apiRequest(
    '/api/v2/user-accounts/6f1d2b8a-0c3e-4a51-9b0e-1a2b3c4d5e06'
  )
  assert.equal(
    response.status,
    200,
    'Sign in as Arthur at least once before running these checks'
  )
  const holder = await response.json()
  const holding = holder.cphAssociations.find((item) => item.role === 'holder')
  assert.ok(holding, 'Arthur must hold a synthetic local CPH')

  async function fixture() {
    const userId = randomUUID()
    const email = `invitation-check-${userId}@example.com`
    const registered = await fetch(`${stub}/cdp-defra-id-stub/API/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId,
        email,
        firstName: 'Safety',
        lastName: 'Check',
        loa: '1',
        aal: '1',
        enrolmentCount: 1,
        enrolmentRequestCount: 1,
        relationships: []
      })
    })
    assert.ok(registered.ok, 'Register synthetic identity')
    const result = await apiRequest('/api/v2/delegations', {
      method: 'POST',
      body: JSON.stringify({
        delegatorAccountId: holder.id,
        businessId: holding.partyId,
        delegateName: 'Safety Check',
        delegateEmail: email,
        cphNumbers: [holding.cphNumber]
      })
    })
    assert.equal(result.status, 201, 'Create a fresh synthetic invitation')
    const { id } = await result.json()
    created.add(id)
    return { id, email, browser: new LocalBrowser() }
  }

  for (const decision of ['accept', 'decline']) {
    const expired = await fixture()
    expire(expired.id)
    const expiredPage = await expired.browser.signIn(expired.email, expired.id)
    assert.ok(
      expiredPage.includes('This invitation has expired'),
      'Show expiry guidance'
    )
    assert.ok(
      !expiredPage.includes('Accept invitation') &&
        !expiredPage.includes('Decline invitation'),
      'Expired invitation has no response buttons'
    )
    const cookies = await expired.browser.request('/cookies')
    await cookies.text()
    assert.equal(
      (
        await expired.browser.submit(
          expired.id,
          decision,
          expired.browser.cookies.get('crumb')
        )
      ).status,
      409
    )
    assertNoResponse(expired.id)
    console.log(
      `PASS expired invitation: ${decision} refused, no response audit`
    )

    const stale = await fixture()
    const displayed = await stale.browser.signIn(stale.email, stale.id)
    const displayedCrumb = crumb(displayed)
    expire(stale.id)
    // No page refresh here: submit the exact form displayed before expiry.
    assert.equal(
      (await stale.browser.submit(stale.id, decision, displayedCrumb)).status,
      409
    )
    assertNoResponse(stale.id)
    console.log(
      `PASS stale displayed form: ${decision} refused after expiry, no access/audit`
    )

    const csrf = await fixture()
    const pendingPage = await csrf.browser.signIn(csrf.email, csrf.id)
    assert.equal((await csrf.browser.submit(csrf.id, decision)).status, 403)
    assert.equal(
      (await csrf.browser.submit(csrf.id, decision, 'wrong-csrf-token')).status,
      403
    )
    assertNoResponse(csrf.id)
    console.log(
      `PASS missing/invalid CSRF: ${decision} refused, no response audit`
    )

    for (const path of [
      '/invitation',
      '/invitation?id=invalid',
      `/invitation?id=${randomUUID()}`
    ]) {
      const missing = await csrf.browser.request(path)
      assert.equal(missing.status, 404)
      const html = await missing.text()
      const content = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1]
      assert.ok(content, 'Error page must have main content')
      assert.ok(
        !content.includes('Safety Check') && !content.includes(csrf.email),
        'Errors must not reveal invitation details'
      )
    }
    assert.ok(crumb(pendingPage))
    console.log(
      'PASS missing, malformed and unknown IDs: safe 404, no recipient details'
    )

    const retry = await fixture()
    const form = await retry.browser.signIn(retry.email, retry.id)
    const token = crumb(form)
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.equal(
        (await retry.browser.submit(retry.id, decision, token)).status,
        303
      )
    }
    const saved = record(retry.id)
    assert.equal(saved.status, decision === 'accept' ? 'active' : 'declined')
    const audits = responseAudits(saved)
    assert.equal(
      audits.length,
      1,
      'Three successful submissions must produce exactly one response audit'
    )
    assert.equal(
      audits[0].action,
      `invitation-${decision === 'accept' ? 'accepted' : 'declined'}`
    )
    assert.equal(audits[0].actorAccountId, saved.delegateAccountId)
    assert.equal(audits[0].businessId, holding.partyId)
    assert.equal(audits[0].recipientEmail, retry.email)
    assert.equal(audits[0].role, 'delegate')
    assert.equal(audits[0].outcome, saved.status)
    assert.ok(
      Date.parse(audits[0].date) > Date.now() - 60000,
      'Audit must include the response time'
    )
    assert.deepEqual(audits[0].cphNumbers, [holding.cphNumber])
    console.log(
      `PASS repeated ${decision}: three successful submissions, exactly one persisted response audit`
    )
  }
  console.log(
    `Completed joint checks using ${created.size} new synthetic invitations; existing invitations were unchanged.`
  )
}

main().catch((error) => {
  console.error(`FAIL local invitation safety check: ${error.message}`)
  process.exitCode = 1
})
