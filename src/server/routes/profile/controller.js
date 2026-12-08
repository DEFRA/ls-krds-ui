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
 * Shows the signed-in user's details from verified identity claims, and the
 * holdings they are the CPH holder for according to SAM, via KRDS.
 */
export const profileController = {
  handler(request, h) {
    const { user, krdsAccount } = request.auth.credentials

    return h.view('profile/index', {
      pageTitle: 'Your profile',
      heading: 'Your profile',
      user,
      cphHolderChecked: Boolean(krdsAccount),
      cphHolderRows: (krdsAccount?.cphHolderHoldings ?? []).map(toCphHolderRow)
    })
  }
}
