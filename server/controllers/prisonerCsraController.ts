import { type RequestHandler } from 'express'

import type { Services } from '../services'
import { populateUserDisplayNames } from '../utils/populateUserDisplayNames'

type Dependencies = Pick<Services, 'csraService' | 'manageUsersService'>

export default class PrisonerCsraController {
  constructor(private readonly dependencies: Dependencies) {}

  index: RequestHandler<{ prisonerNumber: string }> = async (req, res) => {
    const { csraService, manageUsersService } = this.dependencies
    const { prisonerNumber } = req.params
    const { username } = res.locals.user
    const { prisoner } = res.locals
    delete req.session.reviewReasons?.[prisonerNumber]
    delete req.session.reviewMdtAnswers?.[prisonerNumber]
    delete req.session.reviewInterimAnswers?.[prisonerNumber]

    const csra = await csraService.getCurrentRating(username, prisonerNumber)

    if (csra.inProgress) {
      await populateUserDisplayNames(res.locals, manageUsersService, res.locals.user.username, [
        csra.inProgress.startedBy,
      ])
    }

    const success = req.flash('success')
    if (success?.length) {
      res.locals.banner = {
        success: success[0],
      }
    }

    return res.render('pages/prisonerCsra', { prisoner, csra, prisonerNumber, banner: res.locals.banner })
  }
}
