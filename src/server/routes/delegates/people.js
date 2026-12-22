import {
  administeredCphNumbers,
  businessDisplayName,
  KEEPER_ADMINISTRATOR
} from '#/server/common/helpers/krds/businesses.js'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import { PEOPLE_PATH } from './paths.js'
import { invitationLinksEnabled } from '#/server/common/helpers/invitation-url.js'

const SEARCHABLE_FROM = 6
const MAX_CPHS_LISTED = 3
const PAGE_SIZE = 20

const CPH_HOLDER = 'cph-holder'

/** Session key for a message to show once, after changing someone's role. */
export const PEOPLE_MESSAGE_KEY = 'people-message'

// Agent administrators come from a later story. Their name is here so they
// show properly if KRDS returns them.
export const ROLE_NAMES = {
  [CPH_HOLDER]: 'CPH holder',
  'keeper-administrator': 'Keeper administrator',
  delegate: 'Delegate',
  'agent-administrator': 'Agent administrator'
}

export const STATUSES = {
  active: { text: 'Active', classes: 'govuk-tag--green' },
  invited: { text: 'Invited', classes: 'govuk-tag--yellow' },
  declined: { text: 'Declined', classes: 'govuk-tag--grey' },
  expired: { text: 'Expired', classes: 'govuk-tag--red' }
}

const asText = (value) => (typeof value === 'string' ? value.trim() : '')
export const sameEmail = (a, b) => a?.toLowerCase() === b?.toLowerCase()

/**
 * Everyone with access to a business, CPH holders first, or null if KRDS
 * couldn't say. Not knowing doesn't stop the user inviting someone: KRDS
 * refuses a second invitation.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/server/common/helpers/krds/businesses.js').Business} business
 * @returns {Promise<import('#/server/common/helpers/krds/krds-client.js').Person[] | null>}
 */
export async function getPeople(request, business) {
  try {
    return await getKrdsClient().listPeople({
      accountId: request.auth.credentials.krdsAccount.id,
      businessId: business.id
    })
  } catch (error) {
    request.logger.warn(error, 'Could not list the people with access')
    return null
  }
}

/** The numbers for the business overview, or null if they aren't known. */
export async function countPeople(request, business) {
  const people = await getPeople(request, business)

  if (!people) {
    return null
  }

  const withStatus = (status) =>
    people.filter((person) => person.status === status).length

  return {
    active: withStatus('active'),
    invited: withStatus('invited')
  }
}

const countHoldings = (count) =>
  `${count} ${count === 1 ? 'holding' : 'holdings'}`

/**
 * A person's role on one of their holdings.
 * @param {import('#/server/common/helpers/krds/krds-client.js').Person} person
 * @param {string} cphNumber
 */
export function roleOn(person, cphNumber) {
  return administeredCphNumbers(person).includes(cphNumber)
    ? KEEPER_ADMINISTRATOR
    : person.role
}

/** A person's role, or how many holdings they have each one on. */
export function roleSummary(person) {
  const administered = administeredCphNumbers(person).length
  const others = person.cphNumbers.length - administered
  const roleName = ROLE_NAMES[person.role] ?? person.role

  return administered && others
    ? `Keeper administrator on ${countHoldings(administered)}, ${roleName.toLowerCase()} on ${countHoldings(others)}`
    : roleName
}

/**
 * The page for someone with active access, or null. A CPH holder has none:
 * their role comes from the CPH record.
 */
