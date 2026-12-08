import { defraIdClaims } from '#/test-helpers/fake-oidc-provider.js'
import { parseRelationship, parseRole, toDefraIdUser } from './claims.js'

describe('#parseRelationship', () => {
  test('Should read the six Defra ID relationship fields', () => {
    expect(parseRelationship('rel-1:org-1:Fairfield Farm:0:Agent:1')).toEqual({
      relationshipId: 'rel-1',
      organisationId: 'org-1',
      organisationName: 'Fairfield Farm',
      organisationLoa: '0',
      relationship: 'Agent',
      relationshipLoa: '1'
    })
  })

  test('Should keep colons that are part of the organisation name', () => {
    expect(
      parseRelationship('rel-1:org-1:Farm: North Field:0:Employee:0')
        .organisationName
    ).toBe('Farm: North Field')
  })

  test.each([undefined, null, 42, '', 'too:few:parts'])(
    'Should ignore %s',
    (value) => {
      expect(parseRelationship(value)).toBeNull()
    }
  )
})

describe('#parseRole', () => {
  test('Should read the relationship id, role name and status', () => {
    expect(parseRole('rel-1:Keeper:3')).toEqual({
      relationshipId: 'rel-1',
      roleName: 'Keeper',
      roleStatus: '3'
    })
  })

  test('Should ignore malformed roles', () => {
    expect(parseRole('rel-1')).toBeNull()
  })
})

describe('#toDefraIdUser', () => {
  test.each([
    [{ phone_number: '+44 7700 900123' }, '+44 7700 900123'],
    [{ phoneNumber: '07700 900456' }, ''],
    [
      { phone_number: ' 07700 900123 ', phoneNumber: '07700 900456' },
      '07700 900123'
    ],
    [{ phone_number: ' ', phoneNumber: '07700 900456' }, ''],
    [{}, ''],
    [{ phone_number: null, phoneNumber: undefined }, ''],
    [{ phone_number: 7700900123, phoneNumber: { number: '07700 900123' } }, '']
  ])('maps optional phone claims safely (%j)', (claims, expected) => {
    expect(toDefraIdUser({ sub: 'user', ...claims }).phoneNumber).toBe(expected)
  })

  test('Should support standard OIDC names and a B2C email list', () => {
    expect(
      toDefraIdUser({
        sub: 'real-user',
        given_name: 'Ivy',
        family_name: 'Individual',
        emails: ['individual@example.com']
      })
    ).toMatchObject({
      id: 'real-user',
      firstName: 'Ivy',
      lastName: 'Individual',
      displayName: 'Ivy Individual',
      email: 'individual@example.com',
      relationships: []
    })
  })

  test('Should prefer existing Defra claims and fall back to a display name', () => {
    expect(
      toDefraIdUser({
        sub: 'user',
        firstName: 'Ada',
        given_name: 'Other',
        email: 'ada@example.com',
        emails: ['other@example.com']
      })
    ).toMatchObject({ firstName: 'Ada', email: 'ada@example.com' })
    expect(toDefraIdUser({ sub: 'user', name: 'Ada Agent' }).displayName).toBe(
      'Ada Agent'
    )
  })

  test('Should ignore malformed optional claims', () => {
    expect(
      toDefraIdUser({ sub: 'user', given_name: {}, emails: [null, 42] })
    ).toMatchObject({ email: '', displayName: '', relationships: [] })
  })

  test('Should map Defra ID claims to the user', () => {
    expect(toDefraIdUser(defraIdClaims)).toEqual({
      id: defraIdClaims.sub,
      contactId: defraIdClaims.contactId,
      email: 'agent@example.com',
      phoneNumber: '',
      firstName: 'Ada',
      lastName: 'Agent',
      displayName: 'Ada Agent',
      serviceId: defraIdClaims.serviceId,
      loa: '1',
      aal: '1',
      currentRelationshipId: 'rel-2',
      relationships: [
        {
          relationshipId: 'rel-1',
          organisationId: 'org-1',
          organisationName: 'Fairfield Farm',
          organisationLoa: '0',
          relationship: 'Agent',
          relationshipLoa: '0',
          current: false,
          roles: [{ roleName: 'Agent', roleStatus: '3' }]
        },
        {
          relationshipId: 'rel-2',
          organisationId: 'org-2',
          organisationName: 'Hillside Holdings Ltd',
          organisationLoa: '0',
          relationship: 'Agent',
          relationshipLoa: '0',
          current: true,
          roles: [{ roleName: 'Agent', roleStatus: '3' }]
        }
      ]
    })
  })

  test('Should cope with a user who has no relationships', () => {
    const user = toDefraIdUser({ sub: 'user-1', email: 'a@b.test' })

    expect(user.relationships).toEqual([])
    expect(user.currentRelationshipId).toBeNull()
    expect(user.displayName).toBe('')
  })
})
