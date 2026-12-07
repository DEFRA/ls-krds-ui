export function buildNavigation(request) {
  const isSignedIn = Boolean(request?.auth?.isAuthenticated)
  const isCphHolder = Boolean(
    request?.auth?.credentials?.krdsAccount?.cphHolderHoldings?.length
  )

  return [
    {
      text: 'Home',
      href: '/',
      current: request?.path === '/'
    },
    {
      text: 'About',
      href: '/about',
      current: request?.path === '/about'
    },
    ...(isSignedIn && isCphHolder
      ? [
          {
            text: 'Business overview',
            href: '/business',
            current: ['/business', '/choose-business'].includes(request?.path)
          }
        ]
      : []),
    ...(isSignedIn
      ? [
          {
            text: 'Your profile',
            href: '/profile',
            current: request?.path === '/profile'
          },
          {
            text: 'Sign out',
            href: '/signout',
            current: request?.path === '/signout'
          }
        ]
      : [
          {
            text: 'Sign in',
            href: '/auth/login'
          }
        ])
  ]
}
