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
  samHolderRecords,
  startFakeKrds
} from '#/test-helpers/fake-krds.js'
import {
  createCookieJar,
  injectWithJar,
  signIn
} from '#/test-helpers/sign-in.js'

vi.mock('@defra/cdp-auditing', { spy: true })

const PEOPLE = '/people'
const ROLE = '/people/add/role'
const DETAILS = '/people/add/details'
const HOLDINGS = '/people/add/holdings'
const CHOOSE = '/people/add/holdings/choose'
const CHECK = '/people/add/check'
const SENT = '/people/add/sent'

const tom = { name: 'Tom Brown', email: 'Tom.Brown@example.com' }

// US-KA-03: a CPH holder appoints a delegate.
describe('#delegates', () => {
  let server
  let provider
  let krds

  beforeAll(async () => {
    provider = await startFakeOidcProvider()
    krds = await startFakeKrds({
      invitationIssuer: provider.issuer,
      sam: {
        ...samHolderRecords,
        'single@example.com': samHolderRecords['agent@example.com'].slice(0, 1)
      }
    })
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
    krds.delegationRequests.length = 0
    krds.eligibilityRequests.length = 0
    krds.failEligibilityWith(null)
    krds.listDelegations([])
  })

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })

  async function signInAs(
    email = 'agent@example.com',
    sub = crypto.randomUUID()
  ) {
    const jar = createCookieJar()
    await signIn({
      server,
      provider,
      jar,
      claims: { sub, email }
    })
    const get = (url) => injectWithJar(server, jar, { method: 'GET', url })
    const post = async (url, payload = {}) => {
      const page = await get('/cookies')
      const crumb =
        jar.get('crumb') ?? /crumb[^>]*value="([^"]+)"/.exec(page.result)[1]
      return injectWithJar(server, jar, {
        method: 'POST',
        url,
        payload: { crumb, ...payload }
      })
    }
    return { get, post }
  }

  /** Signs in and chooses the role, the first step of adding a person. */
  async function startAdding(email) {
    const user = await signInAs(email)
    await user.post(ROLE, { role: 'delegate' })
    return user
  }

  const invited = {
    businessId: 'C1000001',
    delegateName: 'Tom Brown',
    delegateEmail: 'tom.brown@example.com',
    role: 'delegate',
    status: 'invited',
    cphNumbers: ['12/345/0002'],
    invitedBy: 'Ada Agent',
    createdDate: '2026-12-07T10:30:00.1234567Z',
    invitationExpiresDate: '2026-12-14T10:30:00.1234567Z'
  }

  describe('People with access', () => {
    test('Should be reached from the business overview', async () => {
      const { get } = await signInAs()
      const alone = await get('/business')
      expect(alone.result).toContain('href="/people"')
      expect(alone.result).toContain('1 person<br>')
      expect(alone.result).not.toContain('/people/add')

      krds.listDelegations([invited, { ...invited, status: 'active' }])
      expect((await get('/business')).result).toContain(
        '2 people, 1 invitation waiting'
      )
    })

    test('Should start with only the CPH holder', async () => {
      const { get } = await signInAs()
      const { result } = await get(PEOPLE)
      expect(result).toContain('Manage access')
      expect(result).toContain('agent@example.com')
      expect(result).toContain('CPH holder')
      expect(result).toContain('You have not given anyone access')
      expect(result).toContain('href="/people/add/role?new=1"')
      expect(result).not.toContain('people-invitations')
    })

    test('Should list invitations', async () => {
      krds.listDelegations([
        invited,
        {
          ...invited,
          delegateName: 'Lucy Hart',
          delegateEmail: 'lucy@example.com',
          status: 'expired',
          cphNumbers: ['12/345/0001', '12/345/0002']
        },
        { ...invited, delegateName: 'Elsewhere', businessId: 'C2000002' }
      ])
      const { get } = await signInAs()
      const { result } = await get(PEOPLE)
      expect(result).toContain('Sent 7 December 2026 by Ada Agent')
      expect(result).toContain('Expires 14 December 2026')
      expect(result).toContain('Expired 14 December 2026')
      expect(result).toContain('All 2 holdings')
      expect(result).not.toContain('Elsewhere')
    })

    test('Should show the people on one holding', async () => {
      krds.listDelegations([invited])
      const { get } = await signInAs()
      const on = await get(`${PEOPLE}?holding=12%2F345%2F0002`)
      expect(on.result).toContain('People who can act on Brook Field')
      expect(on.result).toContain('Tom Brown')
      expect(
        (await get(`${PEOPLE}?holding=12%2F345%2F0001`)).result
      ).not.toContain('Tom Brown')
    })

    test('Should search, escaping the search', async () => {
      krds.listDelegations([
        invited,
        { ...invited, delegateName: 'Lucy', delegateEmail: 'l@example.com' }
      ])
      const { get } = await signInAs()
      const found = await get(`${PEOPLE}?q=TOM`)
      expect(found.result).toContain('1 person matches')
      expect(found.result).not.toContain('Lucy')
      expect((await get(`${PEOPLE}?q=%3Cimg%3E`)).result).not.toContain('<img>')
    })

    test('Should list the other CPH holders, who are not delegated access', async () => {
      await signInAs('partner@example.com')
      const { get } = await signInAs()
      const { result } = await get(PEOPLE)
      expect(result).toContain('partner@example.com')
      expect(result.match(/\(you\)/g)).toHaveLength(1)
      expect(result).toContain('You have not given anyone access')
      expect((await get('/business')).result).toContain('2 people<br>')
    })

    test('Should show when active people last signed in', async () => {
      const active = { ...invited, status: 'active' }
      krds.listDelegations([
        { ...active, lastSignInDate: '2026-12-08T14:00:00Z' },
        { ...active, delegateName: 'Lucy Hart', delegateEmail: 'l@example.com' }
      ])
      const { get } = await signInAs()
      const { result } = await get(PEOPLE)
      const activeTable = result.slice(result.indexOf('people-active'))
      expect(activeTable).toContain('8 December 2026')
      expect(activeTable).toContain('Not yet')
      expect(result).not.toContain('people-invitations')
      expect(result).not.toContain('You have not given anyone access')
    })

    test('Should name roles from later stories', async () => {
      krds.listDelegations([
        { ...invited, status: 'active', role: 'keeper-administrator' }
      ])
      const { get } = await signInAs()
      expect((await get(PEOPLE)).result).toContain(
        '<td class="govuk-table__cell">Keeper administrator</td>'
      )
    })

    test('Should page through the active people, 20 at a time', async () => {
      krds.listDelegations(
        Array.from({ length: 25 }, (_, index) => {
          const number = String(index + 1).padStart(2, '0')
          return {
            ...invited,
            status: 'active',
            delegateName: `Person ${number}`,
            delegateEmail: `person${number}@example.com`
          }
        })
      )
      const { get } = await signInAs()
      const first = (await get(PEOPLE)).result
      expect(first).toMatch(/Showing 1 to 20 of 2\d active people/)
      expect(first).toContain('href="/people?page=2"')
      expect(first).not.toContain('Person 25')

      const second = (await get(`${PEOPLE}?page=2`)).result
      expect(second).toContain('Person 25')
      expect(second).not.toContain('Person 01')
      expect((await get(`${PEOPLE}?page=99`)).result).toContain('Person 25')
    })

    test('Should keep the holding when paging', async () => {
      krds.listDelegations(
        Array.from({ length: 21 }, (_, index) => ({
          ...invited,
          status: 'active',
          delegateEmail: `p${index}@example.com`
        }))
      )
      const { get } = await signInAs()
      expect((await get(`${PEOPLE}?holding=12%2F345%2F0002`)).result).toContain(
        'href="/people?holding=12%2F345%2F0002&amp;page=2"'
      )
    })

    test('Should still work when KRDS cannot list delegations', async () => {
      krds.listDelegations(null)
      const { get, post } = await startAdding()
      expect((await get(PEOPLE)).result).toContain(
        'We cannot show the people you have invited'
      )
      expect((await get('/business')).result).toContain('Manage access')
      expect((await post(DETAILS, tom)).headers.location).toBe(HOLDINGS)
    })

    test('Should refuse someone already invited, unless it expired', async () => {
      krds.listDelegations([invited])
      const { post } = await startAdding()
      expect((await post(DETAILS, tom)).headers.location).toBe(
        '/people/add/cannot-appoint?reason=existing'
      )
      krds.listDelegations([{ ...invited, status: 'expired' }])
      expect((await post(DETAILS, tom)).headers.location).toBe(HOLDINGS)
    })

    test.each(['declined', 'expired', 'withdrawn'])(
      'Should allow a new invitation after the previous one was %s',
      async (status) => {
        krds.listDelegations([{ ...invited, status }])
        const { get, post } = await startAdding()
        expect((await post(DETAILS, tom)).headers.location).toBe(HOLDINGS)
        await post(HOLDINGS, { scope: 'all' })
        expect((await get(CHECK)).result).toContain('Tom Brown')
        expect((await post(CHECK)).headers.location).toBe(SENT)
        expect(krds.delegationRequests).toHaveLength(1)
        expect(krds.delegationRequests[0]).toMatchObject({
          businessId: 'C1000001',
          delegateEmail: 'tom.brown@example.com',
          cphNumbers: ['12/345/0001', '12/345/0002']
        })
      }
    )

    test.each(['invited', 'active'])(
      'Should still block a duplicate when the person is %s',
      async (status) => {
        krds.listDelegations([{ ...invited, status }])
        const { post } = await startAdding()
        expect((await post(DETAILS, tom)).headers.location).toBe(
          '/people/add/cannot-appoint?reason=existing'
        )
        expect(krds.delegationRequests).toHaveLength(0)
      }
    )
  })

  test('Should ask for the role first', async () => {
    const { get, post } = await signInAs()
    expect((await get(DETAILS)).headers.location).toBe(ROLE)
    expect((await post(DETAILS, tom)).headers.location).toBe(ROLE)
    expect((await get(ROLE)).result).toContain(
      'Add a person to Hillside Farm Ltd'
    )
    for (const role of [undefined, 'cph-holder']) {
      const page = await post(ROLE, role && { role })
      expect(page.statusCode).toBe(statusCodes.badRequest)
      expect(page.result).toContain('Select the role')
    }
    expect((await post(ROLE, { role: 'delegate' })).headers.location).toBe(
      DETAILS
    )
  })

  test('Should invite a delegate on the chosen holdings', async () => {
    const { get, post } = await startAdding()

    expect((await get(DETAILS)).result).toContain('Who do you want to add?')
    expect((await post(DETAILS, tom)).headers.location).toBe(HOLDINGS)

    expect((await get(HOLDINGS)).result).toContain('All 2 holdings you manage')
    expect((await post(HOLDINGS, { scope: 'some' })).headers.location).toBe(
      CHOOSE
    )

    const choose = await get(CHOOSE)
    expect(choose.result).toContain('Hillside Farm (12/345/0001)')
    expect(choose.result).toContain('Brook Field (12/345/0002)')
    expect(choose.result).not.toContain('44/112/0007')
    expect(
      (await post(CHOOSE, { holdings: '12/345/0002' })).headers.location
    ).toBe(CHECK)

    const check = await get(CHECK)
    expect(check.result).toContain('tom.brown@example.com')
    expect(check.result).toContain('Brook Field (12/345/0002)')
    expect(check.result).not.toContain('Hillside Farm (12/345/0001)')
    expect(krds.delegationRequests).toHaveLength(0)

    expect((await post(CHECK)).headers.location).toBe(SENT)
    expect(krds.delegationRequests).toEqual([
      {
        delegatorAccountId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        businessId: 'C1000001',
        delegateName: 'Tom Brown',
        delegateEmail: 'tom.brown@example.com',
        cphNumbers: ['12/345/0002'],
        role: 'delegate'
      }
    ])

    const sent = await get(SENT)
    expect(sent.result).toContain('Invitation created')
    expect(sent.result).toContain('expires on 14 December 2026')

    // Sending again has nothing left to send.
    expect((await post(CHECK)).headers.location).toBe(DETAILS)
    expect(krds.delegationRequests).toHaveLength(1)
  })

  test('Should invite a delegate on all holdings', async () => {
    const { post } = await startAdding()
    await post(DETAILS, tom)
    expect((await post(HOLDINGS, { scope: 'all' })).headers.location).toBe(
      CHECK
    )
    await post(CHECK)
    expect(krds.delegationRequests[0].cphNumbers).toEqual([
      '12/345/0001',
      '12/345/0002'
    ])
  })

  test('Should not ask which holdings when there is only one', async () => {
    const { get, post } = await startAdding('single@example.com')
    await post(DETAILS, tom)
    expect((await get(HOLDINGS)).result).toContain('You manage one holding')
    expect((await get(CHOOSE)).headers.location).toBe(HOLDINGS)
    expect((await post(HOLDINGS)).headers.location).toBe(CHECK)
  })

  test.each([
    [{}, 'Enter their full name', 'Enter their email address'],
    [
      { name: 'x'.repeat(257), email: 'nope' },
      'Full name must be 256 characters or fewer',
      'Enter an email address in the correct format'
    ]
  ])('Should ask again for wrong details', async (payload, ...messages) => {
    const { post } = await startAdding()
    const page = await post(DETAILS, payload)
    expect(page.statusCode).toBe(statusCodes.badRequest)
    for (const message of messages) {
      expect(page.result).toContain(message)
    }
  })

  test('Should ask again when no holdings are chosen', async () => {
    const { post } = await startAdding()
    await post(DETAILS, tom)
    expect((await post(HOLDINGS)).result).toContain(
      'Select which holdings they can work on'
    )
    expect((await post(CHOOSE)).result).toContain('Select at least one holding')
  })

  test('Should not give access to a holding the user does not hold', async () => {
    const { post } = await startAdding()
    await post(DETAILS, tom)
    const page = await post(CHOOSE, {
      holdings: ['44/112/0007', '55/666/0001']
    })
    expect(page.statusCode).toBe(statusCodes.badRequest)

    await post(CHOOSE, { holdings: ['44/112/0007', '12/345/0001'] })
    await post(CHECK)
    expect(krds.delegationRequests[0].cphNumbers).toEqual(['12/345/0001'])
  })

  test('Should not let the user appoint themselves', async () => {
    const { get, post } = await startAdding()
    const response = await post(DETAILS, {
      name: 'Me',
      email: 'AGENT@example.com'
    })
    expect(response.headers.location).toBe(
      '/people/add/cannot-appoint?reason=self'
    )
    expect((await get(response.headers.location)).result).toContain(
      'You cannot add yourself'
    )
    expect((await get(CHECK)).headers.location).toBe(DETAILS)
  })

  test('Should say when KRDS refuses an invitation to the user themselves', async () => {
    const { post } = await startAdding()
    await post(DETAILS, tom)
    await post(HOLDINGS, { scope: 'all' })
    krds.replyToNextDelegationWith(400)
    expect((await post(CHECK)).headers.location).toBe(
      '/people/add/cannot-appoint?reason=self'
    )
  })

  test('Should say when the person already has access or an invitation', async () => {
    const { get, post } = await startAdding()
    await post(DETAILS, tom)
    await post(HOLDINGS, { scope: 'all' })
    krds.replyToNextDelegationWith(409)
    const { location } = (await post(CHECK)).headers
    expect(location).toBe('/people/add/cannot-appoint?reason=existing')
    expect((await get(location)).result).toContain(
      'This person already has access to Hillside Farm Ltd'
    )
  })

  test.each([403, 500])(
    'Should keep the answers when KRDS answers %i',
    async (status) => {
      const { get, post } = await startAdding()
      await post(DETAILS, tom)
      await post(HOLDINGS, { scope: 'all' })
      krds.replyToNextDelegationWith(status)
      const page = await post(CHECK)
      expect(page.statusCode).toBe(statusCodes.internalServerError)
      expect(page.result).toContain('Your invitation could not be sent')
      expect((await get(CHECK)).result).toContain('Tom Brown')
      expect((await get(SENT)).headers.location).toBe(PEOPLE)
    }
  )

  test('Should start again for a new person', async () => {
    const { get, post } = await startAdding()
    await post(DETAILS, tom)
    expect((await get(`${ROLE}?new=1`)).headers.location).toBe(ROLE)
    await post(ROLE, { role: 'delegate' })
    expect((await get(DETAILS)).result).not.toContain('Tom Brown')
  })

  test('Should start again when the user changes business', async () => {
    const { get, post } = await signInAs('partner@example.com')
    expect((await get(DETAILS)).headers.location).toBe('/business')
    await post('/choose-business', { business: 'C1000001' })
    await post(ROLE, { role: 'delegate' })
    await post(DETAILS, tom)
    await post('/choose-business', { business: 'C2000002' })
    expect((await get(DETAILS)).headers.location).toBe(ROLE)
    expect((await get(CHECK)).headers.location).toBe(DETAILS)
  })

  test('Should escape what the user enters', async () => {
    const { get, post } = await startAdding()
    await post(DETAILS, { ...tom, name: '<img src=x>' })
    await post(HOLDINGS, { scope: 'all' })
    const check = await get(CHECK)
    await post(CHECK)
    const sent = await get(SENT)
    for (const page of [check, sent]) {
      expect(page.result).toContain('&lt;img src=x&gt;')
      expect(page.result).not.toContain('<img src=x>')
    }
  })

  // AC3: being invited gives nothing until enrolment is complete.
  test('Should give an invited person no access', async () => {
    const holder = await startAdding()
    await holder.post(DETAILS, tom)
    await holder.post(HOLDINGS, { scope: 'all' })
    await holder.post(CHECK)

    const { get } = await signInAs('tom.brown@example.com')
    expect((await get('/business')).headers.location).toBe('/no-access')
    expect((await get(PEOPLE)).headers.location).toBe('/business')
    expect((await get(DETAILS)).headers.location).toBe('/business')
    expect(audit).not.toHaveBeenCalled()
  })

  // US-KA-01: appoint another keeper administrator.
  describe('Keeper administrators', () => {
    test('Should offer the keeper administrator role', async () => {
      const { get } = await signInAs()
      const page = (await get(ROLE)).result
      expect(page).toContain('value="keeper-administrator"')
      expect(page).toContain('Can manage who has access to the holdings')
    })

    test('Should invite a keeper administrator', async () => {
      const { get, post } = await signInAs()
      expect(
        (await post(ROLE, { role: 'keeper-administrator' })).headers.location
      ).toBe(DETAILS)
      expect((await get(DETAILS)).result).toContain(
        'Add a keeper administrator'
      )
      await post(DETAILS, tom)
      expect((await get(HOLDINGS)).result).toContain(
        'Which holdings can Tom Brown manage?'
      )
      await post(HOLDINGS, { scope: 'all' })

      const check = (await get(CHECK)).result
      expect(check).toMatch(/Role\s*<\/dt>\s*<dd[^>]*>\s*Keeper administrator/)

      expect((await post(CHECK)).headers.location).toBe(SENT)
      expect(krds.delegationRequests[0]).toMatchObject({
        role: 'keeper-administrator',
        cphNumbers: ['12/345/0001', '12/345/0002']
      })
      expect((await get(SENT)).result).toContain(
        'work as a keeper administrator for Hillside Farm Ltd'
      )
    })

    // AC2 and AC4: KRDS decides, and records any refusal.
    test('Should ask KRDS whether the person can be appointed', async () => {
      const { post } = await signInAs()
      await post(ROLE, { role: 'keeper-administrator' })
      expect((await post(DETAILS, tom)).headers.location).toBe(HOLDINGS)
      expect(krds.eligibilityRequests).toEqual([
        {
          appointerAccountId: expect.stringMatching(/^[0-9a-f-]{36}$/),
          businessId: 'C1000001',
          name: 'Tom Brown',
          email: 'tom.brown@example.com',
          role: 'keeper-administrator'
        }
      ])
    })

    test('Should carry on if KRDS cannot check, except for the user themselves', async () => {
      krds.failEligibilityWith(503)
      const { post } = await startAdding()
      expect((await post(DETAILS, tom)).headers.location).toBe(HOLDINGS)
      expect(
        (await post(DETAILS, { name: 'Me', email: 'agent@example.com' }))
          .headers.location
      ).toBe('/people/add/cannot-appoint?reason=self')
    })

    test('Should say a refusal has been recorded', async () => {
      krds.listDelegations([invited])
      const { get, post } = await startAdding()
      const { location } = (await post(DETAILS, tom)).headers
      expect((await get(location)).result).toContain(
        'We have kept a record of this'
      )
    })

    /** Signs in someone appointed keeper administrator on Brook Field. */
    async function signInAsKeeperAdministrator() {
      const sub = crypto.randomUUID()
      krds.listDelegations([
        {
          ...invited,
          id: 'ka-1',
          delegateName: 'Sam Jones',
          delegateEmail: 'sam.jones@example.com',
          role: 'keeper-administrator',
          status: 'active',
          delegateSubject: sub
        }
      ])
      return signInAs('sam.jones@example.com', sub)
    }

    test('Should let an active keeper administrator manage access', async () => {
      const { get, post } = await signInAsKeeperAdministrator()

      const business = await get('/business')
      expect(business.statusCode).toBe(statusCodes.ok)
      expect(business.result).toContain('Hillside Farm Ltd')
      expect(business.result).toContain('Keeper administrator')
      expect(business.result).toContain('Brook Field')
      expect(business.result).not.toContain('12/345/0001')

      expect((await get(PEOPLE)).statusCode).toBe(statusCodes.ok)

      await post(ROLE, { role: 'keeper-administrator' })
      await post(DETAILS, { name: 'Lucy Hart', email: 'lucy@example.com' })
      expect((await get(HOLDINGS)).result).toContain('You manage one holding')
      await post(HOLDINGS)
      expect((await post(CHECK)).headers.location).toBe(SENT)
      expect(krds.delegationRequests[0]).toMatchObject({
        businessId: 'C1000001',
        cphNumbers: ['12/345/0002'],
        role: 'keeper-administrator'
      })
      expect(audit).not.toHaveBeenCalled()
    })

    test('Should not treat a keeper administrator as a delegate', async () => {
      const { get } = await signInAsKeeperAdministrator()
      const page = (await get('/business')).result
      expect(page).toContain('href="/people"')
      const access = (await get('/your-access')).result
      expect(access).toContain('<strong>Keeper administrator</strong> on')
      expect(access).not.toContain('<strong>Delegate</strong> on')
    })
  })

  // US-DEL-02: delegates cannot create, change or remove anyone's role.
  describe('Delegates', () => {
    /** Signs in someone with an active delegation on Hillside Farm Ltd. */
    async function signInAsDelegate(email = 'tom.brown@example.com') {
      const sub = crypto.randomUUID()
      krds.listDelegations([
        { ...invited, status: 'active', delegateSubject: sub }
      ])
      return signInAs(email, sub)
    }

    function expectRejected(response, method, path) {
      expect(response.statusCode).toBe(statusCodes.forbidden)
      expect(response.result).toContain('You do not have permission to do this')
      expect(response.result).toContain('href="/your-access"')
      expect(audit).toHaveBeenCalledExactlyOnceWith(
        {
          event: 'role-management',
          outcome: 'rejected',
          reason: 'delegate-cannot-manage-roles',
          accountId: expect.any(String),
          role: 'delegate',
          method,
          path
        },
        'Delegate tried to manage who has access'
      )
    }

    test.each([
      PEOPLE,
      ROLE,
      DETAILS,
      HOLDINGS,
      CHOOSE,
      CHECK,
      SENT,
      '/people/add/cannot-appoint',
      '/people/tom',
      '/people/tom/change-roles',
      '/people/tom/role',
      '/people/tom/role/confirm'
    ])('Should be refused GET %s, and audited', async (url) => {
      const { get } = await signInAsDelegate()
      expectRejected(await get(`${url}?q=private`), 'GET', url)
    })

    test.each([
      ROLE,
      DETAILS,
      HOLDINGS,
      CHOOSE,
      CHECK,
      '/people/tom/change-roles',
      '/people/tom/role',
      '/people/tom/role/confirm'
    ])('Should be refused POST %s, and audited', async (url) => {
      const { post } = await signInAsDelegate()
      const response = await post(url, {
        role: 'delegate',
        name: 'Lucy Hart',
        email: 'lucy@example.com'
      })
      expectRejected(response, 'POST', url)
      expect(krds.roleRequests).toHaveLength(0)
      expect(krds.delegationRequests).toHaveLength(0)
    })

    test('Should still manage access to a business they hold', async () => {
      const { get } = await signInAsDelegate('agent@example.com')
      expect((await get(PEOPLE)).statusCode).toBe(statusCodes.ok)
      expect(audit).not.toHaveBeenCalled()
    })
  })

  test.each([PEOPLE, ROLE, HOLDINGS, CHECK, DETAILS])(
    'Should send a signed-out visitor to %s to sign in',
    async (url) => {
      const response = await server.inject({ method: 'GET', url })
      expect(response.headers.location).toContain('/auth/login')
    }
  )

  test.each([
    [HOLDINGS, DETAILS],
    [CHOOSE, HOLDINGS],
    [CHECK, DETAILS],
    [SENT, PEOPLE]
  ])('Should not skip ahead to %s', async (url, location) => {
    const { get, post } = await startAdding()
    expect((await get(url)).headers.location).toBe(location)
    if (url !== SENT) {
      expect((await post(url)).headers.location).toBe(DETAILS)
    }
  })
})
