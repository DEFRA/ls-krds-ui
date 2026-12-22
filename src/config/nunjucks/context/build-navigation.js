/**
 * The service navigation, as in the prototype: nothing until the user signs
 * in (the start page's Start now does that), then Business overview and
 * Manage access for CPH holders and keeper administrators, whose Your access
 * page is under Manage access, or Your access (LKPR-437) for everyone else,
 * then Your profile and Sign out.
 */
export function buildNavigation(request) {
  if (!request?.auth?.isAuthenticated) {
    return []
  }

  const isAdministrator = Boolean(
    request.auth.credentials?.krdsAccount?.businesses?.length
  )

  return [
    ...(isAdministrator
      ? [
          {
            text: 'Business overview',
            href: '/business',
            current: ['/business', '/choose-business'].includes(request.path)
          },
          {
            text: 'Manage access',
            href: '/people',
            current:
              /^\/people(\/|$)/.test(request.path) ||
              request.path === '/your-access'
          }
        ]
      : [
          {
            text: 'Your access',
            href: '/your-access',
            current: [
              '/your-access',
              '/choose-business',
              '/choose-holding',
              '/holding'
            ].includes(request.path)
          }
        ]),
    {
      text: 'Your profile',
      href: '/profile',
      current: request.path === '/profile'
    },
    {
      text: 'Sign out',
      href: '/signout',
      current: request.path === '/signout'
    }
  ]
}
