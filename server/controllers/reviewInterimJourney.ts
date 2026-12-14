import { NextFunction, Request, RequestHandler, Response } from 'express'
import { Conflict, NotFound } from 'http-errors'
import type { SessionData } from 'express-session'
import type { Services } from '../services'
import { CsraReview, CsraReviewReason } from '../data/csraApiTypes'
import { availableReviewReasons } from '../lib/transactionFlow/reviewConfig'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'

export type MdtAnswer = 'YES' | 'NO'
export type InterimAnswers = NonNullable<SessionData['reviewInterimAnswers']>[string]

const interimReasons: CsraReviewReason[] = ['NEW_OR_ADDITIONAL_INFORMATION', 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING']

export const isInterimReason = (reason: unknown): reason is CsraReviewReason =>
  interimReasons.includes(reason as CsraReviewReason)

export function currentAnswers(review: CsraReview) {
  const final = review.stages.find(stage => stage.stage === 'FINAL')
  const interim = review.stages.find(stage => stage.stage === 'INTERIM')
  const saved = final?.answers ?? interim?.answers ?? { reviewReason: null, evidenceSources: [] }
  const reason = saved.reviewReason ?? interim?.answers.reviewReason ?? null
  return {
    answers:
      review.interimResult && isInterimReason(reason) ? { ...saved, reviewReason: reason, mdtReviewed: true } : saved,
    version: final?.version ?? 1,
  }
}

/** The review ID from a review-scoped route, or undefined on the routes used before a review is saved. */
export const reviewIdParam = (req: Request): string | undefined => {
  const { reviewId } = req.params
  return typeof reviewId === 'string' ? reviewId : undefined
}

/**
 * Session key for the unsaved MDT and interim answers. A review that has already been saved (the user went back
 * from its evidence page) is keyed by its ID, so its answers cannot leak into a new review for the same prisoner.
 */
export const journeySessionKey = (prisonerNumber: string, reviewId?: string) =>
  reviewId ? `${prisonerNumber}:${reviewId}` : prisonerNumber

export const sessionKeyFor = (req: Request, res: Response) =>
  journeySessionKey(res.locals.prisoner.prisonerNumber, reviewIdParam(req))

export function journeyLinks(req: Request, res: Response) {
  const { prisonerNumber } = res.locals.prisoner
  const reviewId = reviewIdParam(req)
  const referrers = referrerStack(req.query.referrer)
  const overview = `/prisoner/${prisonerNumber}`
  const link = (path: string) =>
    appendReferrers(`${overview}/review${reviewId ? `/${reviewId}` : ''}/${path}`, referrers)

  return {
    referrers,
    overview: appendReferrers(overview, referrers),
    // A saved review cannot change its reason, so the MDT question goes back to the overview instead.
    reason: reviewId ? appendReferrers(overview, referrers) : link('reason'),
    mdtQuestion: link('multidisciplinary-team-review'),
    mdtReviewed: link('mdt-review-unavailable'),
    evidence: link('evidence'),
    interimRating: link('interim-rating'),
    confirmInterim: link('confirm-interim-rating'),
    interimConfirmed: link('interim-rating-confirmed'),
  }
}

export const getReviewReason = (req: Request, key: string) => req.session.reviewReasons?.[key]

export const getMdtAnswer = (req: Request, key: string) => req.session.reviewMdtAnswers?.[key]

export const saveMdtAnswer = (req: Request, key: string, answer: MdtAnswer) => {
  req.session.reviewMdtAnswers = { ...req.session.reviewMdtAnswers, [key]: answer }
}

export const getInterimAnswers = (req: Request, key: string): InterimAnswers =>
  req.session.reviewInterimAnswers?.[key] ?? {}

export const saveInterimAnswers = (req: Request, key: string, answers: InterimAnswers) => {
  req.session.reviewInterimAnswers = {
    ...req.session.reviewInterimAnswers,
    [key]: { ...getInterimAnswers(req, key), ...answers },
  }
}

export const clearInterimAnswers = (req: Request, key: string) => {
  delete req.session.reviewInterimAnswers?.[key]
}

export const clearInterimJourney = (req: Request, key: string) => {
  delete req.session.reviewMdtAnswers?.[key]
  clearInterimAnswers(req, key)
}

export async function loadEditableReview(
  csraService: Pick<Services['csraService'], 'getReviewForEditing'>,
  res: Response,
  reviewId: string,
) {
  const { prisonerNumber } = res.locals.prisoner
  const review = await csraService.getReviewForEditing(res.locals.user.username, prisonerNumber, reviewId)
  if (!review || review.prisonerNumber !== prisonerNumber) throw NotFound('Review not found')
  if (review.finalResult || review.status !== 'IN_PROGRESS') throw Conflict('Review cannot be edited')
  return review
}

/** A saved review whose MDT answer can still be changed: it asks the question and has no interim rating yet. */
export const canChangeMdtAnswer = (review: CsraReview) =>
  !review.interimResult && isInterimReason(currentAnswers(review).answers.reviewReason)

type GuardOptions = {
  // The MDT answer the user must have given to reach the page.
  requiresMdtAnswer?: MdtAnswer
  // Only the confirm page may be revisited once a review has been started, so a failed submission can be retried.
  allowsStartedReview?: boolean
}

/**
 * Keeps the user on the correct page of the interim journey, which is not saved until the interim
 * rating is confirmed. Sets res.locals.reviewReason for the pages it lets through.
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

  const newReviewTarget = async (req: Request, res: Response): Promise<string | undefined> => {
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
    res.locals.reviewReason = getReviewReason(req, prisonerNumber)
    return undefined
  }

  // The user saved evidence for this review, then went back and changed the MDT answer to No.
  const savedReviewTarget = async (req: Request, res: Response, reviewId: string): Promise<string | undefined> => {
    const links = journeyLinks(req, res)
    const key = sessionKeyFor(req, res)
    if (getInterimAnswers(req, key).confirmed) return links.interimConfirmed

    const review = await loadEditableReview(csraService, res, reviewId)
    if (!canChangeMdtAnswer(review)) return links.evidence
    if (requiresMdtAnswer && getMdtAnswer(req, key) !== requiresMdtAnswer) return links.mdtQuestion

    res.locals.reviewReason = currentAnswers(review).answers.reviewReason
    return undefined
  }

  return async (req: Request, res: Response, next: NextFunction) => {
    const reviewId = reviewIdParam(req)
    const target = reviewId ? await savedReviewTarget(req, res, reviewId) : await newReviewTarget(req, res)
    if (target) {
      res.redirect(target)
    } else {
      next()
    }
  }
}
