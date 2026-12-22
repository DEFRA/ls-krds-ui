const DRAFT_KEY = 'add-delegate'

/**
 * @typedef {object} Draft - The person being added, kept in the session.
 * @property {string} businessId
 * @property {'delegate' | 'keeper-administrator'} [role]
 * @property {string} [name]
 * @property {string} [email]
 * @property {'all' | 'some'} [scope]
 * @property {string[]} [cphNumbers]
 */

/**
 * The delegate being added to the business. Starts again if the user has
 * changed business, so one business's answers never reach another.
 * @param {import('@hapi/hapi').Request} request
 * @param {import('#/server/common/helpers/krds/businesses.js').Business} business
 * @returns {Draft}
 */
export function getDraft(request, business) {
  const draft = request.yar.get(DRAFT_KEY)

  return draft?.businessId === business.id ? draft : { businessId: business.id }
}

/** @param {Partial<Draft>} changes */
export function updateDraft(request, business, changes) {
  request.yar.set(DRAFT_KEY, { ...getDraft(request, business), ...changes })
}

export function clearDraft(request) {
  request.yar.clear(DRAFT_KEY)
}

/** The holdings chosen so far, leaving out any the user doesn't hold. */
export function chosenHoldings(draft, business) {
  return business.holdings.filter((holding) =>
    draft.cphNumbers?.includes(holding.cphNumber)
  )
}
