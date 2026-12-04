import { Router } from 'express'
import type { Services } from '../services'
import permissionGuard from '../middleware/permissionGuard'
import reviewQuestionController from '../controllers/reviewQuestionController'
import { reviewSteps } from '../lib/transactionFlow/reviewConfig'
import reviewSelectRatingController from '../controllers/reviewSelectRatingController'
import interimJourneyGuard from '../controllers/reviewInterimJourney'
import { showMdtQuestion, showMdtReviewed, submitMdtQuestion } from '../controllers/reviewMdtController'
import showInterimRating from '../controllers/reviewInterimRatingController'
import reviewInterimConfirmController from '../controllers/reviewInterimConfirmController'
import showInterimConfirmed from '../controllers/reviewInterimConfirmedController'
import ReviewConfirmRatingController from '../controllers/reviewConfirmRatingController'

export default function reviewRouter(
  services: Pick<
    Services,
    'changeSomeonesCellService' | 'csraService' | 'manageUsersService' | 'prisonApiService' | 'warrantsService'
  >,
): Router {
  const router = Router({ mergeParams: true })

  router.use(permissionGuard('edit_review'))
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    res.locals.revalidateOnHistoryRestore = true
    next()
  })

  const review = reviewQuestionController(services)
  const selectRating = reviewSelectRatingController(services)
  const confirmRating = new ReviewConfirmRatingController(services).requestHandler()
  router.get('/:reviewId/select-rating', selectRating)
  router.post('/:reviewId/select-rating', selectRating)

  const mdtQuestionGuard = interimJourneyGuard(services)
  router.get('/multidisciplinary-team-review', mdtQuestionGuard, showMdtQuestion)
  router.post('/multidisciplinary-team-review', mdtQuestionGuard, submitMdtQuestion)
  router.get('/mdt-review-unavailable', interimJourneyGuard(services, { requiresMdtAnswer: 'YES' }), showMdtReviewed)
  router.get('/interim-rating', interimJourneyGuard(services, { requiresMdtAnswer: 'NO' }), showInterimRating)
  const confirmInterim = reviewInterimConfirmController(services)
  const confirmInterimGuard = interimJourneyGuard(services, { requiresMdtAnswer: 'NO', allowsStartedReview: true })
  router.get('/confirm-interim-rating', confirmInterimGuard, confirmInterim.show)
  router.post('/confirm-interim-rating', confirmInterimGuard, confirmInterim.submit)
  router.get('/interim-rating-confirmed', showInterimConfirmed)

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
