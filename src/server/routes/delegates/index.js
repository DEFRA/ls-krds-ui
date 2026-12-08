import {
  cannotAppointController,
  checkController,
  checkPostController,
  chooseHoldingsController,
  chooseHoldingsPostController,
  detailsController,
  detailsPostController,
  holdingsController,
  holdingsPostController,
  requireBusiness,
  roleController,
  rolePostController,
  sentController
} from './controller.js'
import { peopleController } from './people.js'
import {
  CANNOT_APPOINT_PATH,
  CHECK_PATH,
  CHOOSE_HOLDINGS_PATH,
  DETAILS_PATH,
  HOLDINGS_PATH,
  PEOPLE_PATH,
  ROLE_PATH,
  SENT_PATH
} from './paths.js'

const route = (method, path, handler) => ({
  method,
  path,
  options: { pre: [{ method: requireBusiness, assign: 'business' }] },
  handler
})

/**
 * A CPH holder appoints a delegate on some of their holdings (LKPR-394,
 * US-KA-03). All need the user signed in and working for a business.
 * These routes are registered in src/server/plugins/router.js.
 */
export const delegates = {
  plugin: {
    name: 'delegates',
    register(server) {
      server.route([
        route('GET', PEOPLE_PATH, peopleController),
        route('GET', ROLE_PATH, roleController),
        route('POST', ROLE_PATH, rolePostController),
        route('GET', DETAILS_PATH, detailsController),
        route('POST', DETAILS_PATH, detailsPostController),
        route('GET', CANNOT_APPOINT_PATH, cannotAppointController),
        route('GET', HOLDINGS_PATH, holdingsController),
        route('POST', HOLDINGS_PATH, holdingsPostController),
        route('GET', CHOOSE_HOLDINGS_PATH, chooseHoldingsController),
        route('POST', CHOOSE_HOLDINGS_PATH, chooseHoldingsPostController),
        route('GET', CHECK_PATH, checkController),
        route('POST', CHECK_PATH, checkPostController),
        route('GET', SENT_PATH, sentController)
      ])
    }
  }
}
