import {
  adminRoleName,
  businessDisplayName,
  currentBusiness
} from '#/server/common/helpers/krds/businesses.js'
import { getActingFor } from '#/server/routes/acting/acting-for.js'

// These pages are always about a business the user administers, as its CPH
// holder or a keeper administrator.
const OWN_BUSINESS_PAGES = /^\/(business|people|invitation-links)(\/|$)/

/**
 * What the "Signed in as" line under the header shows, as in the prototype:
 * "Signed in as Jane Smith for Hillside Farm Ltd (cph holder)", or the business
 * they chose to work for as a delegate. The business and role are left out
 * until the user is working for one.
 * @param {import('@hapi/hapi').Request} [request]
 * @returns {{ name: string, businessName: string | null, role: string | null } | null}
 */
export function buildSignedIn(request) {
  const user = request?.auth?.isAuthenticated
    ? request.auth.credentials?.user
    : null

  if (!user) {
    return null
  }

  const name = user.displayName || user.email
  const acting = OWN_BUSINESS_PAGES.test(request.path)
    ? null
    : getActingFor(request)

  if (acting?.businessName) {
    return { name, businessName: acting.businessName, role: 'delegate' }
  }

  const business = currentBusiness(request)

  return {
    name,
    businessName: business ? businessDisplayName(business) : null,
    role: business ? adminRoleName(business.role).toLowerCase() : null
  }
}
