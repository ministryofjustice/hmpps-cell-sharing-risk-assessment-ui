import { Request, Response } from 'express'
import { getInterimAnswers, journeyLinks, sessionKeyFor } from './reviewInterimJourney'

export default function showInterimConfirmed(req: Request, res: Response) {
  const { prisoner } = res.locals
  const links = journeyLinks(req, res)
  const { reviewId, confirmed } = getInterimAnswers(req, sessionKeyFor(req, res))

  if (!reviewId || !confirmed) {
    res.redirect(links.confirmInterim)
    return
  }

  res.render('pages/reviewInterimConfirmed', {
    title: 'Interim rating confirmed',
    prisoner,
    finishLink: links.overview,
  })
}
