import { RequestHandler } from 'express'
import { Conflict, NotFound } from 'http-errors'
import type { Services } from '../services'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'
import { currentAnswers } from './reviewInterimJourney'
import {
  isReadyToCheckAnswers,
  highGeneralAnswers,
  reviewCompletionPath,
  reviewSteps,
} from '../lib/transactionFlow/reviewConfig'
import { findPreviousStep } from '../lib/transactionFlow/stepNavigation'

type Dependencies = Pick<Services, 'csraService'>
type Rating = 'HIGH_GENERAL' | 'HIGH_SPECIFIC' | 'STANDARD'
const ratings: Rating[] = ['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD']

function isRating(value: unknown): value is Rating {
  return typeof value === 'string' && ratings.some(rating => rating === value)
}

export default function reviewSelectRatingController({ csraService }: Dependencies) {
  const handler: RequestHandler<{ reviewId: string }> = async (req, res) => {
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
    if (!answers.reviewReason || !answers.evidenceSources.length) {
      res.redirect(evidenceLink)
      return
    }
    const checkAnswersLink = appendReferrers(`${base}/check-answers`, refs)
    const checksAnswers = reviewCompletionPath(answers) === 'check-answers'
    if (checksAnswers && !isReadyToCheckAnswers(answers)) {
      res.redirect(checkAnswersLink)
      return
    }
    const hasHighGeneralAnswers = highGeneralAnswers(answers).length > 0
    const mandatoryHighGeneral = hasHighGeneralAnswers && answers.reviewReason === 'NEW_OR_ADDITIONAL_INFORMATION'
    const allowedRatings: Rating[] = mandatoryHighGeneral ? ['HIGH_GENERAL'] : ratings

    const sessionKey = `${prisonerNumber}:${reviewId}`
    const submitted = req.body?.selectedRating
    if (req.method === 'POST' && isRating(submitted) && allowedRatings.includes(submitted)) {
      req.session.reviewSelectedRatings = { ...req.session.reviewSelectedRatings, [sessionKey]: submitted }
      res.redirect(appendReferrers(`${base}/confirm-rating/${submitted}`, refs))
      return
    }
    const selectedRating = req.method === 'POST' ? submitted : req.session.reviewSelectedRatings?.[sessionKey]
    const validationErrors = req.method === 'POST' ? { selectedRating: { text: 'Select a CSRA rating' } } : undefined
    const csra = await csraService.getCurrentRating(res.locals.user.username, prisonerNumber)
    const previous = findPreviousStep(
      answers,
      reviewSteps.map(({ step }) => step),
    )
    const backLink = checksAnswers
      ? checkAnswersLink
      : appendReferrers(`${base}/${previous ? reviewSteps[previous.stepId].path : 'evidence'}`, refs)
    res.render('pages/csraSelectRating', {
      isReview: true,
      isShortTermReview: answers.reviewReason === 'SHORT_TERM_HIGH_RISK_REVIEW',
      reviewReason: answers.reviewReason,
      isHighGeneral: hasHighGeneralAnswers,
      assessmentAnswers: answers,
      csra,
      selectedRating,
      validationErrors,
      backLink,
      cancelLink,
      referrers: refs,
    })
  }
  return handler
}
