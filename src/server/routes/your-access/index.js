import { myHoldingsController, yourAccessController } from './controller.js'
import { MY_HOLDINGS_PATH, YOUR_ACCESS_PATH } from './paths.js'

/**
 * Your access (LKPR-437): the businesses and holdings the signed-in user can
 * work on. Open to anyone signed in, whatever their role.
 * These routes are registered in src/server/plugins/router.js.
 */
export const yourAccess = {
  plugin: {
    name: 'your-access',
    register(server) {
      server.route([
        { method: 'GET', path: YOUR_ACCESS_PATH, ...yourAccessController },
        { method: 'GET', path: MY_HOLDINGS_PATH, ...myHoldingsController }
      ])
    }
  }
}
