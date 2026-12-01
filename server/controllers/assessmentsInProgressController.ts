import { type RequestHandler } from 'express'
import type { Services } from '../services'
import logger from '../../logger'
import { populateUserDisplayNames } from '../utils/populateUserDisplayNames'

type Dependencies = Pick<Services, 'csraService' | 'manageUsersService'>

export default class AssessmentsInProgressController {
  constructor(private readonly dependencies: Dependencies) {}

  index: RequestHandler = async (req, res, next) => {
    const { csraService, manageUsersService } = this.dependencies

    try {
      const { assessmentStarted, provisionalRatingEntered } = await csraService.getAssessmentsInProgress(
        res.locals.user.username,
        res.locals.feComponents.sharedData.activeCaseLoad.caseLoadId,
      )

      const usernames = Array.from(
        new Set([
          ...assessmentStarted.map(assessment => assessment.startedBy),
          ...provisionalRatingEntered.map(assessment => assessment.assessedBy),
        ]),
      )

      await populateUserDisplayNames(res.locals, manageUsersService, res.locals.user.username, usernames)

      return res.render('pages/assessmentsInProgress', {
        title: 'Assessments in progress',
        assessmentStarted,
        provisionalRatingEntered,
        canEditAssessments: res.locals.canAccess?.('edit_assessment'),
      })
    } catch (error) {
      logger.error('Error fetching prisoners for assessments-in-progress page', error)
      return next(error)
    }
  }
}
