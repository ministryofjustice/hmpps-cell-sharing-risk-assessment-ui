import type { RequestHandler } from 'express'
import createError from 'http-errors'

import type PrisonerSearchService from '../services/prisonerSearchService'
import type ManageUsersService from '../services/manageUsersService'
import { isPrisonerNumber } from '../utils/utils'
import { Role } from '../utils/roles'
import { RELEASED, responsiblePrisonId } from '../utils/prisonerLocation'
import asyncMiddleware from './asyncMiddleware'

/**
 * Guards the prisoner CSRA pages. A signed-in user may only view a prisoner when:
 *  - if the prisoner is in an establishment (including in transit, attributed to the sending prison),
 *    they are in one of the user's caseloads, OR the user has the GLOBAL_SEARCH role; or
 *  - if the prisoner is released or has no prisonId, the user has the INACTIVE_BOOKINGS role.
 *
 * On any denial we return a 404 "Prisoner not found" rather than a 403, so the response does not
 * reveal whether the prisoner exists.
 *
 * The looked-up prisoner is stashed on res.locals.prisoner so the route handlers can reuse it
 * without a second prisoner-search call. The middleware also sets prisonerInActiveCaseload for
 * routes that require the user's active caseload.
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
      activeCaseloadId === responsiblePrison
    return next()
  })
}
