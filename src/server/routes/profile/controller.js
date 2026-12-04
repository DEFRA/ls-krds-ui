import { createHash } from 'node:crypto'

/**
 * Shows the signed-in user's details with an example phone number.
 */
export const profileController = {
  handler(request, h) {
    const { user } = request.auth.credentials

    // Stable for the same identity, using the UK fictional mobile range.
    // This is display-only example data, not a verified contact number.
    const phoneSuffix =
      createHash('sha256').update(user.id).digest().readUInt32BE(0) % 1000

    return h.view('profile/index', {
      pageTitle: 'Your profile',
      heading: 'Your profile',
      user,
      phoneNumber: `07700 900${String(phoneSuffix).padStart(3, '0')}`
    })
  }
}
