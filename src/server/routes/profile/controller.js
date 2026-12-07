import { createHash } from 'node:crypto'

/**
 * @param {import('#/server/common/helpers/krds/krds-client.js').CphHolding} holding
 */
function toCphHolderRow(holding) {
  return [
    { text: holding.cphNumber },
    { text: holding.holdingName ?? 'Not recorded' },
    { text: 'CPH holder' }
  ]
}

/**
 * Shows the signed-in user's details with an example phone number, and the
 * holdings they are the CPH holder for according to SAM, via KRDS.
 */
export const profileController = {
  handler(request, h) {
    const { user, krdsAccount } = request.auth.credentials

    // Stable for the same identity, using the UK fictional mobile range.
    // This is display-only example data, not a verified contact number.
    const phoneSuffix =
      createHash('sha256').update(user.id).digest().readUInt32BE(0) % 1000

    return h.view('profile/index', {
      pageTitle: 'Your profile',
      heading: 'Your profile',
      user,
      phoneNumber: `07700 900${String(phoneSuffix).padStart(3, '0')}`,
      cphHolderChecked: Boolean(krdsAccount),
      cphHolderRows: (krdsAccount?.cphHolderHoldings ?? []).map(toCphHolderRow)
    })
  }
}
