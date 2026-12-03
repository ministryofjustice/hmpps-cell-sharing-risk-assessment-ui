import { Request, Response } from 'express'
import { journeyLinks } from './reviewInterimJourney'

export default function showInterimRating(req: Request, res: Response) {
  const links = journeyLinks(req, res)
  res.render('pages/reviewInterimRating', {
    title: 'Set an interim high general rating if the prisoner poses an immediate risk',
    continueLink: links.confirmInterim,
    backLink: links.mdtQuestion,
    cancelLink: links.overview,
  })
}
