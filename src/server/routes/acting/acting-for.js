import { audit } from '@defra/cdp-auditing'

import { syncAccess } from '#/server/common/helpers/krds/access.js'
import { asDelegate } from '#/server/common/helpers/krds/businesses.js'
import { recipientApi } from '#/server/routes/invitation/api.js'

const ACTING_KEY = 'acting-for'

/**
 * @typedef {object} ActingFor - Who a delegate has chosen to work for. Only a
 *   choice, never proof of access: that's checked with KRDS on every page.
 * @property {string} businessId
 * @property {string} businessName - Shown in the "Signed in as" line.
 * @property {string} [cphNumber]
 */

/** @returns {ActingFor | null} */
export function getActingFor(request) {
  return request.yar?.get(ACTING_KEY) ?? null
}

/** @param {ActingFor} actingFor */
export function setActingFor(request, actingFor) {
  request.yar.set(ACTING_KEY, actingFor)
}

export function clearActingFor(request) {
  request.yar.clear(ACTING_KEY)
}

/**
 * The businesses the user is an active delegate for, with only the holdings
 * they've been given. Always asks KRDS, so access that has ended isn't used.
 * Keeper administrators manage their holdings instead (LKPR-392): the session
 * catches up here if they've been promoted on any (LKPR-433).
 * @param {import('@hapi/hapi').Request} request
 * @returns {Promise<import('#/server/common/helpers/krds/businesses.js').Business[]>}
 */
export async function getDelegatedBusinesses(request) {
  const { client, idToken } = recipientApi(request)
  const delegations = await client.getMyDelegations(idToken)
  const businesses = new Map()

  await syncAccess(request, delegations)

  for (const delegation of asDelegate(delegations)) {
    if (delegation.status !== 'active') {
      continue
    }

    const { businessId } = delegation
    const business = businesses.get(businessId) ?? {
      id: businessId,
      name: null,
      holdings: []
    }
    business.name ??= delegation.businessName ?? null

    for (const cphNumber of delegation.cphNumbers) {
      if (!business.holdings.some((held) => held.cphNumber === cphNumber)) {
        const named = delegation.holdings?.find(
          (holding) => holding.cphNumber === cphNumber
        )
        business.holdings.push({
          cphNumber,
          name: named?.name ?? null,
          address: null
        })
      }
    }

    businesses.set(businessId, business)
  }

  return [...businesses.values()].sort((a, b) =>
    (a.name ?? '').localeCompare(b.name ?? '')
  )
}

/**
 * Records in the CDP audit stream who acted, and the business and holding they
 * acted for (LKPR-396). People are identified by KRDS account id only.
 * @param {import('@hapi/hapi').Request} request
 * @param {object} entry
 * @param {'allowed' | 'rejected'} entry.outcome
 * @param {string} entry.businessId
 * @param {string | null} [entry.cphNumber]
 */
export function auditActing(
  request,
  { outcome, businessId, cphNumber = null }
) {
  audit(
    {
      event: 'act-for-keeper',
      outcome,
      accountId: request.auth.credentials.krdsAccount.id,
      role: 'delegate',
      businessId,
      cphNumber
    },
    outcome === 'allowed'
      ? 'Delegate started working on a holding'
      : 'Delegate was refused access to a holding'
  )
}
