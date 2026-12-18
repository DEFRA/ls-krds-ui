import { buildSignedIn } from './build-signed-in.js'

const user = { displayName: 'Jane Smith', email: 'jane@example.com' }
const business = (id, name) => ({ id, name, holdings: [] })

function request({ businesses, chosen, ...auth } = {}) {
  return {
    auth: {
      isAuthenticated: true,
      credentials: { user, krdsAccount: businesses ? { businesses } : null },
      ...auth
    },
    yar: { get: () => chosen }
  }
}

describe('#buildSignedIn', () => {
  test('Should show nothing to a signed-out visitor', () => {
    expect(buildSignedIn({ auth: { isAuthenticated: false } })).toBeNull()
    expect(buildSignedIn(undefined)).toBeNull()
  })

  test('Should name the user and their business', () => {
    expect(
      buildSignedIn(
        request({ businesses: [business('P1', 'Hillside Farm Ltd')] })
      )
    ).toEqual({
      name: 'Jane Smith',
      businessName: 'Hillside Farm Ltd',
      role: 'cph holder'
    })
  })

  test('Should name a keeper administrator as one', () => {
    expect(
      buildSignedIn(
        request({
          businesses: [
            { ...business('P1', 'Hillside'), role: 'keeper-administrator' }
          ]
        })
      ).role
    ).toBe('keeper administrator')
  })

  test('Should leave out the business until one is chosen', () => {
    const businesses = [business('P1', 'A'), business('P2', 'B')]

    expect(buildSignedIn(request({ businesses }))).toEqual({
      name: 'Jane Smith',
      businessName: null,
      role: null
    })
    expect(
      buildSignedIn(request({ businesses, chosen: 'P2' })).businessName
    ).toBe('B')
  })

  test('Should name only the user when they have no business', () => {
    expect(buildSignedIn(request())).toEqual({
      name: 'Jane Smith',
      businessName: null,
      role: null
    })
  })

  test('Should fall back to the email and the customer number', () => {
    const result = buildSignedIn({
      auth: {
        isAuthenticated: true,
        credentials: {
          user: { displayName: '', email: 'jane@example.com' },
          krdsAccount: { businesses: [business('P1', null)] }
        }
      }
    })

    expect(result).toEqual({
      name: 'jane@example.com',
      businessName: 'Business P1',
      role: 'cph holder'
    })
  })
})
