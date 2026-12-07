import {
  businessDisplayName,
  currentBusiness
} from '#/server/common/helpers/krds/businesses.js'

/**
 * What the "Signed in as" line under the header shows, as in the prototype:
 * "Signed in as Jane Smith for Hillside Farm Ltd (cph holder)". The business
 * and role are left out until the user is working for one.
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

  const business = currentBusiness(request)

  return {
    name: user.displayName || user.email,
    businessName: business ? businessDisplayName(business) : null,
    role: business ? 'cph holder' : null
  }
}
