import { businessDisplayName } from '#/server/common/helpers/krds/businesses.js'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import { PEOPLE_PATH } from './paths.js'
import { invitationLinksEnabled } from '#/server/common/helpers/invitation-url.js'

const SEARCHABLE_FROM = 6
const MAX_CPHS_LISTED = 3

const ROLE_NAMES = {
  'cph-holder': 'CPH holder',
  delegate: 'Delegate'
}

const STATUSES = {
  active: { text: 'Active', classes: 'govuk-tag--green' },
  invited: { text: 'Invited', classes: 'govuk-tag--yellow' },
  declined: { text: 'Declined', classes: 'govuk-tag--grey' },
  expired: { text: 'Expired', classes: 'govuk-tag--red' }
}

const asText = (value) => (typeof value === 'string' ? value.trim() : '')

/**
 * The people invited to a business, or null if KRDS couldn't say. Not knowing
 * doesn't stop the user inviting someone: KRDS refuses a second invitation.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/server/common/helpers/krds/businesses.js').Business} business
 */
export async function getDelegations(request, business) {
  try {
    return await getKrdsClient().listDelegations({
      accountId: request.auth.credentials.krdsAccount.id,
      businessId: business.id
    })
  } catch (error) {
    request.logger.warn(error, 'Could not list delegations')
    return null
  }
}

/** The numbers for the business overview, or null if they aren't known. */
export async function countPeople(request, business) {
  const delegations = await getDelegations(request, business)

  if (!delegations) {
    return null
  }

  const withStatus = (status) =>
    delegations.filter((delegation) => delegation.status === status).length

  return {
    active: withStatus('active') + 1, // and the user
    invited: withStatus('invited')
  }
}

/** Lists a few holdings by CPH, otherwise gives a count. */
function holdingsLabel(cphNumbers, business) {
  if (cphNumbers.length > 1 && cphNumbers.length === business.holdings.length) {
    return `All ${cphNumbers.length} holdings`
  }

  return cphNumbers.length > MAX_CPHS_LISTED
    ? `${cphNumbers.length} holdings`
    : cphNumbers.join(', ')
}

/** The signed-in CPH holder, who isn't a delegation. */
function signedInPerson(request, business) {
  const { user, krdsAccount } = request.auth.credentials

  return {
    name: user.displayName || user.email,
    email: user.email,
    isYou: true,
    role: 'cph-holder',
    status: 'active',
    cphNumbers: business.holdings.map((holding) => holding.cphNumber),
    // KRDS refreshes the user's associations every time they sign in.
    lastSignIn: krdsAccount.associationsRefreshedAt
  }
}

const matches = (person, search) =>
  `${person.name} ${person.email}`.toLowerCase().includes(search.toLowerCase())

/**
 * GET /people: who can act for the business, and who's been invited to.
 * ?holding= shows those on one holding and ?q= searches.
 */
export async function peopleController(request, h) {
  const { business } = request.pre
  const search = asText(request.query.q)
  const holding = business.holdings.find(
    ({ cphNumber }) => cphNumber === request.query.holding
  )
  const delegations = await getDelegations(request, business)

  const everyone = [
    signedInPerson(request, business),
    ...(delegations ?? [])
  ].filter(
    ({ cphNumbers }) => !holding || cphNumbers.includes(holding.cphNumber)
  )
  const people = everyone
    .filter((person) => !search || matches(person, search))
    .map((person) => ({
      ...person,
      roleName: ROLE_NAMES[person.role] ?? person.role,
      holdingsLabel: holdingsLabel(person.cphNumbers, business),
      tag: STATUSES[person.status] ?? { text: person.status }
    }))
  const holdingQuery = holding
    ? `?holding=${encodeURIComponent(holding.cphNumber)}`
    : ''
  const heading = holding
    ? `People who can act on ${holding.name ?? holding.cphNumber}`
    : 'People with access'

  return h.view('delegates/people', {
    pageTitle: `${heading} – Manage access`,
    heading,
    invitationLinksEnabled: invitationLinksEnabled(),
    businessName: businessDisplayName(business),
    holding,
    holdingItems: [
      { value: '', text: 'All holdings' },
      ...business.holdings.map(({ cphNumber, name }) => ({
        value: cphNumber,
        text: name ? `${name} (${cphNumber})` : cphNumber,
        selected: cphNumber === holding?.cphNumber
      }))
    ],
    search,
    searchable: everyone.length >= SEARCHABLE_FROM || search,
    clearUrl: `${PEOPLE_PATH}${holdingQuery}`,
    found: people.length,
    active: people.filter(({ status }) => status === 'active'),
    invitations: people.filter(({ status }) => status !== 'active'),
    unavailable: !delegations,
    nobodyYet:
      delegations &&
      !search &&
      !everyone.some(({ isYou, status }) => !isYou && status === 'active')
  })
}
