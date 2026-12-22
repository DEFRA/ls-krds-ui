import {
  KrdsError,
  createKrdsClient,
  toHoldingDetail,
  toKrdsAccount,
  toPerson
} from './krds-client.js'
import {
  FAKE_KRDS_CLIENT_ID,
  FAKE_KRDS_CLIENT_SECRET,
  startFakeKrds
} from '#/test-helpers/fake-krds.js'

const claims = {
  sub: '6f1d2b8a-0c3e-4a51-9b0e-1a2b3c4d5e03',
  email: 'agent@example.com',
  givenName: 'Ada',
  familyName: 'Agent'
}

describe('#toKrdsAccount', () => {
  test('Should keep only holder associations', () => {
    const account = toKrdsAccount({
      id: 'acc-1',
      associationsRefreshedDate: '2026-12-03T09:00:00Z',
      cphAssociations: [
        { cphNumber: '12/345/0001', role: 'holder', holdingName: 'Hillside' },
        { cphNumber: '12/345/0002', role: 'Holder' },
        { cphNumber: '44/112/0007', role: 'owner' },
        { cphNumber: '', role: 'holder' },
        { role: 'holder' },
        null
      ]
    })

    expect(account).toEqual({
      id: 'acc-1',
      associationsRefreshedAt: '2026-12-03T09:00:00Z',
      cphHolderHoldings: [
        {
          cphNumber: '12/345/0001',
          holdingName: 'Hillside',
          holdingId: null,
          partyId: null
        },
        {
          cphNumber: '12/345/0002',
          holdingName: null,
          holdingId: null,
          partyId: null
        }
      ],
      created: false
    })
  })

  test('Should cope with a body that has no associations', () => {
    expect(toKrdsAccount({})).toEqual({
      id: '',
      cphHolderHoldings: [],
      associationsRefreshedAt: null,
      created: false
    })
  })
})

describe('#toHoldingDetail', () => {
  test('Should join the address and keep the parties', () => {
    expect(
      toHoldingDetail({
        identifier: '12/345/0001',
        name: 'Hillside Farm',
        location: {
          address: {
            addressLine1: '1 Old Farm',
            addressLine2: 'Digger Lane',
            locality: null,
            postTown: 'Leeds',
            postcode: 'LS1 1AA',
            country: 'England'
          }
        },
        associations: [
          { customerNumber: 'C1', name: 'Joe Bloggs' },
          { name: 'No customer number' }
        ]
      })
    ).toEqual({
      cphNumber: '12/345/0001',
      name: 'Hillside Farm',
      address: '1 Old Farm, Digger Lane, Leeds, LS1 1AA',
      parties: [{ customerNumber: 'C1', name: 'Joe Bloggs' }]
    })
  })

  test('Should cope with a holding that has no address or parties', () => {
    expect(toHoldingDetail({})).toEqual({
      cphNumber: '',
      name: null,
      address: null,
      parties: []
    })
  })
})

describe('#toPerson', () => {
  test('Should map a person with access', () => {
    expect(
      toPerson({
        name: 'Tom Brown',
        email: 'tom@example.com',
        role: 'delegate',
        status: 'invited',
        cphNumbers: ['12/345/0001', null],
        keeperAdministratorCphNumbers: ['12/345/0001', null],
        lastSignInDate: null,
        delegationId: 'delegation-1',
        invitedBy: 'Ada Agent',
        invitationSentDate: '2026-12-07T10:30:00Z',
        invitationExpiresDate: '2026-12-14T10:30:00Z'
      })
    ).toEqual({
      id: 'delegation-1',
      name: 'Tom Brown',
      email: 'tom@example.com',
      role: 'delegate',
      status: 'invited',
      cphNumbers: ['12/345/0001'],
      keeperAdministratorCphNumbers: ['12/345/0001'],
      lastSignIn: null,
      invitedBy: 'Ada Agent',
      sent: '2026-12-07T10:30:00Z',
      expires: '2026-12-14T10:30:00Z'
    })
  })

  test('Should cope with a body that is missing things', () => {
    expect(toPerson(null)).toEqual({
      id: null,
      name: '',
      email: '',
      role: '',
      status: '',
      cphNumbers: [],
      keeperAdministratorCphNumbers: [],
      lastSignIn: null,
      invitedBy: null,
      sent: null,
      expires: null
    })
  })
})

