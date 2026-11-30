import { type RequestHandler } from 'express'

import type { Services } from '../services'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'

type Dependencies = Pick<Services, 'csraService'>

export default function ratingConfirmedController({
  csraService,
}: Dependencies): RequestHandler<{ prisonerNumber: string; assessmentId?: string }> {
  return async (req, res) => {
    const {
      prisoner,
      user: { username },
    } = res.locals

    const csra = await csraService.getCurrentRating(username, prisoner.prisonerNumber)

    const referrers = referrerStack(req.query.referrer)

    res.render('pages/ratingConfirmed', {
      prisoner,
      csra,
      cancelLink: appendReferrers(`/prisoner/${prisoner.prisonerNumber}`, referrers),
    })
  }
}
