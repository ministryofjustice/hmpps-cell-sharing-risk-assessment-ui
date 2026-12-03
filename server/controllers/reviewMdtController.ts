import { Request, Response } from 'express'
import { clearInterimAnswers, getMdtAnswer, journeyLinks, MdtAnswer, saveMdtAnswer } from './reviewInterimJourney'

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
    res.redirect(links.mdtReviewed)
  }
}

// Placeholder until the questions for an MDT-reviewed review are built.
export function showMdtReviewed(req: Request, res: Response) {
  const links = journeyLinks(req, res)
  res.render('pages/reviewMdtReviewed', {
    title: 'Multidisciplinary team review',
    backLink: links.mdtQuestion,
    cancelLink: links.overview,
  })
}
