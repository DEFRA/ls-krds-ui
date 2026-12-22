import { syncAccess } from '#/server/common/helpers/krds/access.js'
import {
  asDelegate,
  businessDisplayName,
  businessesFor,
  CPH_HOLDER,
  currentBusiness,
  KEEPER_ADMINISTRATOR
} from '#/server/common/helpers/krds/businesses.js'
import { getActingFor } from '#/server/routes/acting/acting-for.js'
import {
  recipientApi,
  recipientApiError
} from '#/server/routes/invitation/api.js'
import { YOUR_ACCESS_PATH } from './paths.js'

const DELEGATE = 'delegate'

// In the order the prototype lists them, most access first.
const ROLE_NAMES = {
  [CPH_HOLDER]: 'CPH holder',
  [KEEPER_ADMINISTRATOR]: 'Keeper administrator',
  [DELEGATE]: 'Delegate'
}

/**
 * @typedef {object} Relationship - One business the user can work for.
 * @property {string} id - The business's SAM customer number.
 * @property {string | null} name
 * @property {boolean} administers - If they're its CPH holder or a keeper
 *   administrator on any of its holdings. Choosing it then manages it.
 * @property {Array<{ cphNumber: string, name: string | null, role: string }>} holdings
 * @property {{ invitedBy: string | null, createdDate: string } | null} given
 */

/**
 * The businesses the user can work on, with their role on each holding: the
 * ones they administer, from the session, and the ones they're a delegate
 * for, from KRDS. Someone who is a keeper administrator on some of a
 * business's holdings and a delegate on others gets one relationship.
 * @param {import('@hapi/hapi').Request} request
 * @param {Array<Record<string, any>>} delegations - Active KRDS DelegationDtos.
 * @returns {Relationship[]}
 */
function relationshipsFor(request, delegations) {
  /** @type {Map<string, Relationship>} */
  const relationships = new Map()

  for (const business of businessesFor(request)) {
    relationships.set(business.id, {
      id: business.id,
      name: business.name,
      administers: true,
      holdings: business.holdings.map(({ cphNumber, name, role }) => ({
        cphNumber,
        name,
        role: role ?? CPH_HOLDER
      })),
      given: null
    })
  }

  for (const delegation of asDelegate(delegations)) {
    const id = delegation.businessId
    const relationship = relationships.get(id) ?? {
      id,
      name: null,
      administers: false,
      holdings: [],
      given: null
    }
    relationship.name ??= delegation.businessName ?? null

    for (const cphNumber of delegation.cphNumbers) {
      if (!relationship.holdings.some((held) => held.cphNumber === cphNumber)) {
        relationship.holdings.push({
          cphNumber,
          name:
            delegation.holdings?.find(
              (holding) => holding.cphNumber === cphNumber
            )?.name ?? null,
          role: DELEGATE
        })
      }
    }

    relationships.set(id, relationship)
  }

  // Who gave the access, for a delegate or keeper administrator. A CPH
  // holder's comes from the CPH record, so nobody gave it.
  for (const delegation of delegations) {
    const relationship = relationships.get(delegation.businessId)
    if (relationship) {
      relationship.given ??= {
        invitedBy: delegation.invitedBy ?? null,
        createdDate: delegation.createdDate
      }
    }
  }

  return [...relationships.values()].sort((a, b) =>
    (a.name ?? '').localeCompare(b.name ?? '')
  )
}

function roleCounts(holdings) {
  return Object.keys(ROLE_NAMES).flatMap((role) => {
    const count = holdings.filter((holding) => holding.role === role).length
    return count ? [{ role: ROLE_NAMES[role], count }] : []
  })
}

// Names a few holdings by CPH, otherwise gives a count, as in the prototype.
// KRDS says if an invitation is for every one of the business's holdings.
function holdingsLabel(cphNumbers, all) {
  if (all) {
    return cphNumbers.length === 1
      ? cphNumbers[0]
      : `All ${cphNumbers.length} holdings`
  }
  return cphNumbers.length > 3
    ? `${cphNumbers.length} holdings`
    : cphNumbers.join(', ')
}

