import crypto from 'node:crypto'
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
const manage = `/people/${id}/manage`
const withdraw = `/people/${id}/withdraw`
const invitation = `/invitation?id=${id}`
const offered = {
  id,
  businessId: 'C1000001',
  delegateName: 'Tom Brown',
  delegateEmail: 'tom@example.com',
  invitedBy: 'Jane Holder',
  role: 'delegate',
  status: 'invited',
  cphNumbers: ['12/345/0001'],
  invitationExpiresDate: '2099-12-15T12:00:00Z'
}

describe('manage and withdraw invitations', () => {
  let provider, krds, server
  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    krds = await startFakeKrds({ invitationIssuer: provider.issuer })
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
  beforeEach(() => {
    krds.listDelegations([{ ...offered }])
    krds.withdrawalRequests.length = 0
  })
  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })

  async function login(email = 'agent@example.com', sub = crypto.randomUUID()) {
    const jar = createCookieJar()
    await signIn({
      server,
      provider,
      jar,
      claims: { sub, email }
    })
    return jar
  }
  const get = (jar, url) => injectWithJar(server, jar, { method: 'GET', url })
  async function post(jar, url = withdraw, payload = {}, csrf = true) {
    await get(jar, '/cookies')
    return injectWithJar(server, jar, {
      method: 'POST',
      url,
      payload: { ...(csrf ? { crumb: jar.get('crumb') } : {}), ...payload }
    })
  }

  test('pending and active delegates have Manage links; holders do not', async () => {
    const jar = await login()
    let page = await get(jar, '/people')
    expect(page.result).toContain(`href="${manage}"`)
    expect(page.result.match(/>Manage<span/g)).toHaveLength(1)
    krds.listDelegations([{ ...offered, status: 'active' }])
    page = await get(jar, '/people')
    expect(page.result).toContain(`href="/people/${id}"`)
  })
  test('viewing a pending invitation shows its details and never withdraws it', async () => {
    const jar = await login()
    const page = await get(jar, manage)
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain('Tom Brown')
    expect(page.result).toContain('tom@example.com')
    expect(page.result).toContain('Hillside Farm')
    expect(page.result).toContain('Withdraw invitation')
    expect(page.headers['cache-control']).toContain('no-store')
    expect(krds.withdrawalRequests).toHaveLength(0)
  })
  test('shows the role offered in a keeper-administrator invitation', async () => {
    krds.listDelegations([{ ...offered, role: 'keeper-administrator' }])
    const jar = await login()
    expect((await get(jar, '/people')).result).toContain(`href="${manage}"`)
    const page = await get(jar, manage)
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain('Keeper administrator')
    expect(page.result).toContain('Withdraw invitation')
  })
  function administratorGrant(role = 'keeper-administrator') {
    return {
      ...offered,
      id: '83a8d69d-5c02-4417-bfb0-34c73acd6700',
      delegateName: 'Alex Administrator',
      delegateEmail: 'administrator@example.com',
      delegateSubject: 'administrator-subject',
      status: 'active',
      role,
      cphNumbers:
        role === 'delegate' ? ['12/345/0001', '12/345/0002'] : ['12/345/0001'],
      keeperAdministratorCphNumbers: role === 'delegate' ? ['12/345/0001'] : []
    }
  }
  test.each(['keeper-administrator', 'delegate'])(
    'an active administrator with underlying role %s can manage and withdraw',
    async (role) => {
      krds.listDelegations([{ ...offered }, administratorGrant(role)])
      const jar = await login(
        'administrator@example.com',
        'administrator-subject'
      )
      expect((await get(jar, '/people')).result).toContain(`href="${manage}"`)
      const page = await get(jar, manage)
      expect(page.statusCode).toBe(200)
      expect(page.result).toContain('Withdraw invitation')
      expect((await post(jar)).statusCode).toBe(303)
      expect((await get(jar, '/people')).result).not.toContain('Tom Brown')
    }
  )
  test('a keeper administrator cannot withdraw outside their holding scope', async () => {
    krds.listDelegations([
      { ...offered, cphNumbers: ['12/345/0001', '12/345/0002'] },
      administratorGrant('delegate')
    ])
    const jar = await login(
      'administrator@example.com',
      'administrator-subject'
    )
    expect((await get(jar, '/people')).result).not.toContain(`href="${manage}"`)
    expect((await get(jar, manage)).statusCode).toBe(404)
    expect((await post(jar)).statusCode).toBe(404)
    expect(krds.withdrawalRequests).toHaveLength(0)
  })
  test.each(['demoted', 'revoked'])(
    'administrator permission %s after viewing cannot use the old form',
    async (change) => {
      const grant = administratorGrant()
      krds.listDelegations([{ ...offered }, grant])
      const jar = await login(
        'administrator@example.com',
        'administrator-subject'
      )
      expect((await get(jar, manage)).statusCode).toBe(200)
      if (change === 'demoted') {
        grant.role = 'delegate'
        grant.keeperAdministratorCphNumbers = []
      } else {
        grant.status = 'revoked'
      }
      expect([302, 403]).toContain((await post(jar)).statusCode)
      expect(krds.withdrawalRequests).toHaveLength(0)
    }
  )
  test('withdrawal hides the invitation, confirms once and is safe to repeat', async () => {
    const jar = await login()
    for (let retry = 0; retry < 2; retry++) {
      const saved = await post(jar)
      expect(saved.statusCode).toBe(303)
      expect(saved.headers.location).toBe('/people')
    }
    const page = await get(jar, '/people')
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain(
      'Invitation withdrawn. The recipient can no longer accept it.'
    )
    expect(page.result).not.toContain('Tom Brown')
    expect(page.result).not.toContain(`href="${manage}"`)
    expect((await get(jar, '/people')).result).not.toContain(
      'Invitation withdrawn.'
    )
    expect(krds.withdrawalRequests[0].payload).toEqual({
      businessId: 'C1000001'
    })
  })
  test('old recipient link explains withdrawal and a previously opened form cannot accept or decline', async () => {
    const recipient = await login('tom@example.com')
    expect((await get(recipient, invitation)).result).toContain(
      'Accept invitation'
    )
    const holder = await login()
    expect((await post(holder)).statusCode).toBe(303)
    const page = await get(recipient, invitation)
    expect(page.statusCode).toBe(200)
    expect(page.result).toContain('Invitation withdrawn')
    expect(page.result).toContain('no longer valid')
    expect(page.result).not.toContain('Accept invitation')
    expect(page.result).not.toContain('Decline invitation')
    for (const decision of ['accept', 'decline']) {
      expect((await post(recipient, invitation, { decision })).statusCode).toBe(
        409
      )
    }
    expect((await get(recipient, '/my-holdings')).result).not.toContain(
      '12/345/0001'
    )
  })
  test.each(['active', 'declined', 'expired'])(
    'cannot withdraw a %s invitation',
    async (status) => {
      krds.listDelegations([{ ...offered, status }])
      const jar = await login()
      const page = await get(jar, manage)
      expect(page.statusCode).toBe(200)
      expect(page.result).not.toContain('Withdraw invitation')
      expect((await post(jar)).statusCode).toBe(409)
    }
  )
  test('acceptance or expiry after opening Manage refuses the stale withdrawal form', async () => {
    const jar = await login()
    await get(jar, manage)
    krds.listDelegations([{ ...offered, status: 'active' }])
    expect((await post(jar)).statusCode).toBe(409)
    krds.listDelegations([
      { ...offered, invitationExpiresDate: '2000-01-01T00:00:00Z' }
    ])
    expect((await post(jar)).statusCode).toBe(409)
  })
  test('requires sign-in and CSRF protection', async () => {
    expect((await server.inject(manage)).statusCode).toBe(302)
    const jar = await login()
    expect((await post(jar, withdraw, {}, false)).statusCode).toBe(403)
    expect(krds.withdrawalRequests).toHaveLength(0)
  })
  test.each(['invalid', '00000000-0000-4000-8000-000000000000'])(
    'invalid or unknown ID %s reveals no invitation details',
    async (badId) => {
      const jar = await login()
      const page = await get(jar, `/people/${badId}/manage`)
      expect(page.statusCode).toBe(404)
      expect(page.result).not.toContain('Tom Brown')
    }
  )
  test('cannot manage another business or holdings outside current CPH authority', async () => {
    const jar = await login()
    krds.listDelegations([{ ...offered, businessId: 'C2000002' }])
    expect((await get(jar, manage)).statusCode).toBe(404)
    expect((await post(jar)).statusCode).toBe(404)
    krds.listDelegations([{ ...offered, cphNumbers: ['99/999/9999'] }])
    expect((await get(jar, '/people')).result).not.toContain(`href="${manage}"`)
    expect((await post(jar)).statusCode).toBe(404)
  })
  test('delegates cannot manage or withdraw, including forged actor input', async () => {
    krds.listDelegations([
      { ...offered, status: 'active', delegateSubject: 'delegate-subject' }
    ])
    const jar = await login('tom@example.com', 'delegate-subject')
    expect((await get(jar, manage)).statusCode).toBe(403)
    expect(
      (
        await post(jar, withdraw, {
          accountId: 'holder',
          subject: 'holder',
          businessId: 'C1000001'
        })
      ).statusCode
    ).toBe(403)
    expect(krds.withdrawalRequests).toHaveLength(0)
  })
  test.each([403, 404, 503])(
    'API failure %s does not display a success confirmation',
    async (status) => {
      const jar = await login()
      krds.replyToNextManagementWith(status)
      const result = await post(jar)
      expect(result.statusCode).toBe(status === 503 ? 503 : 404)
      expect((await get(jar, '/people')).result).not.toContain(
        'Invitation withdrawn.'
      )
    }
  )
  test('expired identity restarts sign-in with the management page as the return URL', async () => {
    const jar = await login()
    krds.replyToNextManagementWith(401)
    const page = await get(jar, manage)
    expect(page.statusCode).toBe(302)
    expect(page.headers.location).toBe(
      `/auth/login?returnUrl=${encodeURIComponent(manage)}`
    )
  })
  test('escapes untrusted invitation names', async () => {
    krds.listDelegations([
      { ...offered, delegateName: '<script>alert(1)</script>' }
    ])
    const page = await get(await login(), manage)
    expect(page.result).not.toContain('<script>alert(1)</script>')
    expect(page.result).toContain('&lt;script&gt;')
  })
  test('does not show mismatched invitation details returned by the API', async () => {
    const jar = await login()
    krds.replyToNextManagementWith(200, {
      invitation: { ...offered, businessId: 'another-business' },
      businessName: 'Private business',
      holdings: []
    })
    const page = await get(jar, manage)
    expect(page.statusCode).toBe(404)
    expect(page.result).not.toContain('Private business')
    expect(page.result).not.toContain('Tom Brown')
  })
  test.each([
    { id, status: 'active' },
    { id: 'another-id', status: 'withdrawn' }
  ])(
    'does not confirm withdrawal for an unexpected API response %j',
    async (body) => {
      const jar = await login()
      krds.replyToNextManagementWith(200, body)
      expect((await post(jar)).statusCode).toBe(503)
      expect((await get(jar, '/people')).result).not.toContain(
        'Invitation withdrawn.'
      )
    }
  )
})
