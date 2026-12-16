import crypto from 'node:crypto'

import { audit } from '@defra/cdp-auditing'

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

const BUSINESS = '/choose-business'
const CHOOSE = '/choose-holding'
const HOLDING = '/holding'

const DENIED = 'You do not have access to this holding'

// US-DEL-01: a delegate acts for the keepers who gave them access.
describe('#acting', () => {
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
    cphNumbers: ['12/345/0001', '12/345/0002']
  }
  const valley = {
    ...hillside,
    id: 'd2',
    businessId: 'C2000002',
    businessName: 'Valley Partners',
    cphNumbers: ['55/666/0001']
  }

  /** Signs in someone with these delegations, which can then be changed. */
  async function signInWith(delegations, email = 'tom.brown@example.com') {
    const sub = crypto.randomUUID()
    const give = (list) =>
      krds.listDelegations(
        list.map((item) => ({ ...item, delegateSubject: sub }))
      )
    give(delegations)

    const jar = createCookieJar()
    await signIn({ server, provider, jar, claims: { sub, email } })
    const get = (url) => injectWithJar(server, jar, { method: 'GET', url })
    const post = async (url, payload = {}) => {
      await get('/cookies')
      return injectWithJar(server, jar, {
        method: 'POST',
        url,
        payload: { crumb: jar.get('crumb'), ...payload }
      })
    }
    return { get, post, give }
  }

  function expectAudited(outcome, businessId, cphNumber) {
    expect(audit).toHaveBeenLastCalledWith(
      {
        event: 'act-for-keeper',
        outcome,
        accountId: expect.any(String),
        role: 'delegate',
        businessId,
        cphNumber
      },
      expect.any(String)
    )
  }

  test('Should start from the delegated holdings page', async () => {
    const { get, give } = await signInWith([hillside])
    expect((await get('/my-holdings')).result).toContain(
      'href="/choose-business"'
    )

    give([])
    expect((await get('/my-holdings')).result).not.toContain(
      'href="/choose-business"'
    )
  })

  test('Should choose the business, then the holding', async () => {
    const { get, post } = await signInWith([valley, hillside])

    const businesses = await get(BUSINESS)
    expect(businesses.result).toContain('Hillside Farm Ltd')
    expect(businesses.result).toContain('Delegate – 2 holdings')
    expect(businesses.result).toContain('Valley Partners')
    expect(businesses.result).toContain('Delegate – 1 holding')

    const business = await post(BUSINESS, { business: 'delegate:C1000001' })
    expect(business.headers.location).toBe(CHOOSE)

    const holdings = await get(CHOOSE)
    expect(holdings.result).toContain('Hillside Farm (12/345/0001)')
    expect(holdings.result).toContain('Brook Field (12/345/0002)')
    expect(holdings.result).not.toContain('55/666/0001')
    expect(audit).not.toHaveBeenCalled()

    const chosen = await post(CHOOSE, { holding: '12/345/0002' })
    expect(chosen.headers.location).toBe(HOLDING)
    expect(audit).toHaveBeenCalledTimes(1)
    expectAudited('allowed', 'C1000001', '12/345/0002')

    const { result } = await get(HOLDING)
    expect(result).toMatch(/data-testid="holding-name">Brook Field</)
    expect(result).toContain('12/345/0002')
    expect(result).toContain('Brook Street')
    expect(result).toContain('Hillside Farm Ltd')
    expect(result).toContain('href="/choose-holding"')

    expect((await get(BUSINESS)).result).toMatch(
      /value="delegate:C1000001" checked/
    )
    expect((await get(CHOOSE)).result).toMatch(/value="12\/345\/0002" checked/)
  })

  test('Should not ask when there is only one business and holding', async () => {
    const { get } = await signInWith([valley])
    expect((await get(BUSINESS)).headers.location).toBe(CHOOSE)
    expect((await get(CHOOSE)).headers.location).toBe(HOLDING)
    expectAudited('allowed', 'C2000002', '55/666/0001')

    const { result } = await get(HOLDING)
    expect(result).toContain('Valley Farm')
    expect(result).not.toContain('href="/choose-holding"')
  })

  test('Should ask again when nothing is chosen', async () => {
    const { get, post } = await signInWith([valley, hillside])
    const business = await post(BUSINESS)
    expect(business.statusCode).toBe(statusCodes.badRequest)
    expect(business.result).toContain('Select the business')

    await post(BUSINESS, { business: 'delegate:C1000001' })
    for (const holding of [undefined, 'nonsense']) {
      const response = await post(CHOOSE, { holding })
      expect(response.statusCode).toBe(statusCodes.badRequest)
      expect(response.result).toContain('Select the holding')
    }
    expect((await get(HOLDING)).headers.location).toBe(CHOOSE)
    expect(audit).not.toHaveBeenCalled()
  })

  test('Should not skip choosing a business', async () => {
    const { get, post } = await signInWith([valley, hillside])
    expect((await get(CHOOSE)).headers.location).toBe(BUSINESS)
    expect((await get(HOLDING)).headers.location).toBe(BUSINESS)
    expect(
      (await post(CHOOSE, { holding: '12/345/0001' })).headers.location
    ).toBe(BUSINESS)
  })

  test('Should refuse a business they are not an active delegate for', async () => {
    const { post } = await signInWith([
      hillside,
      { ...valley, status: 'invited' }
    ])
    for (const business of ['delegate:C2000002', 'C1000001']) {
      expect((await post(BUSINESS, { business })).statusCode).toBe(
        statusCodes.badRequest
      )
    }
  })

  test('Should refuse and record a holding outside the delegation', async () => {
    const { post } = await signInWith([
      { ...hillside, cphNumbers: ['12/345/0001'] },
      valley
    ])
    await post(BUSINESS, { business: 'delegate:C1000001' })

    // One of the business's holdings, then one from their other delegation.
    for (const holding of ['12/345/0002', '55/666/0001']) {
      await post(BUSINESS, { business: 'delegate:C1000001' })
      const response = await post(CHOOSE, { holding })
      expect(response.statusCode).toBe(statusCodes.forbidden)
      expect(response.result).toContain(DENIED)
      expectAudited('rejected', 'C1000001', holding)
    }
  })

  test('Should stop at once when access ends, keeping other access', async () => {
    const { get, post, give } = await signInWith([hillside, valley])
    await post(BUSINESS, { business: 'delegate:C1000001' })
    await post(CHOOSE, { holding: '12/345/0002' })

    give([valley])
    const refused = await get(HOLDING)
    expect(refused.statusCode).toBe(statusCodes.forbidden)
    expect(refused.result).toContain(DENIED)
    expectAudited('rejected', 'C1000001', '12/345/0002')

    expect((await get(BUSINESS)).headers.location).toBe(CHOOSE)
    expect((await get(CHOOSE)).headers.location).toBe(HOLDING)
    expect((await get(HOLDING)).result).toContain('Valley Farm')
  })

  test('Should stop when only that holding is taken away', async () => {
    const { get, post, give } = await signInWith([hillside])
    await get(BUSINESS)
    await post(CHOOSE, { holding: '12/345/0002' })

    give([{ ...hillside, cphNumbers: ['12/345/0001'] }])
    expect((await get(HOLDING)).statusCode).toBe(statusCodes.forbidden)
    expectAudited('rejected', 'C1000001', '12/345/0002')
  })

  test('Should show the holding when KRDS has no address', async () => {
    const { get } = await signInWith([valley])
    await get(BUSINESS)
    await get(CHOOSE)
    krds.failHoldingDetails()
    const page = await get(HOLDING)
    expect(page.statusCode).toBe(statusCodes.ok)
    expect(page.result).toContain('Not available')
  })

  test('Should give no access when KRDS cannot check', async () => {
    const { get } = await signInWith([valley])
    await get(BUSINESS)
    await get(CHOOSE)

    krds.failMyDelegationsWith(503)
    for (const url of [BUSINESS, CHOOSE, HOLDING]) {
      const page = await get(url)
      expect(page.statusCode).toBeGreaterThanOrEqual(500)
      expect(page.result).not.toContain('Valley Farm')
    }
  })

  test.each([BUSINESS, HOLDING])(
    'Should sign in again from %s when the identity has expired',
    async (url) => {
      const { get } = await signInWith([valley])
      await get(BUSINESS)
      krds.failMyDelegationsWith(401)
      expect((await get(url)).headers.location).toContain('/auth/login')
    }
  )

  test.each([BUSINESS, CHOOSE, HOLDING])(
    'Should send a signed-out visitor to %s to sign in',
    async (url) => {
      const response = await server.inject({ method: 'GET', url })
      expect(response.headers.location).toContain('/auth/login')
    }
  )

  describe('A CPH holder who is also a delegate', () => {
    const holder = 'agent@example.com'

    test('Should switch between the two', async () => {
      const { get, post } = await signInWith([valley], holder)
      expect((await get('/business')).result).toContain('change-business')

      const { result } = await get(BUSINESS)
      expect(result).toContain('CPH holder – 2 holdings')
      expect(result).toContain('Delegate – 1 holding')

      await post(BUSINESS, { business: 'delegate:C2000002' })
      await get(CHOOSE)
      const holding = (await get(HOLDING)).result
      expect(holding).toContain('Valley Farm')
      expect(holding).toContain('for Valley Partners (delegate)')
      expect(holding).not.toContain('Hillside')

      const own = await post(BUSINESS, { business: 'C1000001' })
      expect(own.headers.location).toBe('/business')
      expect((await get(HOLDING)).headers.location).toBe(BUSINESS)
    })

    test('Should only ever manage access to their own business', async () => {
      const { get, post } = await signInWith([valley], holder)
      await post(BUSINESS, { business: 'delegate:C2000002' })
      await get(CHOOSE)

      const people = await get('/people')
      expect(people.result).toContain('Hillside Farm Ltd')
      expect(people.result).toContain('for Hillside Farm Ltd (cph holder)')
      expect(people.result).not.toContain('Valley')
    })

    test('Should still reach their own business when KRDS cannot list the others', async () => {
      const { get, post } = await signInWith([valley], holder)
      krds.failMyDelegationsWith(503)

      const page = await get(BUSINESS)
      expect(page.statusCode).toBe(statusCodes.ok)
      expect(page.result).toContain('We cannot show the businesses')
      expect(
        (await post(BUSINESS, { business: 'C1000001' })).headers.location
      ).toBe('/business')
    })
  })
})
