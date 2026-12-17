import { Router } from 'express'
import type { Services } from '../services'
import permissionGuard from '../middleware/permissionGuard'
import preventStartInTransit from '../middleware/preventStartInTransit'
import requirePrisonerInActiveCaseload from '../middleware/requirePrisonerInActiveCaseload'
import reviewQuestionController from '../controllers/reviewQuestionController'
import { reviewSteps } from '../lib/transactionFlow/reviewConfig'
import reviewSelectRatingController from '../controllers/reviewSelectRatingController'
import interimJourneyGuard from '../controllers/reviewInterimJourney'
import {
  redirectToEvidence,
  savedReviewMdtQuestion,
  showMdtQuestion,
  submitMdtQuestion,
} from '../controllers/reviewMdtController'
import showInterimRating from '../controllers/reviewInterimRatingController'
import reviewInterimConfirmController from '../controllers/reviewInterimConfirmController'
import showInterimConfirmed from '../controllers/reviewInterimConfirmedController'
import ReviewConfirmRatingController from '../controllers/reviewConfirmRatingController'
import reviewCheckAnswersController from '../controllers/reviewCheckAnswersController'
import reviewConfirmCancellationController from '../controllers/reviewConfirmCancellationController'
import reviewCancelledController from '../controllers/reviewCancelledController'

export default function reviewRouter(
  services: Pick<
    Services,
    'changeSomeonesCellService' | 'csraService' | 'manageUsersService' | 'prisonApiService' | 'warrantsService'
  >,
): Router {
  const router = Router({ mergeParams: true })

  router.use(requirePrisonerInActiveCaseload, permissionGuard('edit_review'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    res.locals.revalidateOnHistoryRestore = true
    next()
  })

  // The pages used before a review is saved. Those for a saved review start with its ID, so are not affected.
  router.use(
    [
      '/reason',
      '/multidisciplinary-team-review',
      '/mdt-review-unavailable',
      '/evidence',
      '/interim-rating',
      '/confirm-interim-rating',
    ],
    preventStartInTransit,
  )

  const review = reviewQuestionController(services)
  const selectRating = reviewSelectRatingController(services)
  const confirmRating = new ReviewConfirmRatingController(services).requestHandler()
  router.get('/:reviewId/select-rating', selectRating)
  router.post('/:reviewId/select-rating', selectRating)
  router.get('/:reviewId/check-answers', reviewCheckAnswersController(services))

  const confirmCancellation = reviewConfirmCancellationController(services)
  router.get('/:reviewId/confirm-cancellation', confirmCancellation)
  router.post('/:reviewId/confirm-cancellation', confirmCancellation)
  router.get('/cancelled', reviewCancelledController)

  const mdtQuestionGuard = interimJourneyGuard(services)
  router.get('/multidisciplinary-team-review', mdtQuestionGuard, showMdtQuestion)
  router.post('/multidisciplinary-team-review', mdtQuestionGuard, submitMdtQuestion)
  router.get('/mdt-review-unavailable', interimJourneyGuard(services, { requiresMdtAnswer: 'YES' }), redirectToEvidence)
  router.get('/interim-rating', interimJourneyGuard(services, { requiresMdtAnswer: 'NO' }), showInterimRating)
  const confirmInterim = reviewInterimConfirmController(services)
  const confirmInterimGuard = interimJourneyGuard(services, { requiresMdtAnswer: 'NO', allowsStartedReview: true })
  router.get('/confirm-interim-rating', confirmInterimGuard, confirmInterim.show)
  router.post('/confirm-interim-rating', confirmInterimGuard, confirmInterim.submit)
  router.get('/interim-rating-confirmed', showInterimConfirmed)

  // The same MDT and interim pages for a review already saved from its evidence page, when the user goes back
  // and changes the MDT answer. The review ID comes from the URL rather than the session.
  const savedMdtQuestion = savedReviewMdtQuestion(services)
  router.get('/:reviewId/multidisciplinary-team-review', savedMdtQuestion.show)
  router.post('/:reviewId/multidisciplinary-team-review', savedMdtQuestion.submit)
  router.get('/:reviewId/interim-rating', interimJourneyGuard(services, { requiresMdtAnswer: 'NO' }), showInterimRating)
  router.get('/:reviewId/confirm-interim-rating', confirmInterimGuard, confirmInterim.show)
  router.post('/:reviewId/confirm-interim-rating', confirmInterimGuard, confirmInterim.submit)
  router.get('/:reviewId/interim-rating-confirmed', showInterimConfirmed)

  router.get('/:reviewId/confirm-rating/:rating', confirmRating)
  router.post('/:reviewId/confirm-rating/:rating', confirmRating)
  reviewSteps.forEach(({ path, persistence }) => {
    const handler = review.question(path)
    if (persistence !== 'update' && path !== 'multidisciplinary-team-review') {
      router.get(`/${path}`, handler)
      if (persistence !== 'pending') router.post(`/${path}`, handler)
    }
    router.get(`/:reviewId/${path}`, handler)
    if (persistence !== 'pending') router.post(`/:reviewId/${path}`, handler)
  })
  router.get('/:reviewId', review.overview)

  return router
}
