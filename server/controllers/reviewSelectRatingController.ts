import { RequestHandler } from 'express'
import { Conflict, NotFound } from 'http-errors'
import type { Services } from '../services'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'
import { currentAnswers } from './reviewQuestionController'

type Dependencies = Pick<Services, 'csraService'>
type Rating = 'HIGH_GENERAL' | 'HIGH_SPECIFIC' | 'STANDARD'
const ratings: Rating[] = ['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD']

function isRating(value: unknown): value is Rating {
  return typeof value === 'string' && ratings.some(rating => rating === value)
}

export default function reviewSelectRatingController({ csraService }: Dependencies) {
  const handler: RequestHandler<{ reviewId: string; rating?: string }> = async (req, res) => {
    const { prisonerNumber } = res.locals.prisoner
    const { reviewId } = req.params
    const review = await csraService.getReviewForEditing(res.locals.user.username, prisonerNumber, reviewId)
    if (!review || review.prisonerNumber !== prisonerNumber) throw NotFound('Review not found')
    if (review.finalResult || review.status !== 'IN_PROGRESS') throw Conflict('Review cannot be edited')
    const refs = referrerStack(req.query.referrer)
    const base = `/prisoner/${prisonerNumber}/review/${reviewId}`
    const evidenceLink = appendReferrers(`${base}/evidence`, refs)
    const cancelLink = appendReferrers(`/prisoner/${prisonerNumber}`, refs)
    const { answers } = currentAnswers(review)
    if (answers.reviewReason !== 'SHORT_TERM_HIGH_RISK_REVIEW' || !answers.evidenceSources.length) {
      res.redirect(evidenceLink)
      return
    }

    const sessionKey = `${prisonerNumber}:${reviewId}`
    if (req.params.rating) {
      if (!isRating(req.params.rating)) throw NotFound('Rating not found')
      res.render('pages/reviewRatingPending', {
        title: 'Confirm CSRA rating',
        rating: req.params.rating,
        backLink: appendReferrers(`${base}/select-rating`, refs),
        cancelLink,
      })
      return
    }

    const submitted = req.body?.selectedRating
    if (req.method === 'POST' && isRating(submitted)) {
      req.session.reviewSelectedRatings = { ...req.session.reviewSelectedRatings, [sessionKey]: submitted }
      res.redirect(appendReferrers(`${base}/confirm-rating/${submitted}`, refs))
      return
    }
    const selectedRating = req.method === 'POST' ? submitted : req.session.reviewSelectedRatings?.[sessionKey]
    const validationErrors = req.method === 'POST' ? { selectedRating: { text: 'Select a CSRA rating' } } : undefined
    const csra = await csraService.getCurrentRating(res.locals.user.username, prisonerNumber)
    res.render('pages/csraSelectRating', {
      isReview: true,
      csra,
      selectedRating,
      validationErrors,
      backLink: evidenceLink,
      cancelLink,
      referrers: refs,
    })
  }
  return handler
}
