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
import { manageController, withdrawController } from './manage.js'
import {
  changeRolesController,
  changeRolesPostController,
  confirmRoleController,
  confirmRolePostController,
  personController,
  personRoleController,
  personRolePostController,
  requirePerson
} from './person.js'
import {
  CANNOT_APPOINT_PATH,
  CHANGE_ROLES_PATH,
  CHECK_PATH,
  CHOOSE_HOLDINGS_PATH,
  CONFIRM_ROLE_PATH,
  DETAILS_PATH,
  HOLDINGS_PATH,
  PEOPLE_PATH,
  PERSON_PATH,
  PERSON_ROLE_PATH,
  ROLE_PATH,
  SENT_PATH
} from './paths.js'

const route = (method, path, handler) => ({
  method,
  path,
  options: { pre: [{ method: requireBusiness, assign: 'business' }] },
  handler
})

const personRoute = (method, path, handler) => ({
  method,
  path,
  options: {
    pre: [
      { method: requireBusiness, assign: 'business' },
      { method: requirePerson, assign: 'person' }
    ]
  },
  handler
})

/**
 * A CPH holder or keeper administrator appoints people to some of their
 * holdings (LKPR-394, US-KA-03), and changes their role between
 * delegate and keeper administrator (LKPR-433, LKPR-438). All need the user signed in and working for a business.
 * These routes are registered in src/server/plugins/router.js.
 */
export const delegates = {
  plugin: {
    name: 'delegates',
    register(server) {
      server.route([
        route('GET', PEOPLE_PATH, peopleController),
        route('GET', '/people/{id}/manage', manageController),
        route('POST', '/people/{id}/withdraw', withdrawController),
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
        route('GET', SENT_PATH, sentController),
        personRoute('GET', PERSON_PATH, personController),
        personRoute('GET', CHANGE_ROLES_PATH, changeRolesController),
        personRoute('POST', CHANGE_ROLES_PATH, changeRolesPostController),
        personRoute('GET', PERSON_ROLE_PATH, personRoleController),
        personRoute('POST', PERSON_ROLE_PATH, personRolePostController),
        personRoute('GET', CONFIRM_ROLE_PATH, confirmRoleController),
        personRoute('POST', CONFIRM_ROLE_PATH, confirmRolePostController)
      ])
    }
  }
}
