import { Request, Response } from 'express'
import { BadRequest, NotFound } from 'http-errors'
import type { Services } from '../services'
import { availableReviewReasons } from '../lib/transactionFlow/reviewConfig'
import required from '../lib/transactionFlow/validations/required'
import validDate from '../lib/transactionFlow/validations/validDate'
import futureDate from '../lib/transactionFlow/validations/futureDate'
import { CsraReviewReason } from '../data/csraApiTypes'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'
import { parseUkDate } from '../utils/utils'

type Dependencies = Pick<Services, 'csraService'>
type Page = 'question' | 'interim' | 'unavailable' | 'confirm' | 'confirmed'

const isInterimReason = (reason: unknown): reason is CsraReviewReason =>
  reason === 'NEW_OR_ADDITIONAL_INFORMATION' || reason === 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING'

const dateValidators = [
  required('Enter or select a date'),
  validDate({
    WRONG_FORMAT: 'Enter the date in the correct format, for example, 17/5/2024',
    INCOMPLETE: 'Enter a full date, for example 17/5/2024',
    NON_EXISTENT: 'Enter a real date',
  }),
  futureDate('Select an available date from the calendar'),
]

export default function reviewMdtController({ csraService }: Dependencies) {
  const show = (page: Page) => async (req: Request, res: Response) => {
    const { prisonerNumber } = res.locals.prisoner
    const { prisoner } = res.locals
    const { username } = res.locals.user
    const base = `/prisoner/${prisonerNumber}/review`
    const refs = referrerStack(req.query.referrer)
    const reason = req.session.reviewReasons?.[prisonerNumber]
    const mdtAnswer = req.session.reviewMdtAnswers?.[prisonerNumber]
    let journey = req.session.reviewInterimAnswers?.[prisonerNumber] ?? {}

    if (page === 'confirmed') {
      if (!journey.reviewId || !journey.confirmed) {
        res.redirect(appendReferrers(`${base}/confirm-interim-rating`, refs))
        return
      }
      res.render('pages/reviewInterimConfirmed', {
        title: 'Interim rating confirmed',
        prisoner,
        finishLink: appendReferrers(`/prisoner/${prisonerNumber}`, refs),
      })
      return
    }

    const currentRating = await csraService.getCurrentRating(username, prisonerNumber)
    if (!isInterimReason(reason) || (!journey.reviewId && !availableReviewReasons(currentRating).includes(reason))) {
      res.redirect(appendReferrers(`${base}/reason`, refs))
      return
    }

    if (journey.confirmed) {
      res.redirect(appendReferrers(`${base}/interim-rating-confirmed`, refs))
      return
    }

    if (journey.reviewId && page !== 'confirm') {
      res.redirect(appendReferrers(`${base}/confirm-interim-rating`, refs))
      return
    }

    if (page === 'unavailable' && mdtAnswer !== 'YES') {
      res.redirect(appendReferrers(`${base}/multidisciplinary-team-review`, refs))
      return
    }

    if (page === 'interim' && mdtAnswer !== 'NO') {
      res.redirect(appendReferrers(`${base}/multidisciplinary-team-review`, refs))
      return
    }

    if (page === 'confirm') {
      if (mdtAnswer !== 'NO') {
        res.redirect(appendReferrers(`${base}/multidisciplinary-team-review`, refs))
        return
      }
      if (journey.reviewId) {
        const review = await csraService.getReviewForEditing(username, prisonerNumber, journey.reviewId)
        if (!review || review.prisonerNumber !== prisonerNumber) throw NotFound('Review not found')
        if (review.interimResult) {
          journey = { ...journey, confirmed: true }
          req.session.reviewInterimAnswers = { ...req.session.reviewInterimAnswers, [prisonerNumber]: journey }
          res.redirect(appendReferrers(`${base}/interim-rating-confirmed`, refs))
          return
        }
      }

      let values = {
        interimRatingReason: journey.interimRatingReason ?? '',
        nextReviewDate: journey.nextReviewDate ?? '',
      }
      let validationErrors: Record<string, { text: string }> | undefined

      if (req.method === 'POST') {
        const interimRatingReason = typeof req.body.interimRatingReason === 'string' ? req.body.interimRatingReason : ''
        const nextReviewDate = typeof req.body.nextReviewDate === 'string' ? req.body.nextReviewDate : ''
        journey = { ...journey, interimRatingReason, nextReviewDate }
        req.session.reviewInterimAnswers = { ...req.session.reviewInterimAnswers, [prisonerNumber]: journey }
        values = { interimRatingReason, nextReviewDate }
        const errors: Record<string, { text: string }> = {}

        if (!interimRatingReason.trim()) {
          errors.interimRatingReason = { text: 'Enter a reason for the interim rating' }
        }
        const dateError = dateValidators.map(validator => validator(nextReviewDate)).find(Boolean)
        if (dateError) errors.nextReviewDate = { text: dateError }
        validationErrors = Object.keys(errors).length ? errors : undefined

        if (!validationErrors) {
          const prisonId = res.locals.feComponents?.sharedData?.activeCaseLoad?.caseLoadId
          if (!prisonId) throw BadRequest('Active caseload is required to save a review')

          if (!journey.reviewId) {
            const started = await csraService.startCsraReview(username, prisonerNumber, prisonId)
            journey = { ...journey, reviewId: started.reviewId }
            req.session.reviewInterimAnswers = { ...req.session.reviewInterimAnswers, [prisonerNumber]: journey }
          }

          if (!journey.reviewId) throw new Error('Review was not started')
          await csraService.submitInterimReviewRating(username, prisonerNumber, journey.reviewId, {
            rating: 'HIGH_GENERAL',
            prisonId,
            reviewComment: interimRatingReason.trim(),
            reviewReason: reason,
            mdtReviewed: false,
            nextReviewDate: parseUkDate(nextReviewDate),
          })
          journey = { ...journey, confirmed: true }
          req.session.reviewInterimAnswers = { ...req.session.reviewInterimAnswers, [prisonerNumber]: journey }
          res.redirect(appendReferrers(`${base}/interim-rating-confirmed`, refs))
          return
        }
      }

      res.render('pages/reviewInterimConfirm', {
        title: 'Confirm interim CSRA rating',
        values,
        validationErrors,
        fieldOrder: ['interimRatingReason', 'nextReviewDate'],
        backLink: appendReferrers(`${base}/interim-rating`, refs),
        cancelLink: appendReferrers(`/prisoner/${prisonerNumber}`, refs),
        referrers: refs,
      })
      return
    }

    let validationErrors: Record<string, { text: string }> | undefined
    if (page === 'question' && req.method === 'POST') {
      const selected = req.body.mdtReviewed
      if (selected !== 'YES' && selected !== 'NO') {
        validationErrors = {
          mdtReviewed: { text: "Select yes if a multidisciplinary team has reviewed the prisoner's cell sharing risk" },
        }
      } else {
        req.session.reviewMdtAnswers = { ...req.session.reviewMdtAnswers, [prisonerNumber]: selected }
        if (selected !== 'NO') delete req.session.reviewInterimAnswers?.[prisonerNumber]
        res.redirect(
          appendReferrers(`${base}/${selected === 'NO' ? 'interim-rating' : 'mdt-review-unavailable'}`, refs),
        )
        return
      }
    }

    const titles = {
      question: "Has a multidisciplinary team reviewed the prisoner's cell sharing risk?",
      interim: 'Set an interim high general rating if the prisoner poses an immediate risk',
      unavailable: 'Multidisciplinary team review',
      confirm: 'Confirm interim CSRA rating',
      confirmed: 'Interim rating confirmed',
    }
    res.render('pages/reviewMdt', {
      page,
      title: titles[page],
      answer: validationErrors ? undefined : mdtAnswer,
      validationErrors,
      continueLink: appendReferrers(`${base}/confirm-interim-rating`, refs),
      backLink: appendReferrers(`${base}/${page === 'question' ? 'reason' : 'multidisciplinary-team-review'}`, refs),
      cancelLink: appendReferrers(`/prisoner/${prisonerNumber}`, refs),
      referrers: refs,
    })
  }

  return {
    question: show('question'),
    interim: show('interim'),
    unavailable: show('unavailable'),
    confirmInterim: show('confirm'),
    confirmed: show('confirmed'),
  }
}
