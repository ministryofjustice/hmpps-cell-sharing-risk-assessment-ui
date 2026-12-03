import { Router } from 'express'
import type { Services } from '../services'
import permissionGuard from '../middleware/permissionGuard'
import reviewQuestionController from '../controllers/reviewQuestionController'
import { reviewSteps } from '../lib/transactionFlow/reviewConfig'
import reviewSelectRatingController from '../controllers/reviewSelectRatingController'
import reviewMdtController from '../controllers/reviewMdtController'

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
  router.get('/:reviewId/select-rating', selectRating)
  router.post('/:reviewId/select-rating', selectRating)
  router.get('/:reviewId/confirm-rating/:rating', selectRating)
  const mdt = reviewMdtController(services)
  router.get('/multidisciplinary-team-review', mdt.question)
  router.post('/multidisciplinary-team-review', mdt.question)
  router.get('/interim-rating', mdt.interim)
  router.get('/confirm-interim-rating', mdt.confirmInterim)
  router.post('/confirm-interim-rating', mdt.confirmInterim)
  router.get('/interim-rating-confirmed', mdt.confirmed)
  router.get('/mdt-review-unavailable', mdt.unavailable)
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
