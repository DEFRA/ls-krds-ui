import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { resetDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import { resetKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  startFakeOidcProvider
} from '#/test-helpers/fake-oidc-provider.js'
import {
  FAKE_KRDS_CLIENT_ID,
  FAKE_KRDS_CLIENT_SECRET,
  startFakeKrds
} from '#/test-helpers/fake-krds.js'
import {
  createCookieJar,
  injectWithJar,
  signIn
} from '#/test-helpers/sign-in.js'

const id = '39b1fb7b-e705-4670-ad8c-20ddf31dc0f3'
const path = `/invitation?id=${id}`
const offered = {
  id,
  businessId: 'C1000001',
  delegateName: 'Priya Patel',
  delegateEmail: 'priya@example.com',
  invitedBy: 'Jane Smith',
  role: 'delegate',
  status: 'invited',
  cphNumbers: ['12/345/0001'],
  invitationExpiresDate: '2099-12-15T12:00:00Z'
}

describe('recipient invitation details', () => {
  let provider, krds, server
  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    krds = await startFakeKrds({ invitationIssuer: provider.issuer, sam: {} })
    config.set('appBaseUrl', 'http://localhost:3000')
    config.set('auth.oidc.discoveryUrl', provider.discoveryUrl)
    config.set('auth.oidc.clientId', FAKE_CLIENT_ID)
    config.set('auth.oidc.clientSecret', FAKE_CLIENT_SECRET)
    config.set('krds.baseUrl', krds.baseUrl)
    config.set('krds.clientId', FAKE_KRDS_CLIENT_ID)
    config.set('krds.clientSecret', FAKE_KRDS_CLIENT_SECRET)
    resetDefraIdClient()
    resetKrdsClient()
    server = await createServer()
    await server.initialize()
  })
  beforeEach(() => krds.listDelegations([{ ...offered }]))
  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })
  async function visit(email = 'priya@example.com', target = path) {
    const jar = createCookieJar()
    const { callback } = await signIn({
      server,
      provider,
      jar,
      returnUrl: path,
      claims: { sub: email, email }
    })
    return {
      jar,
      callback,
      page: await injectWithJar(server, jar, { method: 'GET', url: target })
    }
  }

  test('requires sign-in and remembers the invitation', async () => {
    const page = await server.inject(path)
    expect(page.statusCode).toBe(302)
    expect(page.headers.location).toBe(
      `/auth/login?returnUrl=${encodeURIComponent(path)}`
    )
    expect(page.result).not.toContain('Priya Patel')
  })
  test('recipient with no CPHs returns to the invitation and sees details without gaining access', async () => {
    const { page, callback, jar } = await visit()
    expect(callback.headers.location).toBe(path)
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain(
      'Jane Smith has invited you to help with Hillside Farm Ltd'
    )
    expect(page.result).toContain('12/345/0001')
    expect(page.result).toContain('Delegate')
    expect(page.result).toContain('15 December 2099')
    expect(page.result).toContain('Accept invitation')
    expect(page.result).toContain('Decline invitation')
    expect(page.headers['cache-control']).toContain('no-store')
    expect(page.headers['referrer-policy']).toBe('no-referrer')
    const business = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/business'
    })
    expect(business.statusCode).toBe(302)
    expect(business.headers.location).toContain('/no-access')
  })
  test('another signed-in user cannot impersonate the recipient through query parameters', async () => {
    const { page } = await visit(
      'other@example.com',
      `${path}&email=priya@example.com&accountId=recipient`
    )
    expect(page.statusCode).toBe(404)
    expect(page.result).not.toContain('Hillside Farm Ltd')
    expect(page.result).not.toContain('Priya Patel')
  })
  test.each(['r6', '../people', ''])(
    'rejects malformed invitation id %s',
    async (value) => {
      expect(
        (
          await visit(
            'priya@example.com',
            `/invitation?id=${encodeURIComponent(value)}`
          )
        ).page.statusCode
      ).toBe(404)
    }
  )
  test('missing invitations reveal no details', async () => {
    krds.listDelegations([])
    expect((await visit()).page.statusCode).toBe(404)
  })
  test.each(['expired', 'withdrawn', 'declined', 'active'])(
    'handles %s invitations without offering response actions',
    async (status) => {
      krds.listDelegations([{ ...offered, status }])
      const { page } = await visit()
      expect(page.statusCode).toBe(200)
      expect(page.result).toContain(
        status === 'active'
          ? 'Invitation accepted'
          : status === 'declined'
            ? 'Invitation declined'
            : 'This invitation is no longer pending'
      )
      expect(page.result).not.toContain('Accept invitation')
    }
  )
  test('shows a safe unavailable page when the API fails', async () => {
    krds.replyToNextInvitationWith(503)
    expect((await visit()).page.statusCode).toBe(503)
  })
  test('requests fresh sign-in if the API rejects the identity token', async () => {
    krds.replyToNextInvitationWith(401)
    const { page } = await visit()
    expect(page.statusCode).toBe(302)
    expect(page.headers.location).toBe(
      `/auth/login?returnUrl=${encodeURIComponent(path)}`
    )
  })
  test('escapes untrusted invitation names', async () => {
    krds.listDelegations([
      { ...offered, invitedBy: '<script>alert(1)</script>' }
    ])
    const { page } = await visit()
    expect(page.statusCode).toBe(200)
    expect(page.result).not.toContain('<script>alert(1)</script>')
    expect(page.result).toContain('&lt;script&gt;')
  })

  async function respond(jar, decision = 'accept', includeCrumb = true) {
    await injectWithJar(server, jar, { method: 'GET', url: path })
    return injectWithJar(server, jar, {
      method: 'POST',
      url: path,
      payload: {
        decision,
        ...(includeCrumb ? { crumb: jar.get('crumb') } : {})
      }
    })
  }
  test('accepts through a CSRF-protected POST and displays active delegated holdings', async () => {
    const { jar } = await visit()
    const saved = await respond(jar)
    expect(saved.statusCode).toBe(303)
    expect(saved.headers.location).toBe(path)
    const page = await injectWithJar(server, jar, { method: 'GET', url: path })
    expect(page.result).toContain('Invitation accepted')
    expect(page.result).not.toContain('Accept invitation')
    const holdings = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/your-access'
    })
    expect(holdings.statusCode).toBe(200)
    expect(holdings.result).toContain('Hillside Farm Ltd')
    expect(holdings.result).toContain('12/345/0001')
    expect(holdings.result).toContain('<strong>Delegate</strong> on 1 holding')
    expect(holdings.result).not.toContain('Invitations waiting for you')
    expect((await respond(jar)).statusCode).toBe(303)
    const admin = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/people'
    })
    expect(admin.statusCode).toBe(403)
    const business = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/business'
    })
    expect(business.headers.location).toBe('/your-access')
    const newJar = createCookieJar()
    const signedInAgain = await signIn({
      server,
      provider,
      jar: newJar,
      returnUrl: '/',
      claims: { sub: 'priya@example.com', email: 'priya@example.com' }
    })
    expect(signedInAgain.callback.headers.location).toBe('/your-access')
  })
  // LKPR-392: a keeper administrator manages the business once they accept.
  test('accepting a keeper administrator invitation gives access to manage the business', async () => {
    krds.listDelegations([{ ...offered, role: 'keeper-administrator' }])
    const { jar, page: invitation } = await visit()
    expect(invitation.result).toMatch(
      /Role\s*<\/dt>\s*<dd[^>]*>\s*Keeper administrator/
    )
    expect(invitation.result).toContain(
      'As a keeper administrator you will be able to work on these holdings and manage who has access to them'
    )
    expect(
      (await injectWithJar(server, jar, { method: 'GET', url: '/business' }))
        .headers.location
    ).toBe('/no-access')

    expect((await respond(jar)).statusCode).toBe(303)
    const accepted = await injectWithJar(server, jar, {
      method: 'GET',
      url: path
    })
    expect(accepted.result).toContain(
      'You are now a keeper administrator for Hillside Farm Ltd'
    )
    expect(accepted.result).toContain('href="/business"')

    const business = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/business'
    })
    expect(business.statusCode).toBe(200)
    expect(business.result).toContain('Keeper administrator')
    expect(business.result).toContain('12/345/0001')
    const holdings = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/your-access'
    })
    expect(holdings.result).toContain(
      '<strong>Keeper administrator</strong> on 1 holding'
    )
    expect(holdings.result).not.toContain('<strong>Delegate</strong>')
  })
  test('another user cannot accept or see active delegated holdings', async () => {
    const { jar } = await visit('other@example.com')
    expect((await respond(jar)).statusCode).toBe(404)
    const holdings = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/your-access'
    })
    expect(holdings.result).not.toContain('12/345/0001')
    expect(holdings.result).toContain('data-testid="no-access"')
  })
  test('a response without a CSRF token is refused', async () => {
    const { jar } = await visit()
    expect((await respond(jar, 'accept', false)).statusCode).toBe(403)
  })
  test('a GET never activates an invitation', async () => {
    const { jar } = await visit()
    const holdings = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/your-access'
    })
    expect(holdings.result).toContain('data-testid="no-access"')
    expect(holdings.result).not.toContain('data-testid="relationship"')
    // Still waiting for them, so listed as an invitation.
    expect(holdings.result).toContain('Invitations waiting for you')
    expect(holdings.result).toContain(
      `href="/invitation?id=${offered.id}">Hillside Farm Ltd</a> – delegate on 12/345/0001`
    )
  })
  test('expiry between viewing and accepting returns conflict', async () => {
    const { jar } = await visit()
    krds.listDelegations([{ ...offered, invitationExpiresDate: '2000-01-01' }])
    expect((await respond(jar)).statusCode).toBe(409)
  })
  test('invalid response decisions are refused', async () => {
    const { jar } = await visit()
    expect((await respond(jar, 'administrator')).statusCode).toBe(400)
  })
  test('declining shows confirmation and grants no holdings or administrator access', async () => {
    const { jar } = await visit()
    expect((await respond(jar, 'decline')).statusCode).toBe(303)
    const page = await injectWithJar(server, jar, { method: 'GET', url: path })
    expect(page.result).toContain('Invitation declined')
    expect(page.result).toContain('No delegated access has been created')
    expect(page.result).not.toContain('Accept invitation')
    expect(page.result).not.toContain('Decline invitation')
    const holdings = await injectWithJar(server, jar, {
      method: 'GET',
      url: '/your-access'
    })
    expect(holdings.result).not.toContain('12/345/0001')
    expect((await respond(jar, 'decline')).statusCode).toBe(303)
    expect((await respond(jar, 'accept')).statusCode).toBe(409)
  })
  test('acceptance cannot be changed into a decline', async () => {
    const { jar } = await visit()
    expect((await respond(jar, 'accept')).statusCode).toBe(303)
    expect((await respond(jar, 'decline')).statusCode).toBe(409)
  })
  test('wrong recipients and missing CSRF tokens cannot decline', async () => {
    const wrong = await visit('another@example.com')
    expect((await respond(wrong.jar, 'decline')).statusCode).toBe(404)
    const correct = await visit()
    expect((await respond(correct.jar, 'decline', false)).statusCode).toBe(403)
  })

  // Submit the form already displayed by visit(), without refreshing it.
  async function submitDisplayedForm(
    jar,
    decision,
    target = path,
    crumb = jar.get('crumb')
  ) {
    return injectWithJar(server, jar, {
      method: 'POST',
      url: target,
      payload: { decision, ...(crumb === undefined ? {} : { crumb }) }
    })
  }

  function expectNoDetails(page) {
    expect(page.result).not.toContain('Priya Patel')
    expect(page.result).not.toContain('Hillside Farm Ltd')
    expect(page.result).not.toContain('12/345/0001')
  }

  describe.each(['accept', 'decline'])('%s safety checks', (decision) => {
    test('an expired pending invitation has no buttons and refuses a response', async () => {
      krds.listDelegations([
        { ...offered, invitationExpiresDate: '2000-01-01T00:00:00Z' }
      ])
      const { jar, page } = await visit()
      expect(page.result).toContain('This invitation has expired')
      expect(page.result).not.toContain('Accept invitation')
      expect(page.result).not.toContain('Decline invitation')
      expect((await submitDisplayedForm(jar, decision)).statusCode).toBe(409)
    })

    test('the displayed form cannot be submitted after invitation expiry', async () => {
      const { jar, page } = await visit()
      expect(page.result).toContain('Accept invitation')
      krds.listDelegations([
        { ...offered, invitationExpiresDate: '2000-01-01T00:00:00Z' }
      ])
      const saved = await submitDisplayedForm(jar, decision)
      expect(saved.statusCode).toBe(409)
      expect(saved.headers.location).toBeUndefined()
      const holdings = await injectWithJar(server, jar, {
        method: 'GET',
        url: '/your-access'
      })
      expect(holdings.result).not.toContain('12/345/0001')
    })

    test.each([
      '/invitation',
      '/invitation?id=invalid',
      '/invitation?id=',
      '/invitation?id=../people'
    ])('missing or invalid ID reveals no details: %s', async (target) => {
      const { jar } = await visit()
      const page = await injectWithJar(server, jar, {
        method: 'GET',
        url: target
      })
      expect(page.statusCode).toBe(404)
      expectNoDetails(page)
      const saved = await submitDisplayedForm(jar, decision, target)
      expect(saved.statusCode).toBe(404)
      expectNoDetails(saved)
    })

    test('a missing invitation reveals no details and refuses a response', async () => {
      const { jar } = await visit()
      krds.listDelegations([])
      const page = await injectWithJar(server, jar, {
        method: 'GET',
        url: path
      })
      expect(page.statusCode).toBe(404)
      expectNoDetails(page)
      const saved = await submitDisplayedForm(jar, decision)
      expect(saved.statusCode).toBe(404)
      expectNoDetails(saved)
    })

    test.each([undefined, 'incorrect-csrf-token'])(
      'missing or invalid CSRF is refused: %s',
      async (crumb) => {
        const { jar } = await visit()
        // An explicit missing crumb must not use the helper's default.
        const saved = await injectWithJar(server, jar, {
          method: 'POST',
          url: path,
          payload: { decision, ...(crumb === undefined ? {} : { crumb }) }
        })
        expect(saved.statusCode).toBe(403)
        const page = await injectWithJar(server, jar, {
          method: 'GET',
          url: path
        })
        expect(page.result).toContain('Accept invitation')
      }
    )

    test('an API-rejected identity clears the session and preserves the invitation for sign-in', async () => {
      const { jar } = await visit()
      krds.replyToNextInvitationWith(401)
      const saved = await submitDisplayedForm(jar, decision)
      expect(saved.statusCode).toBe(302)
      expect(saved.headers.location).toBe(
        `/auth/login?returnUrl=${encodeURIComponent(path)}`
      )
      const profile = await injectWithJar(server, jar, {
        method: 'GET',
        url: '/profile'
      })
      expect(profile.statusCode).toBe(302)
      expect(profile.headers.location).toContain('/auth/login')
      expect((await visit()).page.result).toContain('Accept invitation')
    })

    test('an unavailable API cannot produce success or change the pending invitation', async () => {
      const { jar } = await visit()
      krds.replyToNextInvitationWith(503)
      const saved = await submitDisplayedForm(jar, decision)
      expect(saved.statusCode).toBe(503)
      expect(saved.headers.location).toBeUndefined()
      expectNoDetails(saved)
      const page = await injectWithJar(server, jar, {
        method: 'GET',
        url: path
      })
      expect(page.result).toContain('Accept invitation')
      expect(page.result).not.toContain('Invitation accepted')
      expect(page.result).not.toContain('Invitation declined')
    })

    test('a connection failure cannot produce a success confirmation', async () => {
      const { jar } = await visit()
      config.set('krds.baseUrl', 'http://127.0.0.1:1')
      resetKrdsClient()
      try {
        const saved = await submitDisplayedForm(jar, decision)
        expect(saved.statusCode).toBe(503)
        expect(saved.headers.location).toBeUndefined()
        expectNoDetails(saved)
      } finally {
        config.set('krds.baseUrl', krds.baseUrl)
        resetKrdsClient()
      }
      const page = await injectWithJar(server, jar, {
        method: 'GET',
        url: path
      })
      expect(page.result).toContain('Accept invitation')
    })
  })
})
