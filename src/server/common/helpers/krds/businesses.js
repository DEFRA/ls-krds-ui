// A business, in the prototype's sense, is the SAM party that is the CPH
// holder: someone who is the holder for several parties' holdings acts for
// several businesses. KRDS gives each holding's SAM party (partyId), and the
// holding detail names that party and gives the holding's address.

/**
 * @typedef {object} BusinessHolding
 * @property {string} cphNumber
 * @property {string | null} name
 * @property {string | null} address
 */

/**
 * @typedef {object} Business
 * @property {string} id - The holder's SAM customer number.
 * @property {string | null} name - Null if KRDS could not name the party.
 * @property {BusinessHolding[]} holdings
 */

/** Session key for the business a CPH holder of several chose to work for. */
export const CURRENT_BUSINESS_KEY = 'current-business'

/**
 * The signed-in user's businesses, from sign-in.
 * @param {import('@hapi/hapi').Request} request
 * @returns {Business[]}
 */
export function businessesFor(request) {
  return request.auth?.credentials?.krdsAccount?.businesses ?? []
}

/**
 * The business the user is working for: their only one, or the one they
 * chose. Null if they hold CPHs for several and haven't chosen yet.
 * @param {import('@hapi/hapi').Request} request
 * @returns {Business | null}
 */
export function currentBusiness(request) {
  const businesses = businessesFor(request)

  if (businesses.length === 1) {
    return businesses[0]
  }

  const chosenId = request.yar?.get(CURRENT_BUSINESS_KEY)
  return businesses.find((business) => business.id === chosenId) ?? null
}

/**
 * The name to show for a business, falling back to its customer number.
 * @param {Business} business
 */
export function businessDisplayName(business) {
  return business.name ?? `Business ${business.id}`.trim()
}

/**
 * Groups the user's CPH holder holdings into businesses, naming each business
 * and adding addresses from KRDS. A holding whose details can't be fetched is
 * still listed, with what the user account already gave.
 * @param {{ getHoldingDetail: (cph: string) => Promise<import('./krds-client.js').HoldingDetail> }} krds
 * @param {import('./krds-client.js').CphHolding[]} holdings
 * @param {{ warn: (obj: object, msg: string) => void }} logger
 * @returns {Promise<Business[]>}
 */
export async function toBusinesses(krds, holdings, logger) {
  const details = await Promise.allSettled(
    holdings.map((holding) => krds.getHoldingDetail(holding.cphNumber))
  )

  const failed = details.filter((result) => result.status === 'rejected')
  if (failed.length) {
    logger.warn(
      { failed: failed.length, status: failed[0].reason?.status ?? null },
      'Could not get some holding details from KRDS'
    )
  }

  /** @type {Map<string, Business>} */
  const businesses = new Map()

  holdings.forEach((holding, index) => {
    const detail =
      details[index].status === 'fulfilled' ? details[index].value : null
    const id = holding.partyId ?? ''
    const business = businesses.get(id) ?? { id, name: null, holdings: [] }

    business.name ??=
      detail?.parties.find((party) => party.customerNumber === id)?.name ?? null
    business.holdings.push({
      cphNumber: holding.cphNumber,
      name: detail?.name ?? holding.holdingName,
      address: detail?.address ?? null
    })

    businesses.set(id, business)
  })

  return [...businesses.values()].sort((a, b) =>
    (a.name ?? '').localeCompare(b.name ?? '')
  )
}
