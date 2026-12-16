import type { RequestHandler } from 'express'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'

const requirePrisonerInActiveCaseload: RequestHandler = (req, res, next) => {
  if (!res.locals.prisonerInActiveCaseload) {
    res.redirect(appendReferrers(`/prisoner/${res.locals.prisoner.prisonerNumber}`, referrerStack(req.query.referrer)))
    return
  }
  next()
}

export default requirePrisonerInActiveCaseload
