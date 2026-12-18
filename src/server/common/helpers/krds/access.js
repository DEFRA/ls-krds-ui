import {
  getAuthSession,
  updateKrdsAccount
} from '#/server/common/helpers/auth/auth-session.js'
import { getKrdsClient } from './krds.js'
import {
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
    hasDelegatedAccess: delegations.some(
      (delegation) => delegation.role !== KEEPER_ADMINISTRATOR
    ),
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