describe('#createKrdsClient', () => {
  let krds

  beforeAll(async () => {
    krds = await startFakeKrds()
  })

  afterAll(async () => {
    await krds.stop()
  })

  function client(overrides = {}) {
    return createKrdsClient({
      baseUrl: `${krds.baseUrl}/`,
      clientId: FAKE_KRDS_CLIENT_ID,
      clientSecret: FAKE_KRDS_CLIENT_SECRET,
      getHeaders: () => ({ 'x-cdp-request-id': 'trace-123' }),
      ...overrides
    })
  }

  test('Should send the claims as snake_case with Basic auth and tracing', async () => {
    await client().ensureUserAccount(claims)

    const { headers, body } = krds.requests.at(-1)
    expect(body).toEqual({
      sub: claims.sub,
      email: 'agent@example.com',
      given_name: 'Ada',
      family_name: 'Agent'
    })
    expect(headers.authorization).toBe(
      `Basic ${Buffer.from('ls-krds-ui:test-krds-secret').toString('base64')}`
    )
    expect(headers['x-cdp-request-id']).toBe('trace-123')
  })

  test('Should return the holdings the user is the CPH holder for', async () => {
    const account = await client().ensureUserAccount(claims)

    expect(account.id).toBeTruthy()
    expect(account.cphHolderHoldings.map((h) => h.cphNumber)).toEqual([
      '12/345/0001',
      '12/345/0002'
    ])
  })

  test('Should say whether KRDS created the account on this call', async () => {
    const sub = 'first-sign-in-sub'

    const first = await client().ensureUserAccount({ ...claims, sub })
    const second = await client().ensureUserAccount({ ...claims, sub })

    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
  })

  test('Should return no holdings when the email matches no CPH holder', async () => {
    const account = await client().ensureUserAccount({
      ...claims,
      sub: 'someone-else',
      email: 'nobody@example.com'
    })

    expect(account.cphHolderHoldings).toEqual([])
  })

  test('Should send no authorization header without credentials', async () => {
    await expect(
      client({ clientId: null, clientSecret: null }).ensureUserAccount(claims)
    ).rejects.toMatchObject({ name: 'KrdsError', status: 401 })

    expect(krds.requests.at(-1).headers.authorization).toBeUndefined()
  })

  test('Should get a holding by its CPH number, with Basic auth', async () => {
    const holding = await client().getHoldingDetail('12/345/0001')

    expect(krds.holdingRequests.at(-1).cph).toBe('12/345/0001')
    expect(krds.holdingRequests.at(-1).headers.authorization).toMatch(/^Basic /)
    expect(holding).toMatchObject({
      cphNumber: '12/345/0001',
      name: 'Hillside Farm',
      address: 'Hillside Lane, Ashford, TN25 4AB',
      parties: [{ customerNumber: 'C1000001', name: 'Hillside Farm Ltd' }]
    })
  })

  test('Should reject with the status when a holding is not found', async () => {
    await expect(
      client().getHoldingDetail('99/999/9999')
    ).rejects.toMatchObject({
      name: 'KrdsError',
      status: 404,
      message: 'KRDS holdings returned 404'
    })
  })

  test('Should reject with the status when KRDS is still loading SAM', async () => {
    krds.replyNextWith({ status: 503, body: { message: 'loading' } })

    const error = await client()
      .ensureUserAccount(claims)
      .catch((err) => err)

    expect(error).toBeInstanceOf(KrdsError)
    expect(error.status).toBe(503)
    expect(error.message).toBe('KRDS user-accounts returned 503')
  })

  test('Should reject when KRDS answers with something that is not JSON', async () => {
    krds.replyNextWith({ status: 200, body: '<html>' })

    await expect(client().ensureUserAccount(claims)).rejects.toMatchObject({
      name: 'KrdsError',
      message: 'KRDS user-accounts returned a body that is not JSON'
    })
  })

  test('Should reject when KRDS does not answer in time', async () => {
    krds.replyNextWith({ status: 200, body: {}, delayMs: 200 })

    await expect(
      client({ timeoutMs: 20 }).ensureUserAccount(claims)
    ).rejects.toMatchObject({
      name: 'KrdsError',
      status: null,
      message: 'Request to KRDS user-accounts failed'
    })
  })

  test('Should list the people with access to a business', async () => {
    const account = await client().ensureUserAccount(claims)
    krds.listDelegations([
      {
        businessId: 'C1000001',
        delegateName: 'Tom Brown',
        delegateEmail: 'tom@example.com',
        role: 'delegate',
        status: 'active',
        cphNumbers: ['12/345/0002'],
        lastSignInDate: '2026-12-08T14:00:00Z'
      }
    ])

    const people = await client().listPeople({
      accountId: account.id,
      businessId: 'C1000001'
    })

    expect(
      people.map(({ name, role, lastSignIn }) => [name, role, lastSignIn])
    ).toEqual([
      ['Ada Agent', 'cph-holder', '2026-12-03T09:00:00Z'],
      ['Tom Brown', 'delegate', '2026-12-08T14:00:00Z']
    ])
  })

  test('Should reject with the status when KRDS cannot list people', async () => {
    krds.listDelegations(null)

    await expect(
      client().listPeople({ accountId: 'acc-1', businessId: 'C1000001' })
    ).rejects.toMatchObject({ name: 'KrdsError', status: 503 })
    krds.listDelegations([])
  })
})