function personUrl({ id, status }, holding) {
  if (!id || status !== 'active') {
    return null
  }

  const query = holding
    ? `?${new URLSearchParams({ holding: holding.cphNumber })}`
    : ''

  return `${PEOPLE_PATH}/${encodeURIComponent(id)}${query}`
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

/** Keep active role management in its existing journey; pending invitations use withdrawal. */
function managementUrl(person, business, holding) {
  if (person.status === 'active') {
    return personUrl(person, holding)
  }
  if (
    !person.id ||
    person.status !== 'invited' ||
    !['delegate', KEEPER_ADMINISTRATOR].includes(person.role) ||
    !person.cphNumbers.length ||
    !person.cphNumbers.every((cph) =>
      business.holdings.some((held) => held.cphNumber === cph)
    )
  ) {
    return null
  }
  return `/people/${encodeURIComponent(person.id)}/manage`
}

/** The signed-in user, shown on their own when KRDS can't list people. */
function signedInPerson(request, business) {
  const { user, krdsAccount } = request.auth.credentials

  return {
    name: user.displayName || user.email,
    email: user.email,
    role: business.role ?? CPH_HOLDER,
    status: 'active',
    cphNumbers: business.holdings.map((holding) => holding.cphNumber),
    lastSignIn: krdsAccount.associationsRefreshedAt
  }
}

const matches = (person, search) =>
  `${person.name} ${person.email}`.toLowerCase().includes(search.toLowerCase())

/**
 * One page of a list, with GOV.UK pagination when there's more than one.
 * @param {object[]} list
 * @param {number} requested - The page asked for. Out of range goes to the
 *   nearest page.
 * @param {(page: number) => string} href
 */
function pageOf(list, requested, href) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE))
  const page = Math.min(pages, Math.max(1, requested || 1))
  const start = (page - 1) * PAGE_SIZE

  return {
    items: list.slice(start, start + PAGE_SIZE),
    from: start + 1,
    to: Math.min(start + PAGE_SIZE, list.length),
    total: list.length,
    pagination:
      pages > 1
        ? {
            previous: page > 1 ? { href: href(page - 1) } : null,
            next: page < pages ? { href: href(page + 1) } : null,
            items: Array.from({ length: pages }, (_, index) => ({
              number: index + 1,
              href: href(index + 1),
              current: index + 1 === page
            })),
            landmarkLabel: 'People pages'
          }
        : null
  }
}

/**
 * GET /people: who can act for the business, and who's been invited to
 * (LKPR-436). ?holding= shows those on one holding, ?q= searches and ?page=
 * pages through the active people.
 */
export async function peopleController(request, h) {
  const { business } = request.pre
  const { user } = request.auth.credentials
  const search = asText(request.query.q)
  const holding = business.holdings.find(
    ({ cphNumber }) => cphNumber === request.query.holding
  )
  const listed = await getPeople(request, business)

  const everyone = (listed ?? [signedInPerson(request, business)]).filter(
    ({ cphNumbers, status }) =>
      status !== 'withdrawn' &&
      (!holding || cphNumbers.includes(holding.cphNumber))
  )
  const people = everyone
    .filter((person) => !search || matches(person, search))
    .map((person) => ({
      ...person,
      isYou: sameEmail(person.email, user.email),
      url: personUrl(person, holding),
      roleName: holding
        ? (ROLE_NAMES[roleOn(person, holding.cphNumber)] ?? person.role)
        : roleSummary(person),
      holdingsLabel: holdingsLabel(person.cphNumbers, business),
      tag: STATUSES[person.status] ?? { text: person.status },
      manageUrl: managementUrl(person, business, holding)
    }))

  const keep = {
    ...(holding && { holding: holding.cphNumber }),
    ...(search && { q: search })
  }
  const href = (query) => {
    const queryString = new URLSearchParams(query).toString()
    return queryString ? `${PEOPLE_PATH}?${queryString}` : PEOPLE_PATH
  }
  const pageHref = (page) => href({ ...keep, ...(page > 1 && { page }) })
  const heading = holding
    ? `People who can act on ${holding.name ?? holding.cphNumber}`
    : 'People with access'

  return h.view('delegates/people', {
    pageTitle: `${heading} – Manage access`,
    heading,
    message: request.yar.get(PEOPLE_MESSAGE_KEY, true),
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
    clearUrl: href(holding ? { holding: holding.cphNumber } : {}),
    found: people.length,
    active: pageOf(
      people.filter(({ status }) => status === 'active'),
      Number.parseInt(request.query.page, 10),
      pageHref
    ),
    invitations: people.filter(({ status }) => status !== 'active'),
    unavailable: !listed,
    // Other CPH holders don't count: their access isn't delegated.
    nobodyYet:
      listed &&
      !search &&
      !everyone.some(
        ({ role, status }) => role !== CPH_HOLDER && status === 'active'
      )
  })
}
