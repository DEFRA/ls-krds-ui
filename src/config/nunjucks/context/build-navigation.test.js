import { buildNavigation } from './build-navigation.js'

describe('#buildNavigation', () => {
  test.each([
    ['/people', true],
    ['/people/add/role', true],
    ['/your-access', true],
    ['/business', false]
  ])('Should say if %s is in Manage access', (path, current) => {
    const request = {
      path,
      auth: {
        isAuthenticated: true,
        credentials: {
          krdsAccount: { businesses: [{ id: 'C1' }] }
        }
      }
    }
    expect(
      buildNavigation(request).find(({ href }) => href === '/people').current
    ).toBe(current)
  })

  test.each([
    ['/your-access', [], true],
    ['/choose-holding', [], true],
    ['/holding', [], true],
    ['/choose-business', [], true],
    ['/profile', [], false]
  ])(
    'Should say if %s is in Your access, administering %j',
    (path, businesses, current) => {
      const request = {
        path,
        auth: {
          isAuthenticated: true,
          credentials: {
            krdsAccount: { businesses, hasDelegatedAccess: true }
          }
        }
      }
      expect(
        buildNavigation(request).find(({ href }) => href === '/your-access')
          .current
      ).toBe(current)
    }
  )

  test('Should show nothing before sign-in', () => {
    expect(buildNavigation({ path: '/' })).toEqual([])
    expect(buildNavigation(undefined)).toEqual([])
  })

  test('Should offer the profile and sign out to a signed-in user', () => {
    expect(
      buildNavigation({ path: '/profile', auth: { isAuthenticated: true } })
    ).toEqual([
      {
        current: false,
        text: 'Your access',
        href: '/your-access'
      },
      {
        current: true,
        text: 'Your profile',
        href: '/profile'
      },
      {
        current: false,
        text: 'Sign out',
        href: '/signout'
      }
    ])
  })

  test('Should offer Manage access to a keeper administrator with no CPHs', () => {
    const items = buildNavigation({
      path: '/people',
      auth: {
        isAuthenticated: true,
        credentials: {
          krdsAccount: {
            cphHolderHoldings: [],
            businesses: [{ id: 'C1', role: 'keeper-administrator' }]
          }
        }
      }
    })

    expect(items.map(({ href }) => href)).toEqual([
      '/business',
      '/people',
      '/profile',
      '/signout'
    ])
  })

  test('Should offer the business overview to a CPH holder', () => {
    expect(
      buildNavigation({
        path: '/choose-business',
        auth: {
          isAuthenticated: true,
          credentials: {
            krdsAccount: { businesses: [{ id: 'C1' }] }
          }
        }
      })
    ).toEqual([
      {
        current: true,
        text: 'Business overview',
        href: '/business'
      },
      {
        current: false,
        text: 'Manage access',
        href: '/people'
      },
      {
        current: false,
        text: 'Your profile',
        href: '/profile'
      },
      {
        current: false,
        text: 'Sign out',
        href: '/signout'
      }
    ])
  })

  test('Should put Your access under Manage access for an administrator', () => {
    const items = buildNavigation({
      path: '/your-access',
      auth: {
        isAuthenticated: true,
        credentials: { krdsAccount: { businesses: [{ id: 'C1' }] } }
      }
    })
    expect(items.map(({ href }) => href)).not.toContain('/your-access')
  })
})
