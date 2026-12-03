import { NextFunction, Request, RequestHandler, Response } from 'express'
import { NotFound } from 'http-errors'
import type { SessionData } from 'express-session'
import type { Services } from '../services'
import { CsraReviewReason } from '../data/csraApiTypes'
import { availableReviewReasons } from '../lib/transactionFlow/reviewConfig'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'

export type MdtAnswer = 'YES' | 'NO'
export type InterimAnswers = NonNullable<SessionData['reviewInterimAnswers']>[string]

const interimReasons: CsraReviewReason[] = ['NEW_OR_ADDITIONAL_INFORMATION', 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING']

export const isInterimReason = (reason: unknown): reason is CsraReviewReason =>
  interimReasons.includes(reason as CsraReviewReason)

export function journeyLinks(req: Request, res: Response) {
  const { prisonerNumber } = res.locals.prisoner
  const referrers = referrerStack(req.query.referrer)
  const overview = `/prisoner/${prisonerNumber}`
  const link = (path: string) => appendReferrers(`${overview}/review/${path}`, referrers)

  return {
    referrers,
    overview: appendReferrers(overview, referrers),
    reason: link('reason'),
    mdtQuestion: link('multidisciplinary-team-review'),
    mdtReviewed: link('mdt-review-unavailable'),
    interimRating: link('interim-rating'),
    confirmInterim: link('confirm-interim-rating'),
    interimConfirmed: link('interim-rating-confirmed'),
  }
}

export const getReviewReason = (req: Request, prisonerNumber: string) => req.session.reviewReasons?.[prisonerNumber]

export const getMdtAnswer = (req: Request, prisonerNumber: string) => req.session.reviewMdtAnswers?.[prisonerNumber]

export const saveMdtAnswer = (req: Request, prisonerNumber: string, answer: MdtAnswer) => {
  req.session.reviewMdtAnswers = { ...req.session.reviewMdtAnswers, [prisonerNumber]: answer }
}

export const getInterimAnswers = (req: Request, prisonerNumber: string): InterimAnswers =>
  req.session.reviewInterimAnswers?.[prisonerNumber] ?? {}

export const saveInterimAnswers = (req: Request, prisonerNumber: string, answers: InterimAnswers) => {
  req.session.reviewInterimAnswers = {
    ...req.session.reviewInterimAnswers,
    [prisonerNumber]: { ...getInterimAnswers(req, prisonerNumber), ...answers },
  }
}

export const clearInterimAnswers = (req: Request, prisonerNumber: string) => {
  delete req.session.reviewInterimAnswers?.[prisonerNumber]
}

export const clearInterimJourney = (req: Request, prisonerNumber: string) => {
  delete req.session.reviewMdtAnswers?.[prisonerNumber]
  clearInterimAnswers(req, prisonerNumber)
}

type GuardOptions = {
  // The MDT answer the user must have given to reach the page.
  requiresMdtAnswer?: MdtAnswer
  // Only the confirm page may be revisited once a review has been started, so a failed submission can be retried.
  allowsStartedReview?: boolean
}

/**
 * Keeps the user on the correct page of the interim journey, which is not saved until the interim
 * rating is confirmed.
 */
export default function interimJourneyGuard(
  { csraService }: Pick<Services, 'csraService'>,
  { requiresMdtAnswer, allowsStartedReview = false }: GuardOptions = {},
): RequestHandler {
  const hasAvailableReason = async (req: Request, res: Response, reviewStarted: boolean) => {
    const { prisonerNumber } = res.locals.prisoner
    const reason = getReviewReason(req, prisonerNumber)
    if (!isInterimReason(reason)) return false
    if (reviewStarted) return true

    const currentRating = await csraService.getCurrentRating(res.locals.user.username, prisonerNumber)
    return availableReviewReasons(currentRating).includes(reason)
  }

  const interimAlreadySaved = async (res: Response, reviewId: string) => {
    const { prisonerNumber } = res.locals.prisoner
    const review = await csraService.getReviewForEditing(res.locals.user.username, prisonerNumber, reviewId)
    if (review?.prisonerNumber !== prisonerNumber) throw NotFound('Review not found')
    return Boolean(review.interimResult)
  }

  const redirectTarget = async (req: Request, res: Response): Promise<string | undefined> => {
    const { prisonerNumber } = res.locals.prisoner
    const links = journeyLinks(req, res)
    const { reviewId, confirmed } = getInterimAnswers(req, prisonerNumber)

    if (!(await hasAvailableReason(req, res, Boolean(reviewId)))) return links.reason
    if (confirmed) return links.interimConfirmed
    if (reviewId && !allowsStartedReview) return links.confirmInterim
    if (requiresMdtAnswer && getMdtAnswer(req, prisonerNumber) !== requiresMdtAnswer) return links.mdtQuestion

    if (reviewId && (await interimAlreadySaved(res, reviewId))) {
      saveInterimAnswers(req, prisonerNumber, { confirmed: true })
      return links.interimConfirmed
    }
    return undefined
  }

  return async (req: Request, res: Response, next: NextFunction) => {
    const target = await redirectTarget(req, res)
    if (target) {
      res.redirect(target)
    } else {
      next()
    }
  }
}
