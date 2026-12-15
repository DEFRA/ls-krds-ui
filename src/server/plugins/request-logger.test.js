import Hapi from '@hapi/hapi'
import { requestLogger } from './request-logger.js'
import { getAuthDiagnostic } from '../common/helpers/auth/diagnostics.js'

describe('authentication request logging', () => {
  test('does not log callback queries, cookies or redirect tokens', async () => {
    const lines = []
    const server = Hapi.server()
    await server.register({
      plugin: requestLogger.plugin,
      options: {
        ...requestLogger.options,
        enabled: true,
        transport: undefined,
        stream: { write: (line) => lines.push(line) }
      }
    })
    server.route({
      method: 'GET',
      path: '/sso',
      handler(request, h) {
        const error = Object.assign(
          new Error('PRIVATE_TOKEN private@example.com'),
          {
            category: 'token_verification',
            code: 'ERR_JWT_CLAIM_VALIDATION_FAILED',
            payload: { email: 'private@example.com' }
          }
        )
        request.logger.error(
          { stage: 'token_verification', ...getAuthDiagnostic(error) },
          'Defra ID sign-in failed'
        )
        return h.redirect(
          'https://identity.example/logout?id_token_hint=PRIVATE_TOKEN'
        )
      }
    })
    await server.initialize()
    try {
      await server.inject({
        url: '/sso?code=PRIVATE_CODE&error_description=private@example.com',
        headers: {
          authorization: 'Bearer PRIVATE_ACCESS_TOKEN',
          'x-defra-id-token': 'PRIVATE_IDENTITY_TOKEN',
          cookie: 'krdsSession=PRIVATE_COOKIE'
        }
      })
      const output = lines.join('')
      expect(output).toContain('/sso')
      expect(output).toContain('Defra ID sign-in failed')
      expect(output).toContain('ERR_JWT_CLAIM_VALIDATION_FAILED')
      for (const value of [
        'PRIVATE_CODE',
        'private@example.com',
        'PRIVATE_TOKEN',
        'PRIVATE_ACCESS_TOKEN',
        'PRIVATE_IDENTITY_TOKEN',
        'PRIVATE_COOKIE'
      ]) {
        expect(output).not.toContain(value)
      }
    } finally {
      await server.stop()
    }
  })
})
