import { RequestHandler } from 'express'
import { BadRequest, Conflict, NotFound } from 'http-errors'
import type { SanitisedError } from '@ministryofjustice/hmpps-rest-client'
import type { Services } from '../services'
import { appendReferrers, ORIGINS, referrerStack } from '../utils/breadcrumbOrigins'
import canCancelReview from '../utils/canCancelReview'
import { clearInterimJourney, currentAnswers, loadEditableReview, reviewIdParam } from './reviewInterimJourney'
import { reviewSummaryRows } from './reviewCheckAnswersController'

export default function reviewConfirmCancellationController({
  csraService,
}: Pick<Services, 'csraService'>): RequestHandler {
  return async (req, res) => {
    const { prisonerNumber } = res.locals.prisoner
    const reviewId = reviewIdParam(req)
    const review = await loadEditableReview(csraService, res, reviewId)
    if (!canCancelReview(review)) throw Conflict('A review with an interim rating cannot be cancelled')
    const refs = referrerStack(req.query.referrer)
    const overview = appendReferrers(`/prisoner/${prisonerNumber}`, refs)
    let validationErrors

    if (req.method === 'POST') {
      if (req.body?.confirmCancel === 'no') {
        res.redirect(overview)
        return
      }
      if (req.body?.confirmCancel !== 'yes') {
        validationErrors = { confirmCancel: { text: 'Select yes if you want to cancel this review' } }
      } else {
        const prisonId = res.locals.feComponents?.sharedData?.activeCaseLoad?.caseLoadId
        if (!prisonId) throw BadRequest('Active caseload is required to cancel a review')
        try {
          await csraService.cancelCsraReview(res.locals.user.username, prisonerNumber, reviewId, prisonId)
        } catch (error) {
          const { responseStatus, data } = error as SanitisedError<{ errorCode?: string }>
          if (responseStatus === 404) throw NotFound(`No CSRA review found for ID: ${reviewId}`)
          if (responseStatus === 409) throw Conflict(`CSRA review ${reviewId} cannot be cancelled: ${data?.errorCode}`)
          throw error
        }
        const key = `${prisonerNumber}:${reviewId}`
        delete req.session.reviewSelectedRatings?.[key]
        delete req.session.reviewReasons?.[key]
        clearInterimJourney(req, key)
        res.redirect(appendReferrers(`/prisoner/${prisonerNumber}/review/cancelled`, refs))
        return
      }
    }

    res.render('pages/reviewConfirmCancellation', {
      title: 'Confirm cancellation',
      ...reviewSummaryRows(currentAnswers(review).answers),
      backLink: req.query.from === 'reviews-in-progress' ? ORIGINS['reviews-in-progress'].href : overview,
      cancelLink: overview,
      validationErrors,
    })
  }
}
