import { type RequestHandler } from 'express'
import type { Services } from '../services'
import logger from '../../logger'
import { populateUserDisplayNames } from '../utils/populateUserDisplayNames'

type Dependencies = Pick<Services, 'csraService' | 'manageUsersService'>

export default class ReviewsInProgressController {
  constructor(private readonly dependencies: Dependencies) {}

  index: RequestHandler = async (req, res, next) => {
    const { csraService, manageUsersService } = this.dependencies

    try {
      const { content: reviewsInProgress } = await csraService.getReviewsInProgress(
        res.locals.user.username,
        res.locals.feComponents.sharedData.activeCaseLoad.caseLoadId,
      )

      const usernames = reviewsInProgress.map(review => review.startedBy)

      await populateUserDisplayNames(res.locals, manageUsersService, res.locals.user.username, usernames)

      return res.render('pages/reviewsInProgress', {
        title: 'Reviews in progress',
        reviewsInProgress,
        canEditReviews: res.locals.canAccess?.('edit_review'),
      })
    } catch (error) {
      logger.error('Error fetching prisoners for reviews-in-progress page', error)
      return next(error)
    }
  }
}
