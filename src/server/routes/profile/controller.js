/**
 * Shows the signed-in user's details from their verified identity claims.
 */
export const profileController = {
  handler(request, h) {
    const { user } = request.auth.credentials

    return h.view('profile/index', {
      pageTitle: 'Your profile',
      heading: 'Your profile',
      user
    })
  }
}
