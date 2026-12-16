import {
  chooseHoldingController,
  chooseHoldingPostController,
  holdingController,
  requireDelegatedBusiness
} from './controller.js'
import { CHOOSE_HOLDING_PATH, HOLDING_PATH } from './paths.js'

const route = (method, path, handler) => ({
  method,
  path,
  options: {
    pre: [{ method: requireDelegatedBusiness, assign: 'business' }]
  },
  handler
})

/**
 * A delegate works on a holding for a keeper who gave them access (LKPR-396,
 * US-DEL-01). The business is chosen at /choose-business.
 * These routes are registered in src/server/plugins/router.js.
 */
export const acting = {
  plugin: {
    name: 'acting',
    register(server) {
      server.route([
        route('GET', CHOOSE_HOLDING_PATH, chooseHoldingController),
        route('POST', CHOOSE_HOLDING_PATH, chooseHoldingPostController),
        route('GET', HOLDING_PATH, holdingController)
      ])
    }
  }
}
