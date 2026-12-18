/**
 * The service navigation, as in the prototype: nothing until the user signs
 * in (the start page's Start now does that), then Business overview and
 * Manage access for CPH holders and keeper administrators, Your profile and
 * Sign out.
 */
export function buildNavigation(request) {
  if (!request?.auth?.isAuthenticated) {
    return []
  }

  const isAdministrator = Boolean(
    request.auth.credentials?.krdsAccount?.businesses?.length
  )

  return [
    ...(request.auth.credentials?.krdsAccount?.hasDelegatedAccess
      ? [
          {
            text: 'Your delegated holdings',
            href: '/my-holdings',
            current:
              ['/my-holdings', '/choose-holding', '/holding'].includes(
                request.path
              ) ||
              (!isAdministrator && request.path === '/choose-business')
          }
        ]
      : []),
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
            current: /^\/people(\/|$)/.test(request.path)
          }
        ]
      : []),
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
