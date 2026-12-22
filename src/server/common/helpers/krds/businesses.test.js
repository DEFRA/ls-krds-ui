import {
  adminRoleName,
  asDelegate,
  keeperAdministratorHoldings,
  toBusinesses
} from './businesses.js'

const holding = (cphNumber, partyId, holdingName = null, extra = {}) => ({
  cphNumber,
  partyId,
  holdingName,
  holdingId: null,
  ...extra
})

const detail = (cphNumber, parties, extra = {}) => ({
  cphNumber,
  name: `Detail ${cphNumber}`,
  address: `Address ${cphNumber}`,
  parties,
  ...extra
})

function fakeKrds(details) {
  return {
    getHoldingDetail: vi.fn(async (cph) => {
      if (!details[cph]) {
        throw Object.assign(new Error('not found'), { status: 404 })
      }
      return details[cph]
    })
  }
}

describe('#toBusinesses', () => {
  const logger = { warn: vi.fn() }

  beforeEach(() => {
    logger.warn.mockClear()
  })

  test('Should group holdings by the holder party and name the business', async () => {
    const krds = fakeKrds({
      '1/1/1': detail('1/1/1', [
        { customerNumber: 'P2', name: 'Someone else' },
        { customerNumber: 'P1', name: 'Zed Farms' }
      ]),
      '1/1/2': detail('1/1/2', [{ customerNumber: 'P1', name: 'Zed Farms' }]),
      '2/2/2': detail('2/2/2', [{ customerNumber: 'P2', name: 'Acre Ltd' }])
    })

    const businesses = await toBusinesses(
      krds,
      [holding('1/1/1', 'P1'), holding('2/2/2', 'P2'), holding('1/1/2', 'P1')],
      logger
    )

    expect(businesses).toEqual([
      {
        id: 'P2',
        name: 'Acre Ltd',
        role: 'cph-holder',
        holdings: [
          {
            cphNumber: '2/2/2',
            name: 'Detail 2/2/2',
            address: 'Address 2/2/2',
            role: 'cph-holder'
          }
        ]
      },
      {
        id: 'P1',
        name: 'Zed Farms',
        role: 'cph-holder',
        holdings: [
          {
            cphNumber: '1/1/1',
            name: 'Detail 1/1/1',
            address: 'Address 1/1/1',
            role: 'cph-holder'
          },
          {
            cphNumber: '1/1/2',
            name: 'Detail 1/1/2',
            address: 'Address 1/1/2',
            role: 'cph-holder'
          }
        ]
      }
    ])
    expect(krds.getHoldingDetail).toHaveBeenCalledTimes(3)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('Should keep a holding whose details KRDS cannot give', async () => {
    const businesses = await toBusinesses(
      fakeKrds({}),
      [holding('1/1/1', 'P1', 'Hillside Farm')],
      logger
    )

    expect(businesses).toEqual([
      {
        id: 'P1',
        name: null,
        role: 'cph-holder',
        holdings: [
          {
            cphNumber: '1/1/1',
            name: 'Hillside Farm',
            address: null,
            role: 'cph-holder'
          }
        ]
      }
    ])
    expect(logger.warn).toHaveBeenCalledWith(
      { failed: 1, status: 404 },
      'Could not get some holding details from KRDS'
    )
  })

  test('Should return no businesses for no holdings', async () => {
    expect(await toBusinesses(fakeKrds({}), [], logger)).toEqual([])
  })

  test('Should add the businesses the user is a keeper administrator for', async () => {
    const ka = { role: 'keeper-administrator', businessName: 'Brook Ltd' }
    const businesses = await toBusinesses(
      fakeKrds({
        '1/1/1': detail('1/1/1', [{ customerNumber: 'P1', name: 'Zed Farms' }])
      }),
      [
        holding('1/1/1', 'P1'),
        holding('1/1/1', 'P1', null, ka),
        holding('1/1/2', 'P1', 'Lower Field', ka),
        holding('3/3/3', 'P3', 'Brook Farm', ka)
      ],
      logger
    )

    expect(businesses).toEqual([
      {
        id: 'P3',
        name: 'Brook Ltd',
        role: 'keeper-administrator',
        holdings: [
          {
            cphNumber: '3/3/3',
            name: 'Brook Farm',
            address: null,
            role: 'keeper-administrator'
          }
        ]
      },
      {
        id: 'P1',
        name: 'Zed Farms',
        role: 'cph-holder',
        holdings: [
          {
            cphNumber: '1/1/1',
            name: 'Detail 1/1/1',
            address: 'Address 1/1/1',
            role: 'cph-holder'
          },
          {
            cphNumber: '1/1/2',
            name: 'Lower Field',
            address: null,
            role: 'keeper-administrator'
          }
        ]
      }
    ])
  })
})

// LKPR-433: a delegate can be promoted on some of their holdings.
describe('A delegation with both roles', () => {
  const mixed = {
    businessId: 'P1',
    role: 'delegate',
    status: 'active',
    cphNumbers: ['1/1/1', '1/1/2'],
    // One they no longer have gives them nothing.
    keeperAdministratorCphNumbers: ['1/1/2', '9/9/9'],
    holdings: [
      { cphNumber: '1/1/1', name: 'Hillside' },
      { cphNumber: '1/1/2', name: 'Brook' }
    ]
  }

  test('Should be split between the two', () => {
    expect(
      keeperAdministratorHoldings([mixed]).map(({ cphNumber }) => cphNumber)
    ).toEqual(['1/1/2'])
    expect(asDelegate([mixed])).toEqual([
      {
        ...mixed,
        cphNumbers: ['1/1/1'],
        holdings: [{ cphNumber: '1/1/1', name: 'Hillside' }]
      }
    ])
  })

  test('Should leave out delegations with nothing to do as a delegate', () => {
    expect(
      asDelegate([
        { ...mixed, role: 'keeper-administrator' },
        { ...mixed, keeperAdministratorCphNumbers: mixed.cphNumbers }
      ])
    ).toEqual([])
  })
})

describe('#keeperAdministratorHoldings', () => {
  test('Should give the holdings of active keeper administrator delegations', () => {
    expect(
      keeperAdministratorHoldings([
        {
          businessId: 'P1',
          businessName: 'Zed Farms',
          role: 'keeper-administrator',
          status: 'active',
          cphNumbers: ['1/1/1', '1/1/2'],
          holdings: [{ cphNumber: '1/1/1', name: 'Hillside' }]
        },
        {
          businessId: 'P2',
          role: 'delegate',
          status: 'active',
          cphNumbers: ['2/2/2']
        },
        {
          businessId: 'P3',
          role: 'keeper-administrator',
          status: 'invited',
          cphNumbers: ['3/3/3']
        }
      ])
    ).toEqual([
      {
        cphNumber: '1/1/1',
        holdingName: 'Hillside',
        holdingId: null,
        partyId: 'P1',
        businessName: 'Zed Farms',
        role: 'keeper-administrator'
      },
      {
        cphNumber: '1/1/2',
        holdingName: null,
        holdingId: null,
        partyId: 'P1',
        businessName: 'Zed Farms',
        role: 'keeper-administrator'
      }
    ])
  })
})

describe('#adminRoleName', () => {
  test.each([
    ['cph-holder', 'CPH holder'],
    ['keeper-administrator', 'Keeper administrator'],
    [undefined, 'CPH holder']
  ])('Should name %s', (role, name) => {
    expect(adminRoleName(role)).toBe(name)
  })
})
