import { Request, Response } from 'express'
import { BadRequest } from 'http-errors'
import type { Services } from '../services'
import required from '../lib/transactionFlow/validations/required'
import validDate from '../lib/transactionFlow/validations/validDate'
import futureDate from '../lib/transactionFlow/validations/futureDate'
import { parseUkDate } from '../utils/utils'
import {
  getInterimAnswers,
  journeyLinks,
  reviewIdParam,
  saveInterimAnswers,
  sessionKeyFor,
} from './reviewInterimJourney'

type FormValues = { interimRatingReason: string; nextReviewDate: string }
type ValidationErrors = Partial<Record<keyof FormValues, { text: string }>>

const nextReviewDateValidators = [
  required('Enter or select a date'),
  validDate({
    WRONG_FORMAT: 'Enter the date in the correct format, for example, 17/5/2024',
    INCOMPLETE: 'Enter a full date, for example 17/5/2024',
    NON_EXISTENT: 'Enter a real date',
  }),
  futureDate('Select an available date from the calendar'),
]

const asString = (value: unknown) => (typeof value === 'string' ? value : '')

function validate({ interimRatingReason, nextReviewDate }: FormValues): ValidationErrors | undefined {
  const errors: ValidationErrors = {}
  if (!interimRatingReason.trim()) {
    errors.interimRatingReason = { text: 'Enter a reason for the interim rating' }
  }
  const dateError = nextReviewDateValidators.map(validator => validator(nextReviewDate)).find(Boolean)
  if (dateError) {
    errors.nextReviewDate = { text: dateError }
  }
  return Object.keys(errors).length ? errors : undefined
}

function render(req: Request, res: Response, values: FormValues, validationErrors?: ValidationErrors) {
  const links = journeyLinks(req, res)
  res.render('pages/reviewInterimConfirm', {
    title: 'Confirm interim CSRA rating',
    values,
    validationErrors,
    fieldOrder: ['interimRatingReason', 'nextReviewDate'],
    backLink: links.interimRating,
    cancelLink: links.overview,
    referrers: links.referrers,
  })
}

export default function reviewInterimConfirmController({ csraService }: Pick<Services, 'csraService'>) {
  // Reuses a review started by an earlier attempt, so retrying after a failed submission doesn't start another.
  const startReviewIfNeeded = async (req: Request, res: Response, prisonId: string) => {
    const savedReviewId = reviewIdParam(req)
    if (savedReviewId) return savedReviewId

    const { prisonerNumber } = res.locals.prisoner
    const key = sessionKeyFor(req, res)
    const { reviewId } = getInterimAnswers(req, key)
    if (reviewId) return reviewId

    const started = await csraService.startCsraReview(res.locals.user.username, prisonerNumber, prisonId)
    saveInterimAnswers(req, key, { reviewId: started.reviewId })
    return started.reviewId
  }

  const show = (req: Request, res: Response) => {
    const { interimRatingReason = '', nextReviewDate = '' } = getInterimAnswers(req, sessionKeyFor(req, res))
    render(req, res, { interimRatingReason, nextReviewDate })
  }

  const submit = async (req: Request, res: Response) => {
    const { prisonerNumber } = res.locals.prisoner
    const key = sessionKeyFor(req, res)
    const values: FormValues = {
      interimRatingReason: asString(req.body.interimRatingReason),
      nextReviewDate: asString(req.body.nextReviewDate),
    }
    saveInterimAnswers(req, key, values)

    const validationErrors = validate(values)
    if (validationErrors) {
      render(req, res, values, validationErrors)
      return
    }

    const prisonId = res.locals.feComponents?.sharedData?.activeCaseLoad?.caseLoadId
    if (!prisonId) throw BadRequest('Active caseload is required to save a review')

    const reviewId = await startReviewIfNeeded(req, res, prisonId)
    await csraService.submitInterimReviewRating(res.locals.user.username, prisonerNumber, reviewId, {
      rating: 'HIGH_GENERAL',
      prisonId,
      reviewComment: values.interimRatingReason.trim(),
      reviewReason: res.locals.reviewReason,
      mdtReviewed: false,
      nextReviewDate: parseUkDate(values.nextReviewDate),
    })
    saveInterimAnswers(req, key, { reviewId, confirmed: true })
    res.redirect(journeyLinks(req, res).interimConfirmed)
  }

  return { show, submit }
}
