import { homeController } from './controller.js'

/**
 * The start page.
 * These routes are registered in src/server/plugins/router.js.
 */
export const home = {
  plugin: {
    name: 'home',
    register(server) {
      server.route([
        {
          method: 'GET',
          path: '/',
          ...homeController
        }
      ])
    }
  }
}
