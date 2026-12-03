import { Request, Response } from 'express'

import type { Services } from '../services'
import required from '../lib/transactionFlow/validations/required'
import { capFirst, csraRatingLabel, parseUkDate } from '../utils/utils'
import {
  CsraAssessmentStageRequest,
  CsraRiskToCategory,
  csraRiskToCategoryOrder,
  CsraVulnerabilityCategory,
  csraVulnerabilityCategoryOrder,
} from '../data/csraApiTypes'
import CsraFormController, { CsraFormParamType } from './csraFormController'
import { AssessmentSubmitType } from '../utils/getAssessmentSubmitStatus'
import { appendReferrers } from '../utils/breadcrumbOrigins'
import {
  confirmRatingValidators,
  populateRatingCategories,
  ratingCategoryFields,
  selectedCategories,
} from './confirmRatingFields'

type Dependencies = Pick<Services, 'csraService'>

type CsraConfirmRatingParamType = CsraFormParamType & {
  rating: string
}

export default class CsraConfirmRatingController extends CsraFormController<CsraConfirmRatingParamType> {
  constructor(services: Dependencies) {
    super(
      {
        validators: {
          assessmentComment: { validators: [required('Enter an assessment comment')] },
          ...confirmRatingValidators,
        },
        viewPath: 'pages/csraConfirmRating',
      },
      services,
    )
  }

  private populateDynamicFields(req: Request<CsraConfirmRatingParamType>, res: Response) {
    const { rating } = req.params
    if (rating !== 'HIGH_SPECIFIC') {
      return
    }

    populateRatingCategories(res)
  }

  protected override async setupLocals(req: Request<CsraConfirmRatingParamType>, res: Response): Promise<boolean> {
    if (!(await super.setupLocals(req, res))) {
      return false
    }

    const { locals } = res
    const { prisonerNumber, rating } = req.params
    const {
      allowedRatings,
      user: { username },
    } = locals

    if (!allowedRatings.includes(rating)) {
      res.redirect(locals.cancelLink)
      return false
    }

    locals.backLink = appendReferrers(
      `${locals.assessmentUrl}/select-rating?selectedRating=${rating}`,
      locals.referrers,
    )
    locals.csra = await this.csraService.getCurrentRating(username, prisonerNumber)
    this.populateDynamicFields(req, res)
    return true
  }

  protected override validate(req: Request<CsraConfirmRatingParamType>, res: Response): boolean {
    const valid = super.validate(req, res)

    if (!valid) {
      this.populateDynamicFields(req, res)
    }

    return valid
  }

  protected override async sendPost(req: Request<CsraConfirmRatingParamType>, res: Response) {
    const {
      prisoner,
      submitType,
      user: { username },
    } = res.locals
    if (!['PROVISIONAL', 'FINAL'].includes(submitType)) {
      throw new Error(`Invalid submit type: ${submitType}`)
    }

    const { assessmentId, prisonerNumber, rating } = req.params
    const { assessmentComment, nextReviewDate, riskTo, vulnerabilities } = req.body as {
      assessmentComment: string
      nextReviewDate: string
      riskTo: CsraRiskToCategory[] | CsraRiskToCategory
      vulnerabilities: CsraVulnerabilityCategory[] | CsraVulnerabilityCategory
    }
    const ratingData: CsraAssessmentStageRequest = {
      ...res.locals.assessmentAnswers,
      rating,
      assessmentComment,
      // Only HIGH_SPECIFIC ratings have riskTo and vulnerabilities, we must ensure that these fields are not sent for
      // other ratings, as the API will reject them
      ...(rating !== 'HIGH_SPECIFIC' ? { riskTo: [], vulnerabilities: [] } : {}),
    }

    if (rating === 'HIGH_SPECIFIC') {
      ratingData.riskTo = selectedCategories(riskTo, csraRiskToCategoryOrder).map(cat => ({
        category: cat,
        details: req.body[`RISK_TO_${cat}_DETAILS`],
      }))
      ratingData.vulnerabilities = selectedCategories(vulnerabilities, csraVulnerabilityCategoryOrder).map(cat => ({
        category: cat,
        details: req.body[`VULNERABILITIES_${cat}_DETAILS`],
      }))
    }

    const isProvisional = submitType === AssessmentSubmitType.PROVISIONAL
    if (isProvisional) {
      await this.csraService.submitProvisionalRating(username, prisonerNumber, assessmentId, ratingData)
    } else {
      await this.csraService.submitFinalRating(username, prisonerNumber, assessmentId, {
        ...ratingData,
        nextReviewDate: parseUkDate(nextReviewDate),
      })
    }

    // Don't add a flash message for HIGH_SPECIFIC provisional ratings, as the user will be redirected to a confirmation
    //   page instead
    if (!(isProvisional && rating === 'HIGH_SPECIFIC')) {
      const formattedName = capFirst(prisoner.firstName.trim().toLowerCase())
      const formattedRating = csraRatingLabel(rating, isProvisional ? 'PROVISIONAL' : null).toLowerCase()
      req.flash('success', {
        title: `${isProvisional ? 'Provisional ' : ''}CSRA rating confirmed`,
        content: `${formattedName}’s CSRA rating has been confirmed as ${formattedRating}.`,
      })
    }
  }

  protected override getFieldsToValidate(req: Request<CsraConfirmRatingParamType>, res: Response): string[] {
    const { rating } = req.params
    const { submitType } = res.locals
    const fields = ['assessmentComment']

    if (rating.includes('HIGH') && submitType === AssessmentSubmitType.FINAL) {
      fields.push('nextReviewDate')
    }

    if (rating === 'HIGH_SPECIFIC') {
      fields.unshift(...ratingCategoryFields(req.body))
    }

    return fields
  }

  protected override getNextLink(req: Request<CsraConfirmRatingParamType>, res: Response): string {
    if (res.locals.submitType === AssessmentSubmitType.PROVISIONAL && req.params.rating === 'HIGH_SPECIFIC') {
      return appendReferrers(`${res.locals.prisonerLink}/rating-confirmed`, res.locals.referrers)
    }

    return appendReferrers(res.locals.prisonerLink, res.locals.referrers)
  }
}
