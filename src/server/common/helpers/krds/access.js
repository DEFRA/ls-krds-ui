import {
  getAuthSession,
  updateKrdsAccount
} from '#/server/common/helpers/auth/auth-session.js'
import { getKrdsClient } from './krds.js'
import {
  asDelegate,
  KEEPER_ADMINISTRATOR,
  keeperAdministratorHoldings,
  toBusinesses
} from './businesses.js'

/**
 * What the user can do, from their CPH holder holdings and their active
 * delegations: the businesses they administer, as CPH holder or keeper
 * administrator (LKPR-392), and whether they're a delegate for anyone.
 * @param {Parameters<typeof toBusinesses>[0]} krds
 * @param {import('./krds-client.js').KrdsAccount} account
 * @param {Array<Record<string, any>>} delegations - The user's active
 *   delegations, from KRDS.
 * @param {Parameters<typeof toBusinesses>[2]} logger
 */
export async function buildAccess(krds, account, delegations, logger) {
  return {
    hasDelegatedAccess: asDelegate(delegations).length > 0,
    businesses: await toBusinesses(
      krds,
      [
        ...account.cphHolderHoldings,
        ...keeperAdministratorHoldings(delegations)
      ],
      logger
    )
  }
}

/**
 * Asks KRDS again what the signed-in user can do, after they accept an
 * invitation. Throws if KRDS can't say, leaving the session as it was.
 * @param {import('@hapi/hapi').Request} request
 */
export async function refreshAccess(request) {
  const session = getAuthSession(request)
  const account = session?.krdsAccount

  if (!account) {
    return
  }

  const krds = getKrdsClient()
  const delegations = await krds.getMyDelegations(session.idToken)

  updateKrdsAccount(
    request,
    await buildAccess(krds, account, delegations, request.logger)
  )
}

const holdingKey = (partyId, cphNumber) => `${partyId}|${cphNumber}`

/**
 * Brings the session up to date if the holdings the user is a keeper
 * administrator on have changed since they signed in, such as when they're
 * promoted (LKPR-433). Without this they'd lose those holdings until they
 * signed in again: they're no longer a delegate on them.
 * @param {import('@hapi/hapi').Request} request
 * @param {Array<Record<string, any>>} delegations - The user's delegations,
 *   just fetched from KRDS.
 */
export async function syncAccess(request, delegations) {
  const account = getAuthSession(request)?.krdsAccount

  if (!account) {
    return
  }

  const held = new Set(
    account.cphHolderHoldings.map(({ partyId, cphNumber }) =>
      holdingKey(partyId, cphNumber)
    )
  )
  const current = new Set(
    keeperAdministratorHoldings(delegations)
      .map(({ partyId, cphNumber }) => holdingKey(partyId, cphNumber))
      .filter((key) => !held.has(key))
  )
  const known = (account.businesses ?? []).flatMap(({ id, holdings }) =>
    holdings
      .filter(({ role }) => role === KEEPER_ADMINISTRATOR)
      .map(({ cphNumber }) => holdingKey(id, cphNumber))
  )

  if (
    known.length !== current.size ||
    !known.every((key) => current.has(key))
  ) {
    updateKrdsAccount(
      request,
      await buildAccess(getKrdsClient(), account, delegations, request.logger)
    )
  }
}
