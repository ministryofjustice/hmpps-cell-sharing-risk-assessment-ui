import { Request, Response } from 'express'
import { BadRequest, Conflict, NotFound } from 'http-errors'
import type { Services } from '../services'
import {
  CsraReview,
  CsraReviewStageRequest,
  csraRiskToCategoryOrder,
  csraVulnerabilityCategoryOrder,
} from '../data/csraApiTypes'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'
import { capFirst, csraRatingLabel, parseUkDate } from '../utils/utils'
import FormController from './formController'
import { currentAnswers } from './reviewQuestionController'
import { isReadyToCheckAnswers, highGeneralAnswers, reviewCompletionPath } from '../lib/transactionFlow/reviewConfig'
import {
  confirmRatingValidators,
  populateRatingCategories,
  ratingCategoryFields,
  requiredText,
  selectedCategories,
} from './confirmRatingFields'

type Params = { prisonerNumber: string; reviewId: string; rating: string }

export default class ReviewConfirmRatingController extends FormController<Params> {
  constructor(private readonly services: Pick<Services, 'csraService'>) {
    super({
      viewPath: 'pages/csraConfirmRating',
      validators: {
        ...confirmRatingValidators,
        reviewComment: { validators: [requiredText('Enter a review comment')] },
        mdtChairName: { validators: [requiredText('Enter the name of the multidisciplinary meeting chair')] },
      },
    })
  }

  protected override async setupLocals(req: Request<Params>, res: Response): Promise<boolean> {
    const { prisonerNumber, reviewId, rating } = req.params
    const { locals } = res
    const refs = referrerStack(req.query.referrer)
    locals.cancelLink = appendReferrers(`/prisoner/${prisonerNumber}`, refs)
    const selected = req.session.reviewSelectedRatings?.[`${prisonerNumber}:${reviewId}`]
    if (!selected || selected !== rating) {
      res.redirect(locals.cancelLink)
      return false
    }
    const review = await this.services.csraService.getReviewForEditing(locals.user.username, prisonerNumber, reviewId)
    if (!review || review.prisonerNumber !== prisonerNumber) throw NotFound('Review not found')
    if (review.finalResult) {
      delete req.session.reviewSelectedRatings?.[`${prisonerNumber}:${reviewId}`]
      res.redirect(locals.cancelLink)
      return false
    }
    if (review.status !== 'IN_PROGRESS') throw Conflict('Review cannot be edited')
    const { answers } = currentAnswers(review)
    if (!answers.reviewReason || !answers.evidenceSources.length) {
      res.redirect(locals.cancelLink)
      return false
    }
    // The answers may have changed since the rating was selected, for example from check answers.
    const selectRatingLink = appendReferrers(`/prisoner/${prisonerNumber}/review/${reviewId}/select-rating`, refs)
    const hasHighGeneralAnswers = highGeneralAnswers(answers).length > 0
    const mandatoryHighGeneral = hasHighGeneralAnswers && answers.reviewReason === 'NEW_OR_ADDITIONAL_INFORMATION'
    if (
      (reviewCompletionPath(answers) === 'check-answers' && !isReadyToCheckAnswers(answers)) ||
      (mandatoryHighGeneral && rating !== 'HIGH_GENERAL')
    ) {
      res.redirect(selectRatingLink)
      return false
    }
    locals.review = review
    locals.isReview = true
    locals.submitType = 'FINAL'
    locals.referrers = refs
    locals.backLink = selectRatingLink
    locals.fieldOrder = this.getFieldsToValidate(req)
    if (rating === 'HIGH_SPECIFIC') populateRatingCategories(res)
    return true
  }

  protected override getFieldsToValidate(req: Request<Params>): string[] {
    return [
      ...(req.params.rating === 'HIGH_SPECIFIC' ? ratingCategoryFields(req.body) : []),
      'reviewComment',
      ...(req.params.rating !== 'STANDARD' ? ['nextReviewDate'] : []),
      'mdtChairName',
    ]
  }

  protected override validate(req: Request<Params>, res: Response): boolean {
    const valid = super.validate(req, res)
    if (req.params.rating === 'HIGH_SPECIFIC') populateRatingCategories(res)
    return valid
  }

  protected override async sendPost(req: Request<Params>, res: Response) {
    const { prisonerNumber, reviewId } = req.params
    const rating = req.session.reviewSelectedRatings?.[`${prisonerNumber}:${reviewId}`]
    if (!rating) throw BadRequest('A review rating must be selected')
    const { answers } = currentAnswers(res.locals.review as CsraReview)
    if (!answers.reviewReason) throw BadRequest('A review reason is required')
    const prisonId = res.locals.feComponents?.sharedData?.activeCaseLoad?.caseLoadId
    if (!prisonId) throw BadRequest('Active caseload is required to confirm a review')
    const values = res.locals.values as Record<string, string | string[]>
    const text = (field: string) => {
      const value = values[field]
      if (typeof value !== 'string') throw BadRequest(`Invalid review field: ${field}`)
      return value
    }
    const payload: CsraReviewStageRequest = {
      ...answers,
      reviewReason: answers.reviewReason,
      rating,
      prisonId,
      reviewComment: text('reviewComment'),
      mdtChairName: text('mdtChairName'),
      riskTo: [],
      vulnerabilities: [],
      ...(rating !== 'STANDARD' ? { nextReviewDate: parseUkDate(text('nextReviewDate')) } : {}),
    }
    if (rating === 'HIGH_SPECIFIC') {
      payload.riskTo = selectedCategories(values.riskTo, csraRiskToCategoryOrder).map(category => ({
        category,
        ...(category !== 'NONE' ? { details: text(`RISK_TO_${category}_DETAILS`) } : {}),
      }))
      payload.vulnerabilities = selectedCategories(values.vulnerabilities, csraVulnerabilityCategoryOrder).map(
        category => ({
          category,
          ...(category !== 'NONE' ? { details: text(`VULNERABILITIES_${category}_DETAILS`) } : {}),
        }),
      )
    }
    const confirmed = await this.services.csraService.submitFinalReview(
      res.locals.user.username,
      prisonerNumber,
      reviewId,
      payload,
    )
    if (!confirmed.finalRating) throw new Error('Confirmed review did not return a final rating')
    delete req.session.reviewSelectedRatings?.[`${prisonerNumber}:${reviewId}`]
    const formattedName = capFirst(res.locals.prisoner.firstName.trim().toLowerCase())
    req.flash('success', {
      title: 'CSRA rating confirmed',
      content: `${formattedName}’s CSRA rating has been confirmed as ${csraRatingLabel(confirmed.finalRating).toLowerCase()}.`,
    })
  }

  protected override getNextLink(_req: Request<Params>, res: Response): string {
    return res.locals.cancelLink
  }
}
