import { buildNavigation } from './build-navigation.js'

describe('#buildNavigation', () => {
  test.each([
    ['/people', true],
    ['/people/add/role', true],
    ['/business', false]
  ])('Should say if %s is in Manage access', (path, current) => {
    const request = {
      path,
      auth: {
        isAuthenticated: true,
        credentials: {
          krdsAccount: { cphHolderHoldings: [{ cphNumber: '1/1/1' }] }
        }
      }
    }
    expect(
      buildNavigation(request).find(({ href }) => href === '/people').current
    ).toBe(current)
  })

  test('Should show nothing before sign-in', () => {
    expect(buildNavigation({ path: '/' })).toEqual([])
    expect(buildNavigation(undefined)).toEqual([])
  })

  test('Should offer the profile and sign out to a signed-in user', () => {
    expect(
      buildNavigation({ path: '/profile', auth: { isAuthenticated: true } })
    ).toEqual([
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

  test('Should offer the business overview to a CPH holder', () => {
    expect(
      buildNavigation({
        path: '/choose-business',
        auth: {
          isAuthenticated: true,
          credentials: {
            krdsAccount: { cphHolderHoldings: [{ cphNumber: '1/1/1' }] }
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
})
