import crypto from 'node:crypto'

import { config } from '#/config/config.js'
import { createServer } from '#/server/server.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import { resetDefraIdClient } from '#/server/common/helpers/auth/defra-id.js'
import { resetKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  FAKE_CLIENT_ID,
  FAKE_CLIENT_SECRET,
  FAKE_SERVICE_ID,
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

vi.mock('@defra/cdp-auditing', { spy: true })

const PATH = '/your-access'

// The summary card for a business, so assertions can't match another card.
function card(page, business) {
  const cards = page.split('data-testid="relationship"').slice(1)
  return cards.find((html) => html.includes(`>${business}</h2>`)) ?? null
}

// LKPR-437: view the businesses and holdings delegated to me.
describe('#yourAccess', () => {
  let server
  let provider
  let krds

  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    krds = await startFakeKrds({ invitationIssuer: provider.issuer })
    config.set('appBaseUrl', 'http://localhost:3000')
    config.set('auth.oidc.discoveryUrl', provider.discoveryUrl)
    config.set('auth.oidc.clientId', FAKE_CLIENT_ID)
    config.set('auth.oidc.clientSecret', FAKE_CLIENT_SECRET)
    config.set('auth.oidc.serviceId', FAKE_SERVICE_ID)
    config.set('krds.baseUrl', krds.baseUrl)
    config.set('krds.clientId', FAKE_KRDS_CLIENT_ID)
    config.set('krds.clientSecret', FAKE_KRDS_CLIENT_SECRET)
    resetDefraIdClient()
    resetKrdsClient()
    server = await createServer()
    await server.initialize()
  })

  beforeEach(() => {
    krds.listDelegations([])
    krds.failMyDelegationsWith(null)
    krds.failMyInvitationsWith(null)
    krds.failHoldingDetails(false)
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })

  const hillside = {
    id: 'd1',
    businessId: 'C1000001',
    businessName: 'Hillside Farm Ltd',
    delegateName: 'Tom Brown',
    delegateEmail: 'tom.brown@example.com',
    role: 'delegate',
    status: 'active',
    cphNumbers: ['12/345/0001', '12/345/0002'],
    invitedBy: 'Sam Jones',
    createdDate: '2026-11-03T10:00:00Z'
  }
  const valley = {
    ...hillside,
    id: 'd2',
    businessId: 'C2000002',
    businessName: 'Valley Partners',
    cphNumbers: ['55/666/0001'],
    invitedBy: 'Val Green',
    createdDate: '2026-12-01T10:00:00Z'
  }
  const invitation = {
    ...valley,
    id: '5b0c3c1e-4a8f-4c1d-9d3b-0a7e5f6a1b2c',
    status: 'invited',
    role: 'keeper-administrator',
    invitationExpiresDate: '2099-12-15T12:00:00Z'
  }

  /** Signs in someone with these delegations, which can then be changed. */
  async function signInWith(delegations, email = 'tom.brown@example.com') {
    const sub = crypto.randomUUID()
    const give = (list) =>
      krds.listDelegations(
        list.map((item) =>
          item.status === 'active' ? { ...item, delegateSubject: sub } : item
        )
      )
    give(delegations)

    const jar = createCookieJar()
    await signIn({ server, provider, jar, claims: { sub, email } })
    const get = (url) => injectWithJar(server, jar, { method: 'GET', url })
    const post = (url, payload) =>
      injectWithJar(server, jar, {
        method: 'POST',
        url,
        payload: { crumb: jar.get('crumb'), ...payload }
      })
    return { get, post, give }
  }

  test('Should need sign-in', async () => {
    const response = await server.inject(PATH)
    expect(response.statusCode).toBe(statusCodes.redirect)
    expect(response.headers.location).toContain('/auth/login')
  })

  test('Should show each business delegated to me, with my role on each holding', async () => {
    const { get } = await signInWith([hillside, valley])
    const page = (await get(PATH)).result

    expect(page).toContain('<h1 class="govuk-heading-l">Your access</h1>')
    expect(page.split('data-testid="relationship"')).toHaveLength(3)

    const farm = card(page, 'Hillside Farm Ltd')
    expect(farm).toContain('<strong>Delegate</strong> on 2 holdings')
    expect(farm).toContain(
      'Hillside Farm <span class="govuk-body-s app-table-secondary">12/345/0001</span>'
    )
    expect(farm).toContain(
      'Brook Field <span class="govuk-body-s app-table-secondary">12/345/0002</span>'
    )
    expect(farm).toContain('Given by Sam Jones on 3 November 2026')

    const partners = card(page, 'Valley Partners')
    expect(partners).toContain('<strong>Delegate</strong> on 1 holding<')
    expect(partners).toContain('Given by Val Green on 1 December 2026')
    expect(partners).not.toContain('12/345/0001')
  })

  test('Should let me choose a business to work for from its card', async () => {
    const { get, post } = await signInWith([hillside, valley])
    const page = (await get(PATH)).result
    expect(card(page, 'Valley Partners')).toContain(
      'name="business" value="delegate:C2000002"'
    )

    const chosen = await post('/choose-business', {
      business: 'delegate:C2000002'
    })
    expect(chosen.headers.location).toBe('/choose-holding')

    const after = (await get(PATH)).result
    expect(card(after, 'Valley Partners')).toContain('Working for now')
    expect(card(after, 'Valley Partners')).not.toContain(
      'Work for this business'
    )
    expect(card(after, 'Hillside Farm Ltd')).toContain('Work for this business')
  })

  // A CPH holder can also be a delegate on someone else's business.
  test('Should show a CPH holder their own business and the ones they are a delegate for', async () => {
    const { get } = await signInWith(
      [{ ...valley, delegateEmail: 'agent@example.com' }],
      'agent@example.com'
    )
    const page = (await get(PATH)).result

    const own = card(page, 'Hillside Farm Ltd')
    expect(own).toContain('<strong>CPH holder</strong> on 2 holdings')
    expect(own).not.toContain('Given by')
    // Their only business, so it's the one they're working for.
    expect(own).toContain('Working for now')

    const delegated = card(page, 'Valley Partners')
    expect(delegated).toContain('<strong>Delegate</strong> on 1 holding<')
    expect(delegated).toContain('value="delegate:C2000002"')
  })

  test('Should show a keeper administrator and delegate role on the same business together', async () => {
    const { get } = await signInWith([
      { ...hillside, keeperAdministratorCphNumbers: ['12/345/0002'] }
    ])
    const page = (await get(PATH)).result

    expect(page.split('data-testid="relationship"')).toHaveLength(2)
    const farm = card(page, 'Hillside Farm Ltd')
    expect(farm).toContain('<strong>Keeper administrator</strong> on 1 holding')
    expect(farm).toContain('<strong>Delegate</strong> on 1 holding')
    expect(farm).toMatch(
      /12\/345\/0002<\/span><\/td>\s*<td[^>]*>Keeper administrator/
    )
    expect(farm).toMatch(/12\/345\/0001<\/span><\/td>\s*<td[^>]*>Delegate/)
    // They manage it as a keeper administrator: their only business.
    expect(farm).toContain('Working for now')
  })

  test('Should show only current access when it is removed or ends', async () => {
    const { get, give } = await signInWith([hillside, valley])
    expect(card((await get(PATH)).result, 'Valley Partners')).not.toBeNull()

    give([hillside, { ...valley, status: 'expired' }])
    const page = (await get(PATH)).result
    expect(card(page, 'Valley Partners')).toBeNull()
    expect(card(page, 'Hillside Farm Ltd')).not.toBeNull()

    give([{ ...hillside, cphNumbers: ['12/345/0002'] }])
    const amended = card((await get(PATH)).result, 'Hillside Farm Ltd')
    expect(amended).toContain('<strong>Delegate</strong> on 1 holding')
    expect(amended).not.toContain('12/345/0001')
  })

  test('Should have nothing to choose with no active access', async () => {
    const { get } = await signInWith([])
    const page = (await get(PATH)).result

    expect(page).toContain(
      'You do not have access to any businesses or holdings at the moment.'
    )
    expect(page).not.toContain('data-testid="relationship"')
    expect(page).not.toContain('Work for this business')
  })

  test('Should list invitations waiting for me', async () => {
    const { get } = await signInWith([
      hillside,
      { ...invitation, delegateEmail: 'Tom.Brown@example.com' },
      { ...invitation, id: 'expired', invitationExpiresDate: '2000-01-01' },
      { ...invitation, id: 'other', delegateEmail: 'other@example.com' }
    ])
    const page = (await get(PATH)).result

    expect(page).toContain('Invitations waiting for you')
    expect(page).toContain(
      `<a class="govuk-link" href="/invitation?id=${invitation.id}">Valley Partners</a> – keeper administrator on 55/666/0001`
    )
    expect(page).not.toContain('invitation?id=expired')
    expect(page).not.toContain('invitation?id=other')
    // An invitation gives no access until it's accepted.
    expect(card(page, 'Valley Partners')).toBeNull()
  })

  test('Should say an invitation is for all of a business’s holdings', async () => {
    const { get } = await signInWith([
      {
        ...invitation,
        businessId: 'C1000001',
        businessName: 'Hillside Farm Ltd',
        cphNumbers: ['12/345/0001', '12/345/0002']
      },
      {
        ...invitation,
        id: '7c1d4d2f-5b9a-4d2e-8e4c-1b8f6a7b2c3d',
        businessId: 'C1000001',
        businessName: 'Hillside Farm Ltd',
        role: 'delegate',
        cphNumbers: ['12/345/0001']
      }
    ])
    const page = (await get(PATH)).result

    expect(page).toContain(
      'Hillside Farm Ltd</a> – keeper administrator on All 2 holdings'
    )
    expect(page).toContain('Hillside Farm Ltd</a> – delegate on 12/345/0001')
  })

  test('Should show a delegate Your access in the main navigation', async () => {
    const { get } = await signInWith([hillside])
    const page = (await get(PATH)).result

    expect(page).toContain('<h1 class="govuk-heading-l">Your access</h1>')
    expect(page).not.toContain('class="app-sub-navigation"')
  })

  test('Should show an administrator Your access under Manage access', async () => {
    const { get } = await signInWith([], 'agent@example.com')
    const response = await get(PATH)
    const page = response.result

    expect(page).toMatch(/<title>\s*Your access – Manage access/)
    expect(page).toContain('<h1 class="govuk-heading-l">Manage access</h1>')
    expect(page).toContain('<h2 class="govuk-heading-m">Your access</h2>')
    expect(page).toMatch(
      /<span class="govuk-caption-l">Hillside Farm Ltd<\/span>\s*<h1 class="govuk-heading-l">Manage access/
    )
    expect(page).toContain('href="/people">People with access</a>')
    expect(page).toContain(
      'href="/your-access" aria-current="page">Your access</a>'
    )

    const people = (await get('/people')).result
    expect(people).toContain(
      'href="/people" aria-current="page">People with access</a>'
    )
    expect(people).toContain('href="/your-access">Your access</a>')
  })

  test('Should still show my access if invitations cannot be listed', async () => {
    const { get } = await signInWith([hillside, invitation])
    krds.failMyInvitationsWith(503)
    const response = await get(PATH)

    expect(response.statusCode).toBe(statusCodes.ok)
    expect(card(response.result, 'Hillside Farm Ltd')).not.toBeNull()
    expect(response.result).not.toContain('Invitations waiting for you')
  })

  test('Should say so if a delegate’s access cannot be listed', async () => {
    const { get } = await signInWith([hillside])
    krds.failMyDelegationsWith(503)
    const response = await get(PATH)

    expect(response.statusCode).toBe(503)
    expect(response.result).not.toContain('data-testid="relationship"')
  })

  test('Should still show a CPH holder their business if delegations cannot be listed', async () => {
    const { get } = await signInWith([], 'agent@example.com')
    krds.failMyDelegationsWith(503)
    const page = (await get(PATH)).result

    expect(card(page, 'Hillside Farm Ltd')).toContain('CPH holder')
    expect(page).toContain(
      'We cannot show the businesses you are a delegate for at the moment.'
    )
  })

  test('Should sign in again if KRDS refuses the ID token', async () => {
    const { get } = await signInWith([hillside])
    krds.failMyDelegationsWith(401)
    const response = await get(PATH)

    expect(response.headers.location).toBe(
      `/auth/login?returnUrl=${encodeURIComponent(PATH)}`
    )
  })

  test('Should send the old delegated holdings page to Your access', async () => {
    const { get } = await signInWith([hillside])
    expect((await get('/my-holdings')).headers.location).toBe(PATH)
  })

  test('Should not be cached', async () => {
    const { get } = await signInWith([hillside])
    const response = await get(PATH)
    expect(response.headers['cache-control']).toContain('no-store')
  })
})
