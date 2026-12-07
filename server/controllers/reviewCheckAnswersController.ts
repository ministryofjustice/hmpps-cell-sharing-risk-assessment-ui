import { RequestHandler } from 'express'
import { escape } from 'lodash-es'
import type { Services } from '../services'
import { CsraReviewAnswers } from '../data/csraApiTypes'
import {
  evidenceSources,
  isReadyToCheckAnswers,
  reasonQuestion,
  reviewQuestionAnswers,
  reviewSteps,
} from '../lib/transactionFlow/reviewConfig'
import { findPreviousStep } from '../lib/transactionFlow/stepNavigation'
import { appendReferrers, referrerStack } from '../utils/breadcrumbOrigins'
import { currentAnswers, loadEditableReview, reviewIdParam } from './reviewInterimJourney'

/** Query value a Change link adds, so Back on the page it opens returns to check answers. */
export const RETURN_TO_CHECK_ANSWERS = 'check-answers'

const evidenceSourcesHtml = (answers: CsraReviewAnswers) =>
  [...answers.evidenceSources]
    .sort(
      (a, b) =>
        evidenceSources.findIndex(source => source.value === a.source) -
        evidenceSources.findIndex(source => source.value === b.source),
    )
    .map(({ source, details }) =>
      source === 'OTHER'
        ? `Other – ${escape(details ?? '')}`
        : escape(evidenceSources.find(item => item.value === source)?.text ?? source),
    )
    .join('<br>')

export default function reviewCheckAnswersController({ csraService }: Pick<Services, 'csraService'>): RequestHandler {
  return async (req, res) => {
    const { prisonerNumber } = res.locals.prisoner
    const reviewId = reviewIdParam(req)
    const review = await loadEditableReview(csraService, res, reviewId)
    const refs = referrerStack(req.query.referrer)
    const base = `/prisoner/${prisonerNumber}/review/${reviewId}`
    const cancelLink = appendReferrers(`/prisoner/${prisonerNumber}`, refs)
    const { answers } = currentAnswers(review)
    if (!isReadyToCheckAnswers(answers)) {
      res.redirect(cancelLink)
      return
    }

    const changeLink = (path: string, visuallyHiddenText: string) => ({
      items: [
        {
          href: appendReferrers(`${base}/${path}?returnTo=${RETURN_TO_CHECK_ANSWERS}`, refs),
          text: 'Change',
          visuallyHiddenText,
        },
      ],
    })
    const lastStep = findPreviousStep(
      answers,
      reviewSteps.map(item => item.step),
    )

    res.render('pages/reviewCheckAnswers', {
      title: 'Check answers before you confirm a CSRA rating',
      reasonRows: [
        {
          key: { text: 'Reason' },
          value: { text: reasonQuestion.items.find(item => item.value === answers.reviewReason)?.text },
        },
      ],
      evidenceRows: [
        {
          key: { text: 'Evidence source' },
          value: { html: evidenceSourcesHtml(answers) },
          actions: changeLink('evidence', 'evidence sources'),
        },
      ],
      questionRows: reviewQuestionAnswers(answers).map(({ path, question, answer, detail }) => ({
        key: { text: question },
        value: { text: answer ? `Yes – ${detail}` : 'No' },
        actions: changeLink(path, question),
      })),
      backLink: appendReferrers(`${base}/${reviewSteps[lastStep.stepId].path}`, refs),
      continueLink: appendReferrers(`${base}/select-rating`, refs),
      cancelLink,
    })
  }
}
