import { type RequestHandler } from 'express'

import type { Services } from '../services'
import { populateUserDisplayNames } from '../utils/populateUserDisplayNames'
import { isInTransit } from '../utils/prisonerLocation'
import canCancelReview from '../utils/canCancelReview'
import { clearInterimJourney, journeySessionKey } from './reviewInterimJourney'

type Dependencies = Pick<Services, 'csraService' | 'manageUsersService'>

export default class PrisonerCsraController {
  constructor(private readonly dependencies: Dependencies) {}

  index: RequestHandler<{ prisonerNumber: string }> = async (req, res) => {
    const { csraService, manageUsersService } = this.dependencies
    const { prisonerNumber } = req.params
    const { username } = res.locals.user
    const { prisoner } = res.locals
    delete req.session.reviewReasons?.[prisonerNumber]
    clearInterimJourney(req, prisonerNumber)

    const csra = await csraService.getCurrentRating(username, prisonerNumber)
    let canCancel = false
    // Cancelling out of a saved review's MDT or interim pages discards what was entered there.
    if (csra.inProgress?.type === 'CSRA_REVIEW') {
      clearInterimJourney(req, journeySessionKey(prisonerNumber, csra.inProgress.reviewId))
      if (res.locals.canAccess?.('edit_review')) {
        const review = await csraService.getReviewForEditing(username, prisonerNumber, csra.inProgress.reviewId)
        canCancel = canCancelReview(review)
      }
    }

    if (csra.inProgress) {
      await populateUserDisplayNames(res.locals, manageUsersService, res.locals.user.username, [
        csra.inProgress.startedBy,
      ])
    }

    const success = req.flash('success')
    if (success?.length) {
      res.locals.banner = {
        success: success[0],
      }
    }

    return res.render('pages/prisonerCsra', {
      prisoner,
      csra,
      canCancelReview: canCancel,
      prisonerNumber,
      canStart: !isInTransit(prisoner),
      banner: res.locals.banner,
    })
  }
}
