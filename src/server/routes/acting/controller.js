import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  businessDisplayName,
  businessesFor,
  CURRENT_BUSINESS_KEY,
  KEEPER_ADMINISTRATOR
} from '#/server/common/helpers/krds/businesses.js'
import { getKrdsClient } from '#/server/common/helpers/krds/krds.js'
import {
  BUSINESS_PATH,
  CHOOSE_BUSINESS_PATH
} from '#/server/routes/access/paths.js'
import { recipientApiError } from '#/server/routes/invitation/api.js'
import {
  auditActing,
  clearActingFor,
  getActingFor,
  getDelegatedBusinesses,
  setActingFor
} from './acting-for.js'
import { YOUR_ACCESS_PATH } from '#/server/routes/your-access/paths.js'
import { CHOOSE_HOLDING_PATH, HOLDING_PATH } from './paths.js'

const CPH_PATTERN = /^\d{2}\/\d{3}\/\d{4}$/

const holdingName = ({ name, cphNumber }) => name ?? cphNumber

/** Whether the user is a keeper administrator there, rather than a delegate. */
function isKeeperAdministratorOn(request, { businessId, cphNumber }) {
  return businessesFor(request).some(
    (business) =>
      business.id === businessId &&
      business.holdings.some(
        (holding) =>
          holding.role === KEEPER_ADMINISTRATOR &&
          (!cphNumber || holding.cphNumber === cphNumber)
      )
  )
}

/**
 * Refuses access that was never given, or has ended, and records it. Someone
 * promoted since they chose the holding goes to manage it instead (LKPR-433).
 */
function refuse(request, h, { businessId, cphNumber }) {
  if (isKeeperAdministratorOn(request, { businessId, cphNumber })) {
    clearActingFor(request)
    request.yar.set(CURRENT_BUSINESS_KEY, businessId)
    return h.redirect(BUSINESS_PATH)
  }

  auditActing(request, { outcome: 'rejected', businessId, cphNumber })
  clearActingFor(request)

  const title = 'You do not have access to this holding'

  return h
    .view('acting/holding-denied', { pageTitle: title, heading: title })
    .code(statusCodes.forbidden)
}

/**
 * Finds the business the user chose, checking with KRDS that they're still a
 * delegate for it. Takes over the response if they aren't, or haven't chosen.
 */
export async function requireDelegatedBusiness(request, h) {
  const acting = getActingFor(request)

  if (!acting || !request.auth.credentials.krdsAccount) {
    return h.redirect(CHOOSE_BUSINESS_PATH).takeover()
  }

  let businesses
  try {
    businesses = await getDelegatedBusinesses(request)
  } catch (error) {
    return recipientApiError(request, h, error, {
      returnUrl: YOUR_ACCESS_PATH,
      logMessage: 'Could not check delegated access',
      unavailableMessage: 'We cannot check your access. Try again later'
    }).takeover()
  }

  return (
    businesses.find((business) => business.id === acting.businessId) ??
    refuse(request, h, acting).takeover()
  )
}

/** Remembers the holding, and records that the user is now working on it. */
function startWorkingOn(request, h, business, { cphNumber }) {
  setActingFor(request, {
    businessId: business.id,
    businessName: businessDisplayName(business),
    cphNumber
  })
  auditActing(request, {
    outcome: 'allowed',
    businessId: business.id,
    cphNumber
  })

  return h.redirect(HOLDING_PATH)
}

function chooseHoldingView(request, h, { error = null } = {}) {
  const { business } = request.pre
  const heading = 'Which holding are you working on?'
  const selected = getActingFor(request)?.cphNumber

  return h
    .view('acting/choose-holding', {
      pageTitle: `${error ? 'Error: ' : ''}${heading}`,
      heading,
      backUrl: YOUR_ACCESS_PATH,
      businessName: businessDisplayName(business),
      error,
      errorList: error ? [{ text: error, href: '#holding' }] : [],
      items: business.holdings.map((holding) => ({
        value: holding.cphNumber,
        text: holding.name
          ? `${holding.name} (${holding.cphNumber})`
          : holding.cphNumber,
        checked: holding.cphNumber === selected
      }))
    })
    .code(error ? statusCodes.badRequest : statusCodes.ok)
}

/** GET /choose-holding: skipped when there's only one to choose. */
export function chooseHoldingController(request, h) {
  const { business } = request.pre

  return business.holdings.length === 1
    ? startWorkingOn(request, h, business, business.holdings[0])
    : chooseHoldingView(request, h)
}

/** POST /choose-holding */
export function chooseHoldingPostController(request, h) {
  const { business } = request.pre
  const cphNumber = request.payload?.holding

  if (typeof cphNumber !== 'string' || !CPH_PATTERN.test(cphNumber)) {
    return chooseHoldingView(request, h, {
      error: 'Select the holding you are working on'
    })
  }

  const holding = business.holdings.find((item) => item.cphNumber === cphNumber)

  return holding
    ? startWorkingOn(request, h, business, holding)
    : refuse(request, h, { businessId: business.id, cphNumber })
}

/** The holding's address, or null if KRDS can't give it. */
async function getAddress(request, cphNumber) {
  try {
    return (await getKrdsClient().getHoldingDetail(cphNumber)).address
  } catch (error) {
    request.logger.warn(
      { status: Number.isInteger(error.status) ? error.status : null },
      'Could not get the holding address from KRDS'
    )
    return null
  }
}

/** GET /holding: the holding the delegate is working on, and for whom. */
export async function holdingController(request, h) {
  const { business } = request.pre
  const { cphNumber } = getActingFor(request)

  if (!cphNumber) {
    return h.redirect(CHOOSE_HOLDING_PATH)
  }

  const holding = business.holdings.find((item) => item.cphNumber === cphNumber)

  if (!holding) {
    return refuse(request, h, { businessId: business.id, cphNumber })
  }

  return h.view('acting/holding', {
    pageTitle: holdingName(holding),
    heading: holdingName(holding),
    businessName: businessDisplayName(business),
    cphNumber,
    address: await getAddress(request, cphNumber),
    canChangeHolding: business.holdings.length > 1
  })
}
