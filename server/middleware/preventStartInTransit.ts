import type { RequestHandler } from 'express'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'
import { isInTransit } from '../utils/prisonerLocation'

/**
 * Guards the pages that start a new assessment or review. While a prisoner is in transit, work already in
 * progress can be continued but nothing new can be started, so the user goes back to the prisoner's CSRA page.
 */
const preventStartInTransit: RequestHandler = (req, res, next) => {
  const { prisoner } = res.locals
  if (isInTransit(prisoner)) {
    res.redirect(appendReferrers(`/prisoner/${prisoner.prisonerNumber}`, referrerStack(req.query.referrer)))
    return
  }
  next()
}

export default preventStartInTransit
