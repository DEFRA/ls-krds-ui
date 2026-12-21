// A business, in the prototype's sense, is the SAM party that is the CPH
// holder: someone who is the holder for several parties' holdings acts for
// several businesses. KRDS gives each holding's SAM party (partyId), and the
// holding detail names that party and gives the holding's address.
//
// The businesses here are the ones the user administers: as the CPH holder,
// or as a keeper administrator appointed to some of its holdings (LKPR-392).

export const CPH_HOLDER = 'cph-holder'
export const KEEPER_ADMINISTRATOR = 'keeper-administrator'

/** @typedef {typeof CPH_HOLDER | typeof KEEPER_ADMINISTRATOR} AdminRole */

const ADMIN_ROLE_NAMES = {
  [CPH_HOLDER]: 'CPH holder',
  [KEEPER_ADMINISTRATOR]: 'Keeper administrator'
}

/**
 * The name of an administrator's role. A session from before roles were kept
 * only has businesses the user is the CPH holder for.
 * @param {AdminRole | undefined} role
 */
export function adminRoleName(role) {
  return ADMIN_ROLE_NAMES[role] ?? ADMIN_ROLE_NAMES[CPH_HOLDER]
}

/**
 * @typedef {object} BusinessHolding
 * @property {string} cphNumber
 * @property {string | null} name
 * @property {string | null} address
 * @property {AdminRole} role - The user's role on the holding.
 */

/**
 * @typedef {object} Business
 * @property {string} id - The holder's SAM customer number.
 * @property {string | null} name - Null if KRDS could not name the party.
 * @property {AdminRole} role - CPH holder if they hold any of its holdings.
 * @property {BusinessHolding[]} holdings
 */

/**
 * @typedef {import('./krds-client.js').CphHolding & {
 *   role?: AdminRole,
 *   businessName?: string | null
 * }} AdministeredHolding
 */

/**
 * The holdings a delegation makes someone a keeper administrator on: all of
 * them, or those a delegate has been promoted on (LKPR-433).
 * @param {{ role: string, cphNumbers?: string[], keeperAdministratorCphNumbers?: string[] }} delegation
 *   - A KRDS DelegationDto, or a Person.
 * @returns {string[]}
 */
export function administeredCphNumbers({
  role,
  cphNumbers = [],
  keeperAdministratorCphNumbers = []
}) {
  return role === KEEPER_ADMINISTRATOR
    ? cphNumbers
    : cphNumbers.filter((cph) => keeperAdministratorCphNumbers.includes(cph))
}

/**
 * The delegations, with only the holdings the user is a delegate on. Any they
 * administer throughout are left out.
 * @param {Array<Record<string, any>>} delegations - KRDS DelegationDtos.
 */
export function asDelegate(delegations) {
  return delegations.flatMap((delegation) => {
    const administered = administeredCphNumbers(delegation)
    const isDelegateOn = (cphNumber) => !administered.includes(cphNumber)
    const cphNumbers = (delegation.cphNumbers ?? []).filter(isDelegateOn)

    return cphNumbers.length
      ? [
          {
            ...delegation,
            cphNumbers,
            holdings: delegation.holdings?.filter((holding) =>
              isDelegateOn(holding.cphNumber)
            )
          }
        ]
      : []
  })
}

/**
 * The holdings the user is an active keeper administrator for, from their
 * delegations (KRDS gives only active ones).
 * @param {Array<Record<string, any>>} delegations - KRDS DelegationDtos.
 * @returns {AdministeredHolding[]}
 */
export function keeperAdministratorHoldings(delegations) {
  return delegations
    .filter((delegation) => delegation.status === 'active')
    .flatMap((delegation) =>
      administeredCphNumbers(delegation).map((cphNumber) => ({
        cphNumber,
        holdingName:
          delegation.holdings?.find(
            (holding) => holding.cphNumber === cphNumber
          )?.name ?? null,
        holdingId: null,
        partyId: delegation.businessId,
        businessName: delegation.businessName ?? null,
        role: KEEPER_ADMINISTRATOR
      }))
    )
}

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
 * Groups the holdings the user administers into businesses, naming each
 * business and adding addresses from KRDS. A holding whose details can't be
 * fetched is still listed, with what KRDS already gave. A holding is listed
 * once: as CPH holder if the user is its CPH holder too.
 * @param {{ getHoldingDetail: (cph: string) => Promise<import('./krds-client.js').HoldingDetail> }} krds
 * @param {AdministeredHolding[]} administered - CPH holder holdings, then
 *   keeper administrator ones.
 * @param {{ warn: (obj: object, msg: string) => void }} logger
 * @returns {Promise<Business[]>}
 */
export async function toBusinesses(krds, administered, logger) {
  const seen = new Set()
  const holdings = administered.filter(({ partyId, cphNumber }) => {
    const key = `${partyId}|${cphNumber}`
    return !seen.has(key) && seen.add(key)
  })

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
    const role = holding.role ?? CPH_HOLDER
    const business = businesses.get(id) ?? {
      id,
      name: null,
      role,
      holdings: []
    }

    business.name ??=
      detail?.parties.find((party) => party.customerNumber === id)?.name ??
      holding.businessName ??
      null
    if (role === CPH_HOLDER) {
      business.role = CPH_HOLDER
    }
    business.holdings.push({
      cphNumber: holding.cphNumber,
      name: detail?.name ?? holding.holdingName,
      address: detail?.address ?? null,
      role
    })

    businesses.set(id, business)
  })

  return [...businesses.values()].sort((a, b) =>
    (a.name ?? '').localeCompare(b.name ?? '')
  )
}