function toInvitation(invitation) {
  return {
    id: invitation.id,
    business: invitation.businessName || `Business ${invitation.businessId}`,
    role:
      invitation.role === KEEPER_ADMINISTRATOR
        ? 'keeper administrator'
        : 'delegate',
    holdings: holdingsLabel(
      invitation.cphNumbers ?? [],
      invitation.coversAllHoldings === true
    )
  }
}

/**
 * The user's delegations from KRDS. If KRDS can't list them, someone who
 * administers a business still sees that (as /choose-business does).
 * @returns {Promise<{ delegations: Array<Record<string, any>>, unavailable: boolean }>}
 */
async function loadDelegations(request, client, idToken) {
  try {
    const all = await client.getMyDelegations(idToken)
    await syncAccess(request, all)
    return {
      delegations: all.filter(({ status }) => status === 'active'),
      unavailable: false
    }
  } catch (error) {
    if (error.status === 401 || !businessesFor(request).length) {
      throw error
    }
    request.logger.warn(
      { status: Number.isInteger(error.status) ? error.status : null },
      'Could not list the businesses the user is a delegate for'
    )
    return { delegations: [], unavailable: true }
  }
}

/** Invitations are extra: the page is still shown if they can't be listed. */
async function loadInvitations(request, client, idToken) {
  try {
    return (await client.getMyInvitations(idToken)).map(toInvitation)
  } catch (error) {
    if (error.status === 401) {
      throw error
    }
    request.logger.warn(
      { status: Number.isInteger(error.status) ? error.status : null },
      'Could not list the invitations waiting for the user'
    )
    return []
  }
}

/**
 * GET /your-access: every business and holding the user can work on, and
 * their role on each, as in the prototype (LKPR-437). Only active access is
 * shown, asked of KRDS each time, so access that has been changed, removed or
 * has ended goes straight away.
 */
export const yourAccessController = {
  async handler(request, h) {
    const { client, idToken } = recipientApi(request)
    let delegations, unavailable, invitations

    try {
      ;[{ delegations, unavailable }, invitations] = await Promise.all([
        loadDelegations(request, client, idToken),
        loadInvitations(request, client, idToken)
      ])
    } catch (error) {
      return recipientApiError(request, h, error, {
        returnUrl: YOUR_ACCESS_PATH,
        logMessage: 'Could not load the user’s access',
        unavailableMessage: 'We cannot show your access. Try again later'
      })
    }

    const acting = getActingFor(request)
    const workingFor = acting ? acting.businessId : currentBusiness(request)?.id

    const relationships = relationshipsFor(request, delegations).map(
      (relationship) => ({
        ...relationship,
        name: businessDisplayName(relationship),
        // The values /choose-business takes.
        value: relationship.administers
          ? relationship.id
          : `delegate:${relationship.id}`,
        current: relationship.id === workingFor,
        roleCounts: roleCounts(relationship.holdings),
        holdings: relationship.holdings.map((holding) => ({
          ...holding,
          role: ROLE_NAMES[holding.role]
        }))
      })
    )

    const { user } = request.auth.credentials
    // CPH holders and keeper administrators find it under Manage access, as in the prototype.
    const accessNav = businessesFor(request).length > 0
    const business = currentBusiness(request)

    return h
      .view('your-access/index', {
        pageTitle: accessNav ? 'Your access – Manage access' : 'Your access',
        accessNav,
        businessName: business ? businessDisplayName(business) : null,
        userName: user?.displayName || user?.email,
        relationships,
        invitations,
        unavailable
      })
      .header('Cache-Control', 'private, no-store')
      .header('Referrer-Policy', 'no-referrer')
  }
}

/** GET /my-holdings: the old delegate-only page, kept for bookmarks. */
export const myHoldingsController = {
  handler(_request, h) {
    return h.redirect(YOUR_ACCESS_PATH)
  }
}
