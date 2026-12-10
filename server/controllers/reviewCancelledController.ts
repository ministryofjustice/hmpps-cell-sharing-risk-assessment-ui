import { RequestHandler } from 'express'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'

const reviewCancelledController: RequestHandler = (req, res) => {
  res.render('pages/reviewCancelled', {
    finishLink: appendReferrers(`/prisoner/${res.locals.prisoner.prisonerNumber}`, referrerStack(req.query.referrer)),
  })
}

export default reviewCancelledController
