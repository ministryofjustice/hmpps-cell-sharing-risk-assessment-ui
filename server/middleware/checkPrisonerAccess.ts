import type { RequestHandler } from 'express'
import createError from 'http-errors'

import type PrisonerSearchService from '../services/prisonerSearchService'
import type ManageUsersService from '../services/manageUsersService'
import { isPrisonerNumber } from '../utils/utils'
import { Role } from '../utils/roles'
import { IN_TRANSIT, RELEASED, responsiblePrisonId } from '../utils/prisonerLocation'
import asyncMiddleware from './asyncMiddleware'

/**
 * Guards the prisoner CSRA pages. A signed-in user may only view a prisoner when:
 *  - the prisoner is currently in one of the user's caseloads, OR
 *  - the user has the GLOBAL_SEARCH role (no caseload match required); AND
 *  - if the prisoner is no longer in an establishment (prisonId OUT/TRN or missing), the user
 *    must have the INACTIVE_BOOKINGS role, unless the prisoner is in transit (TRN) from a prison in
 *    one of the user's caseloads.
 *
 * The in-transit exception is there because the sending prison can still work on a CSRA until the
 * prisoner is admitted at the receiving prison, and the API keeps them on its worklists until then.
 *
 * On any denial we return a 404 "Prisoner not found" rather than a 403, so the response does not
 * reveal whether the prisoner exists.
 *
 * The looked-up prisoner is stashed on res.locals.prisoner so the route handlers can reuse it
 * without a second prisoner-search call.
 */
export default function checkPrisonerAccess(
  prisonerSearchService: PrisonerSearchService,
  manageUsersService: ManageUsersService,
): RequestHandler<{ prisonerNumber: string }> {
  return asyncMiddleware(async (req, res, next) => {
    const { prisonerNumber } = req.params
    if (typeof prisonerNumber !== 'string' || !isPrisonerNumber(prisonerNumber)) {
      return next(createError(404, 'Prisoner not found'))
    }

    const { user } = res.locals
    const prisoner = await prisonerSearchService.getPrisoner(user.username, prisonerNumber)
    const roles = user.userRoles ?? []

    const isInCaseloads = async () => {
      const prisonId = responsiblePrisonId(prisoner)
      if (!prisonId) return false
      const { caseloads } = await manageUsersService.getUserCaseloads(user)
      return caseloads.some(caseload => caseload.id === prisonId)
    }

    let allowed: boolean
    if (!prisoner.prisonId || prisoner.prisonId === RELEASED) {
      allowed = roles.includes(Role.INACTIVE_BOOKINGS)
    } else if (prisoner.prisonId === IN_TRANSIT) {
      allowed = roles.includes(Role.INACTIVE_BOOKINGS) || (await isInCaseloads())
    } else {
      allowed = roles.includes(Role.GLOBAL_SEARCH) || (await isInCaseloads())
    }

    if (!allowed) {
      return next(createError(404, 'Prisoner not found'))
    }

    res.locals.prisoner = prisoner
    const activeCaseloadId = res.locals.feComponents?.sharedData?.activeCaseLoad?.caseLoadId
    const responsiblePrison = responsiblePrisonId(prisoner)
    res.locals.prisonerInActiveCaseload =
      !!activeCaseloadId &&
      !!responsiblePrison &&
      responsiblePrison !== RELEASED &&
      responsiblePrison !== IN_TRANSIT &&
      activeCaseloadId === responsiblePrison
    return next()
  })
}
