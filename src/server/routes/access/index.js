import { accessConfirmedController, noAccessController } from './controller.js'
import { ACCESS_CONFIRMED_PATH, NO_ACCESS_PATH } from './paths.js'

/**
 * The pages a user lands on after sign-in, depending on whether their email
 * matched a CPH holder record (US-EXT-01). Both need the user signed in.
 * These routes are registered in src/server/plugins/router.js.
 */
export const access = {
  plugin: {
    name: 'access',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: ACCESS_CONFIRMED_PATH,
          ...accessConfirmedController
        },
        { method: 'GET', path: NO_ACCESS_PATH, ...noAccessController }
      ])
    }
  }
}
