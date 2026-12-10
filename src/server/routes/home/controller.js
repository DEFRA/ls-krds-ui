import { BUSINESS_PATH } from '#/server/routes/access/paths.js'

/**
 * GET /: the start page, as in the prototype, for visitors who aren't signed
 * in. Start now signs them in, which lands a CPH holder on their business
 * overview. Someone already signed in goes straight to the overview.
 */
export const homeController = {
  options: { auth: { mode: 'try' } },
  handler(request, h) {
    if (request.auth.isAuthenticated) {
      const account = request.auth.credentials.krdsAccount
      if (account?.hasDelegatedAccess && !account.cphHolderHoldings.length) {
        return h.redirect('/my-holdings')
      }
      return h.redirect(BUSINESS_PATH)
    }

    return h.view('home/index', {
      pageTitle: 'Start'
    })
  }
}
