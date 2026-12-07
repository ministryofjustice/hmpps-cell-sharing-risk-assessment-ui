import { NextFunction, Request, Response } from 'express'
import { BadRequest } from 'http-errors'
import type { Services } from '../services'
import {
  canChangeMdtAnswer,
  clearInterimAnswers,
  clearInterimJourney,
  currentAnswers,
  getMdtAnswer,
  journeyLinks,
  loadEditableReview,
  MdtAnswer,
  reviewIdParam,
  saveMdtAnswer,
  sessionKeyFor,
} from './reviewInterimJourney'

const title = "Has a multidisciplinary team reviewed the prisoner's cell sharing risk?"
const missingAnswerError = "Select yes if a multidisciplinary team has reviewed the prisoner's cell sharing risk"

const isMdtAnswer = (answer: unknown): answer is MdtAnswer => answer === 'YES' || answer === 'NO'

function render(req: Request, res: Response, answer?: MdtAnswer, validationErrors?: Record<string, { text: string }>) {
  const links = journeyLinks(req, res)
  res.render('pages/reviewMdt', {
    title,
    answer,
    validationErrors,
    backLink: links.reason,
    cancelLink: links.overview,
  })
}

export function showMdtQuestion(req: Request, res: Response) {
  render(req, res, getMdtAnswer(req, res.locals.prisoner.prisonerNumber))
}

export function submitMdtQuestion(req: Request, res: Response) {
  const { prisonerNumber } = res.locals.prisoner
  const answer = req.body.mdtReviewed
  if (!isMdtAnswer(answer)) {
    render(req, res, undefined, { mdtReviewed: { text: missingAnswerError } })
    return
  }

  saveMdtAnswer(req, prisonerNumber, answer)
  const links = journeyLinks(req, res)
  if (answer === 'NO') {
    res.redirect(links.interimRating)
  } else {
    clearInterimAnswers(req, prisonerNumber)
    res.redirect(links.evidence)
  }
}

export function redirectToEvidence(req: Request, res: Response) {
  const links = journeyLinks(req, res)
  res.redirect(links.evidence)
}

const savedAnswer = (mdtReviewed: boolean | null | undefined): MdtAnswer | undefined => {
  if (mdtReviewed === true) return 'YES'
  if (mdtReviewed === false) return 'NO'
  return undefined
}

/**
 * The MDT question for a review that has already been saved, reached by going back from its evidence page.
 * Yes keeps the review on its question pages; No goes to the interim rating pages for this review, and saves
 * nothing until the interim rating is confirmed.
 */
export function savedReviewMdtQuestion({ csraService }: Pick<Services, 'csraService'>) {
  const show = async (req: Request, res: Response, next: NextFunction) => {
    const review = await loadEditableReview(csraService, res, reviewIdParam(req))
    if (!canChangeMdtAnswer(review)) {
      next()
      return
    }
    render(
      req,
      res,
      getMdtAnswer(req, sessionKeyFor(req, res)) ?? savedAnswer(currentAnswers(review).answers.mdtReviewed),
    )
  }

  const submit = async (req: Request, res: Response) => {
    const review = await loadEditableReview(csraService, res, reviewIdParam(req))
    const links = journeyLinks(req, res)
    if (!canChangeMdtAnswer(review)) {
      res.redirect(links.evidence)
      return
    }

    const answer = req.body.mdtReviewed
    if (!isMdtAnswer(answer)) {
      render(req, res, undefined, { mdtReviewed: { text: missingAnswerError } })
      return
    }

    const key = sessionKeyFor(req, res)
    if (answer === 'NO') {
      saveMdtAnswer(req, key, answer)
      res.redirect(links.interimRating)
      return
    }

    clearInterimJourney(req, key)
    const { answers, version } = currentAnswers(review)
    if (answers.mdtReviewed !== true) {
      const prisonId = res.locals.feComponents?.sharedData?.activeCaseLoad?.caseLoadId
      if (!prisonId) throw BadRequest('Active caseload is required to save a review')
      await csraService.updateReviewAnswers(
        res.locals.user.username,
        res.locals.prisoner.prisonerNumber,
        review.reviewId,
        prisonId,
        version,
        { ...answers, mdtReviewed: true },
      )
    }
    res.redirect(links.evidence)
  }

  return { show, submit }
}
