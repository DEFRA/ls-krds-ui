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

const HILLSIDE = '12/345/0001'
const BROOK = '12/345/0002'
const TOM = '/people/tom'
const HILLSIDE_QUERY = 'cph=12%2F345%2F0001'
const BROOK_QUERY = 'cph=12%2F345%2F0002'
const FROM_BROOK = 'holding=12%2F345%2F0002'

const PROMOTE = 'role=keeper-administrator'
const DEMOTE = 'role=delegate'

// US-KA-07: promote a delegate to keeper administrator, and LKPR-438: change
// them back.
describe('#person', () => {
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

  afterAll(async () => {
    await server.stop({ timeout: 0 })
    await provider.stop()
    await krds.stop()
    config.set('krds.baseUrl', null)
    resetDefraIdClient()
    resetKrdsClient()
  })

  const tom = {
    id: 'tom',
    businessId: 'C1000001',
    delegateName: 'Tom Brown',
    delegateEmail: 'tom.brown@example.com',
    role: 'delegate',
    status: 'active',
    cphNumbers: [HILLSIDE, BROOK]
  }

  beforeEach(() => {
    krds.roleRequests.length = 0
    krds.replyToNextRoleChangeWith(null)
    krds.listDelegations([{ ...tom }])
  })

  async function signInAs(
    email = 'agent@example.com',
    sub = crypto.randomUUID()
  ) {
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
    return { get, post }
  }

  test('Should promote a delegate on one holding, from the list of people', async () => {
    const { get, post } = await signInAs()
    expect((await get('/people')).result).toContain(`href="${TOM}"`)

    const person = (await get(TOM)).result
    expect(person).toContain('tom.brown@example.com')
    expect(person).toContain('Hillside Farm')
    expect(person).not.toContain('Keeper administrator')
    expect(person).toContain(`href="${TOM}/role?${BROOK_QUERY}"`)

    const role = (await get(`${TOM}/role?${BROOK_QUERY}`)).result
    expect(role).toContain('What role should Tom Brown have on this holding?')
    expect(role).toContain('Brook Field (12/345/0002)')
    expect(
      (
        await post(`${TOM}/role?${BROOK_QUERY}`, {
          role: 'keeper-administrator'
        })
      ).headers.location
    ).toBe(`${TOM}/role/confirm?${BROOK_QUERY}&${PROMOTE}`)

    const confirm = `${TOM}/role/confirm?${BROOK_QUERY}&${PROMOTE}`
    expect((await get(confirm)).result).toContain(
      'Make Tom Brown a keeper administrator on Brook Field?'
    )
    expect(krds.roleRequests).toHaveLength(0)

    expect((await post(confirm)).headers.location).toBe(TOM)
    expect(krds.roleRequests).toEqual([
      {
        id: 'tom',
        actorAccountId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        cphNumbers: [BROOK],
        role: 'keeper-administrator'
      }
    ])

    const updated = (await get(TOM)).result
    expect(updated).toContain(
      'Tom Brown is now a keeper administrator on Brook Field (12/345/0002)'
    )
    expect(updated).toContain(
      'Keeper administrator on 1 holding, delegate on 1 holding'
    )
    // The other holding is unaffected, and can still be changed.
    expect(updated).toContain(`href="${TOM}/role?${HILLSIDE_QUERY}"`)
    expect(updated).toContain(`href="${TOM}/role?${BROOK_QUERY}"`)
    expect((await get(TOM)).result).not.toContain('is now a keeper')

    // Sending the form twice doesn't promote twice.
    expect((await post(confirm)).headers.location).toBe(TOM)
    expect(krds.roleRequests).toHaveLength(1)
  })

  test('Should go back to the people on a holding, when starting there', async () => {
    const { get, post } = await signInAs()
    const list = `/people?${FROM_BROOK}`
    expect((await get(list)).result).toContain(`href="${TOM}?${FROM_BROOK}"`)

    const person = (await get(`${TOM}?${FROM_BROOK}`)).result
    expect(person).toContain(`href="${list}"`)
    expect(person).toContain(
      `href="${TOM}/role?${BROOK_QUERY}&amp;${FROM_BROOK}"`
    )

    const { location } = (
      await post(`${TOM}/role?${BROOK_QUERY}&${FROM_BROOK}`, {
        role: 'keeper-administrator'
      })
    ).headers
    expect((await post(location)).headers.location).toBe(list)

    const updated = (await get(list)).result
    expect(updated).toContain('Tom Brown is now a keeper administrator on')
    expect(updated).toMatch(
      /tom\.brown@example\.com<\/span>\s*<\/td>\s*<td[^>]*>Keeper administrator</
    )
    expect((await get(`/people?holding=${HILLSIDE}`)).result).toMatch(
      /tom\.brown@example\.com<\/span>\s*<\/td>\s*<td[^>]*>Delegate</
    )
  })

  test('Should promote on several holdings at once', async () => {
    const { get, post } = await signInAs()
    expect((await get(TOM)).result).toContain(`href="${TOM}/change-roles"`)
    expect((await get(`${TOM}/change-roles`)).result).toContain(
      'Which holdings do you want to change Tom Brown’s role on?'
    )

    const none = await post(`${TOM}/change-roles`)
    expect(none.statusCode).toBe(statusCodes.badRequest)
    expect(none.result).toContain('Select the holdings you want to change')

    // One they don't have is ignored.
    const chosen = await post(`${TOM}/change-roles`, {
      holdings: [HILLSIDE, BROOK, '55/666/0001']
    })
    const role = `${TOM}/role?${HILLSIDE_QUERY}&${BROOK_QUERY}`
    expect(chosen.headers.location).toBe(role)
    expect((await get(role)).result).toContain('on these 2 holdings?')

    const { location } = (await post(role, { role: 'keeper-administrator' }))
      .headers
    expect((await get(location)).result).toContain('on 2 holdings?')
    await post(location)
    expect(krds.roleRequests[0].cphNumbers).toEqual([HILLSIDE, BROOK])
    expect((await get(TOM)).result).toContain(
      'Tom Brown is now a keeper administrator on 2 holdings'
    )
    expect((await get(`${TOM}/change-roles`)).headers.location).toBe(TOM)
  })

  test.each([
    [undefined, 'Select a role'],
    ['cph-holder', 'Select a role'],
    ['delegate', 'Tom Brown is already a delegate on this holding']
  ])('Should ask again when the role is %s', async (role, error) => {
    const { post } = await signInAs()
    const response = await post(`${TOM}/role?${BROOK_QUERY}`, { role })
    expect(response.statusCode).toBe(statusCodes.badRequest)
    expect(response.result).toContain('Error: ')
    expect(response.result).toContain(error)
  })

  test.each([
    '',
    'cph=55%2F666%2F0001',
    `${BROOK_QUERY}&cph=55%2F666%2F0001`,
    'cph=nonsense'
  ])('Should not change a role on "%s"', async (query) => {
    const { get, post } = await signInAs()
    for (const page of ['role', 'role/confirm']) {
      const url = `${TOM}/${page}?${query}&${PROMOTE}`
      expect((await get(url)).headers.location).toBe(TOM)
      expect(
        (await post(url, { role: 'keeper-administrator' })).headers.location
      ).toBe(TOM)
    }
    expect(krds.roleRequests).toHaveLength(0)
  })

  test.each([
    [403, 409, 'their access or yours has changed'],
    [404, 409, 'their access or yours has changed'],
    [409, 409, 'their access or yours has changed'],
    [503, 500, 'could not be changed. Try again later']
  ])(
    'Should say the role was not changed when KRDS answers %i',
    async (status, expected, message) => {
      const { get, post } = await signInAs()
      krds.replyToNextRoleChangeWith(status)
      const response = await post(
        `${TOM}/role/confirm?${BROOK_QUERY}&${PROMOTE}`
      )
      expect(response.statusCode).toBe(expected)
      expect(response.result).toContain(message)
      expect((await get(TOM)).result).not.toContain('is now a keeper')
    }
  )

  describe('Changing a keeper administrator to a delegate', () => {
    test('Should change one holding, and leave the others', async () => {
      krds.listDelegations([{ ...tom, role: 'keeper-administrator' }])
      const { get, post } = await signInAs()
      const person = (await get(TOM)).result
      expect(person).toContain(`href="${TOM}/role?${BROOK_QUERY}"`)
      // Each holding is a separate change.
      expect(person).not.toContain('change-roles')

      const url = `${TOM}/role?${BROOK_QUERY}`
      expect((await get(url)).result).toContain(
        'They are currently a keeper administrator on this holding'
      )
      const same = await post(url, { role: 'keeper-administrator' })
      expect(same.statusCode).toBe(statusCodes.badRequest)
      expect(same.result).toContain(
        'Tom Brown is already a keeper administrator on this holding'
      )

      const confirm = `${TOM}/role/confirm?${BROOK_QUERY}&${DEMOTE}`
      expect((await post(url, { role: 'delegate' })).headers.location).toBe(
        confirm
      )
      const page = (await get(confirm)).result
      expect(page).toContain('Make Tom Brown a delegate on Brook Field?')
      expect(page).toContain('will no longer be able to manage who has access')

      expect((await post(confirm)).headers.location).toBe(TOM)
      expect(krds.roleRequests).toEqual([
        expect.objectContaining({
          id: 'tom',
          cphNumbers: [BROOK],
          role: 'delegate'
        })
      ])
      const updated = (await get(TOM)).result
      expect(updated).toContain(
        'Tom Brown is now a delegate on Brook Field (12/345/0002)'
      )
      expect(updated).toContain(
        'Keeper administrator on 1 holding, delegate on 1 holding'
      )

      // Sending the form twice doesn't change anything else.
      expect((await post(confirm)).headers.location).toBe(TOM)
      expect(krds.roleRequests).toHaveLength(1)
    })

    test('Should go back to the people on a holding, when starting there', async () => {
      krds.listDelegations([{ ...tom, role: 'keeper-administrator' }])
      const { post } = await signInAs()
      const { location } = (
        await post(`${TOM}/role?${BROOK_QUERY}&${FROM_BROOK}`, {
          role: 'delegate'
        })
      ).headers
      expect((await post(location)).headers.location).toBe(
        `/people?${FROM_BROOK}`
      )
    })

    test.each([
      `${HILLSIDE_QUERY}&${BROOK_QUERY}&${DEMOTE}`,
      BROOK_QUERY,
      `${BROOK_QUERY}&role=cph-holder`,
      `${BROOK_QUERY}&${DEMOTE}&${PROMOTE}`
    ])('Should not change a role on "%s"', async (query) => {
      krds.listDelegations([{ ...tom, role: 'keeper-administrator' }])
      const { get, post } = await signInAs()
      const url = `${TOM}/role/confirm?${query}`
      expect((await get(url)).headers.location).toBe(TOM)
      expect((await post(url)).headers.location).toBe(TOM)
      expect(krds.roleRequests).toHaveLength(0)
    })
  })

  describe('Someone changed to a delegate while they are signed in', () => {
    async function signInAsTom() {
      const sub = crypto.randomUUID()
      const give = (changes) =>
        krds.listDelegations([
          {
            ...tom,
            role: 'keeper-administrator',
            delegateSubject: sub,
            ...changes
          }
        ])
      give({})
      return { ...(await signInAs('tom.brown@example.com', sub)), give }
    }

    test('Should lose managing access straight away', async () => {
      const { get, post, give } = await signInAsTom()
      expect((await get('/people')).statusCode).toBe(statusCodes.ok)

      give({ role: 'delegate' })
      expect((await get('/people')).statusCode).toBe(statusCodes.forbidden)
      expect((await post('/people/add/role')).statusCode).toBe(
        statusCodes.forbidden
      )
      expect((await get('/business')).headers.location).toBe('/your-access')
      const access = (await get('/your-access')).result
      expect(access).toContain('Brook Field')
      expect(access).toContain('<strong>Delegate</strong> on 2 holdings')
      expect(access).not.toContain('<strong>Keeper administrator</strong>')
    })

    test('Should still manage the holdings they administer', async () => {
      const { get, give } = await signInAsTom()
      give({ role: 'delegate', keeperAdministratorCphNumbers: [HILLSIDE] })
      const business = (await get('/business')).result
      expect(business).toContain('Hillside Farm')
      expect(business).not.toContain('Brook Field')
    })

    test('Should not be offered the business to manage', async () => {
      const { get, give } = await signInAsTom()
      give({ role: 'delegate' })
      expect((await get('/choose-business')).headers.location).toBe(
        '/choose-holding'
      )
    })

    test('Should keep the session as it was if KRDS cannot say', async () => {
      const { get } = await signInAsTom()
      krds.failMyDelegationsWith(503)
      try {
        expect((await get('/business')).statusCode).toBe(statusCodes.ok)
      } finally {
        krds.failMyDelegationsWith(null)
      }
    })
  })

  test.each(['invited', 'expired', 'declined'])(
    'Should have no page for someone whose invitation is %s',
    async (status) => {
      krds.listDelegations([{ ...tom, status }])
      const { get } = await signInAs()
      expect((await get('/people')).result).not.toContain(`href="${TOM}"`)
      expect((await get(TOM)).headers.location).toBe('/people')
    }
  )

  test('Should go back to the list for someone who is not there', async () => {
    krds.listDelegations([{ ...tom, businessId: 'C2000002' }])
    const { get } = await signInAs()
    expect((await get(TOM)).headers.location).toBe('/people')
    expect((await get('/people/null')).headers.location).toBe('/people')
  })

  test('Should say when KRDS cannot give the person', async () => {
    const { get } = await signInAs()
    krds.listDelegations(null)
    expect((await get(TOM)).statusCode).toBe(503)
  })

  test('Should escape names', async () => {
    krds.listDelegations([{ ...tom, delegateName: '<script>x</script>' }])
    const { get } = await signInAs()
    for (const url of [
      TOM,
      `${TOM}/change-roles`,
      `${TOM}/role?${BROOK_QUERY}`,
      `${TOM}/role/confirm?${BROOK_QUERY}&${PROMOTE}`
    ]) {
      expect((await get(url)).result).not.toContain('<script>x')
    }
  })

  describe('A keeper administrator', () => {
    /** Signs in Sam, a delegate promoted on Brook Field only. */
    async function signInAsSam() {
      const sub = crypto.randomUUID()
      krds.listDelegations([
        { ...tom },
        {
          ...tom,
          id: 'sam',
          delegateName: 'Sam Jones',
          delegateEmail: 'sam.jones@example.com',
          keeperAdministratorCphNumbers: [BROOK],
          delegateSubject: sub
        }
      ])
      return signInAs('sam.jones@example.com', sub)
    }

    test('Should only promote on the holdings they administer', async () => {
      const { get, post } = await signInAsSam()
      const person = (await get(TOM)).result
      expect(person).toContain(`href="${TOM}/role?${BROOK_QUERY}"`)
      expect(person).not.toContain(`href="${TOM}/role?${HILLSIDE_QUERY}"`)
      expect(person).toContain('You can only change roles on holdings where')

      expect(
        (await post(`${TOM}/role/confirm?${HILLSIDE_QUERY}&${PROMOTE}`)).headers
          .location
      ).toBe(TOM)
      expect(krds.roleRequests).toHaveLength(0)

      await post(`${TOM}/role/confirm?${BROOK_QUERY}&${PROMOTE}`)
      expect(krds.roleRequests).toHaveLength(1)
    })

    test('Should not change their own role', async () => {
      const { get, post } = await signInAsSam()
      const own = (await get('/people/sam')).result
      expect(own).toContain('Sam Jones (you)')
      expect(own).toContain('You cannot change your own role')
      expect(own).not.toContain('/people/sam/role')
      expect(
        (await post(`/people/sam/role/confirm?${HILLSIDE_QUERY}&${PROMOTE}`))
          .headers.location
      ).toBe('/people/sam')
      expect(krds.roleRequests).toHaveLength(0)
    })

    test('Should still be a delegate on their other holdings', async () => {
      const { get } = await signInAsSam()
      const business = (await get('/business')).result
      expect(business).toContain('Brook Field')
      expect(business).not.toContain('Hillside Lane')
      expect(business).toContain('change-business')

      const access = (await get('/your-access')).result
      expect(access).toContain(
        'Hillside Farm <span class="govuk-body-s app-table-secondary">12/345/0001</span>'
      )
      expect(access).toContain('<strong>Delegate</strong> on 1 holding')
    })
  })

  describe('Someone promoted while they are signed in', () => {
    async function signInAsTom() {
      const sub = crypto.randomUUID()
      const give = (changes) =>
        krds.listDelegations([{ ...tom, delegateSubject: sub, ...changes }])
      give({})
      return { ...(await signInAs('tom.brown@example.com', sub)), give }
    }

    test('Should be able to manage access without signing in again', async () => {
      const { get, give } = await signInAsTom()
      expect((await get('/people')).statusCode).toBe(statusCodes.forbidden)

      give({ keeperAdministratorCphNumbers: [BROOK] })
      const access = (await get('/your-access')).result
      expect(access).toContain(
        '<strong>Keeper administrator</strong> on 1 holding'
      )
      expect(access).toContain('<strong>Delegate</strong> on 1 holding')
      expect((await get('/business')).result).toContain('Brook Field')
      expect((await get('/people')).statusCode).toBe(statusCodes.ok)
    })

    test('Should go to manage the holding they were working on', async () => {
      const { get, post, give } = await signInAsTom()
      await get('/choose-business')
      await post('/choose-holding', { holding: BROOK })

      give({ keeperAdministratorCphNumbers: [BROOK] })
      expect((await get('/holding')).headers.location).toBe('/business')
    })

    test('Should keep working on a holding that is not affected', async () => {
      const { get, post, give } = await signInAsTom()
      await get('/choose-business')
      await post('/choose-holding', { holding: HILLSIDE })

      give({ keeperAdministratorCphNumbers: [BROOK] })
      const holding = await get('/holding')
      expect(holding.statusCode).toBe(statusCodes.ok)
      expect(holding.result).toContain('Hillside Farm')
    })

    test('Should show the new role on Your access', async () => {
      const { get, give } = await signInAsTom()
      give({ role: 'keeper-administrator' })
      const access = (await get('/your-access')).result
      expect(access).toContain(
        '<strong>Keeper administrator</strong> on 2 holdings'
      )
      expect(access).not.toContain('<strong>Delegate</strong>')
    })

    test.each(['/choose-business', '/holding'])(
      'Should go from %s to the business overview when promoted on everything',
      async (url) => {
        const { get, post, give } = await signInAsTom()
        await get('/choose-business')
        await post('/choose-holding', { holding: BROOK })

        give({ role: 'keeper-administrator' })
        expect((await get(url)).headers.location).toBe('/business')
        expect((await get('/business')).result).toContain('Hillside Farm')
      }
    )
  })
})
