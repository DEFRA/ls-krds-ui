import { buildNavigation } from './build-navigation.js'

function mockRequest(options) {
  return { ...options }
}

const signInItem = { text: 'Sign in', href: '/auth/login' }

describe('#buildNavigation', () => {
  test('Should provide expected navigation details', () => {
    expect(
      buildNavigation(mockRequest({ path: '/non-existent-path' }))
    ).toEqual([
      {
        current: false,
        text: 'Home',
        href: '/'
      },
      signInItem
    ])
  })

  test('Should provide expected highlighted navigation details', () => {
    expect(buildNavigation(mockRequest({ path: '/' }))).toEqual([
      {
        current: true,
        text: 'Home',
        href: '/'
      },
      signInItem
    ])
  })

  test('Should offer the profile and sign out to a signed-in user', () => {
    expect(
      buildNavigation(
        mockRequest({ path: '/profile', auth: { isAuthenticated: true } })
      )
    ).toEqual([
      {
        current: false,
        text: 'Home',
        href: '/'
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

  test('Should offer the business overview to a CPH holder', () => {
    expect(
      buildNavigation(
        mockRequest({
          path: '/choose-business',
          auth: {
            isAuthenticated: true,
            credentials: {
              krdsAccount: { cphHolderHoldings: [{ cphNumber: '1/1/1' }] }
            }
          }
        })
      )
    ).toContainEqual({
      current: true,
      text: 'Business overview',
      href: '/business'
    })
  })
})
