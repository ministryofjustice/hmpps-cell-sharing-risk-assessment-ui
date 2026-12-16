import { type RequestHandler } from 'express'
import { NotFound } from 'http-errors'
import type { Services } from '../services'
import getAnswersFromAssessment from './getAnswersFromAssessment'
import flowConfig from '../lib/transactionFlow/assessmentConfig'
import { getRemainingTasks } from '../utils/getAssessmentSubmitStatus'
import getOffenceEvidenceMap from '../utils/getOffenceEvidenceMap'
import renderCsraAssessmentSubmitted from '../utils/renderCsraAssessmentSubmitted'
import { responsiblePrisonId } from '../utils/prisonerLocation'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'

type Dependencies = Pick<Services, 'csraService' | 'manageUsersService'>

export default function csraReviewProvisionalController({
  csraService,
  manageUsersService,
}: Dependencies): RequestHandler<{ prisonerNumber: string; assessmentId: string }> {
  return async (req, res) => {
    const { prisonerNumber, assessmentId } = req.params
    const { prisoner, user } = res.locals
    const assessment = await csraService.getCsraAssessment(user.username, prisonerNumber, assessmentId)
    if (!assessment || assessment.prisonerNumber !== prisonerNumber) {
      throw NotFound(`No CSRA assessment found for ID: ${assessmentId}`)
    }
    if (assessment.finalResult) {
      renderCsraAssessmentSubmitted(res, prisonerNumber)
      return
    }

    const provisionalAnswers = assessment.stages.find(stage => stage.stage === 'PROVISIONAL')
    if (!assessment.interimResult || !provisionalAnswers) {
      throw NotFound(`No provisional assessment found for ID: ${assessmentId}`)
    }

    const assessmentUrl = appendReferrers(
      `/prisoner/${prisonerNumber}/csra/${assessmentId}`,
      referrerStack(req.query.referrer),
    )
    const finalAnswers = getAnswersFromAssessment(assessment)
    let selectedAnswer: string | undefined
    if (typeof finalAnswers.provisionalReviewed === 'boolean') {
      selectedAnswer = finalAnswers.provisionalReviewed ? 'YES' : 'NO'
    }
    let validationErrors: Record<string, { text: string }> | undefined

    if (req.method === 'POST') {
      const answer: unknown = req.body.provisionalReviewed
      if (answer === 'YES' || answer === 'NO') {
        await csraService.updateCsraAssessment(
          user.username,
          prisonerNumber,
          assessmentId,
          { ...finalAnswers, prisonId: responsiblePrisonId(prisoner), provisionalReviewed: answer === 'YES' },
          'FINAL',
        )
        res.redirect(assessmentUrl)
        return
      }
      selectedAnswer = undefined
      validationErrors = {
        provisionalReviewed: { text: 'Select yes if you have reviewed the provisional assessment' },
      }
    }

    const rating = await csraService.getDetailedRating(user.username, assessmentId)
    if (rating.prisonerNumber !== prisonerNumber || rating.reviewId !== assessmentId) {
      throw NotFound(`No provisional assessment found for ID: ${assessmentId}`)
    }
    const completedBy = rating.provisionalCompletedBy
      ? (await manageUsersService.getUserDetails(user.username, rating.provisionalCompletedBy)).name
      : undefined

    res.render('pages/csraReviewProvisional', {
      prisoner,
      assessment,
      assessmentAnswers: provisionalAnswers,
      offenceEvidenceMap: getOffenceEvidenceMap(provisionalAnswers),
      flowConfig,
      rating,
      completedBy,
      remainingTasks: getRemainingTasks(provisionalAnswers),
      selectedAnswer,
      validationErrors,
      backLink: assessmentUrl,
      cancelLink: assessmentUrl,
    })
  }
}
