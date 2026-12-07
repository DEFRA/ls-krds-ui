import { toBusinesses } from './businesses.js'

const holding = (cphNumber, partyId, holdingName = null) => ({
  cphNumber,
  partyId,
  holdingName,
  holdingId: null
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
        holdings: [
          { cphNumber: '2/2/2', name: 'Detail 2/2/2', address: 'Address 2/2/2' }
        ]
      },
      {
        id: 'P1',
        name: 'Zed Farms',
        holdings: [
          {
            cphNumber: '1/1/1',
            name: 'Detail 1/1/1',
            address: 'Address 1/1/1'
          },
          { cphNumber: '1/1/2', name: 'Detail 1/1/2', address: 'Address 1/1/2' }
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
        holdings: [{ cphNumber: '1/1/1', name: 'Hillside Farm', address: null }]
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
})
