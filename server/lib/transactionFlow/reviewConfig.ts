import {
  CsraDetailedRating,
  CsraReviewAnswers,
  CsraReviewEvidenceSource,
  CsraReviewReason,
} from '../../data/csraApiTypes'
import Question from './questionTypes/base'
import RadioQuestion from './questionTypes/radio'
import Step from './step'
import ReviewEvidenceCheckbox from './questionTypes/reviewEvidenceCheckbox'
import YesNoWithDetailQuestion from './questionTypes/yesNoWithDetail'

export const reasonQuestion = new RadioQuestion<CsraReviewAnswers>(
  'What is the reason for the review?',
  'reviewReason',
  [
    {
      text: 'Scheduled long term high risk review',
      hint: 'A routine review for high risk prisoners, carried out at least once a year as part of offender management.',
      value: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
    },
    {
      text: 'Short term high risk review',
      hint: 'The person was given a high risk rating due to temporary circumstances, for example due to drug or alcohol withdrawal.',
      value: 'SHORT_TERM_HIGH_RISK_REVIEW',
    },
    {
      text: 'New or additional information',
      hint: 'New information has been identified (for example, PNC, warrant or case notes) that may affect the prisoner’s risk rating.',
      value: 'NEW_OR_ADDITIONAL_INFORMATION',
    },
    {
      text: 'Recent change in behaviour or thinking',
      hint: 'You or others have observed changes that may affect the prisoner’s risk rating (for example, talking to themselves or expressing violent thoughts).',
      value: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
    },
  ],
  {
    insetText: 'Choose the reason for reviewing the prisoner’s cell sharing risk.',
    validationMessages: { required: 'Select the reason for review' },
  },
)

export function availableReviewReasons(rating: CsraDetailedRating): CsraReviewReason[] {
  const allReasons: CsraReviewReason[] = [
    'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
    'SHORT_TERM_HIGH_RISK_REVIEW',
    'NEW_OR_ADDITIONAL_INFORMATION',
    'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
  ]
  if (rating.inheritedAfterTransfer && (rating.ratingStage === 'PROVISIONAL' || rating.ratingStage === 'INTERIM')) {
    return allReasons
  }
  switch (rating.finalRating ?? rating.provisionalRating) {
    case 'STANDARD':
      return allReasons.slice(2)
    case 'HIGH_GENERAL':
      return allReasons.slice(0, 2)
    case 'HIGH_SPECIFIC':
    case 'HIGH':
      return allReasons
    default:
      return []
  }
}

export const evidenceSources: { value: CsraReviewEvidenceSource; text: string }[] = [
  { value: 'ALLOCATION_BOARD', text: 'Allocation board' },
  { value: 'ASSET_PLUS', text: 'Asset Plus' },
  { value: 'DPS', text: 'DPS' },
  { value: 'HEALTHCARE_ASSESSMENT', text: 'Healthcare assessment' },
  { value: 'INCENTIVES_REVIEW', text: 'Incentives review' },
  { value: 'INTELLIGENCE_MANAGEMENT_SERVICE', text: 'Intelligence management service' },
  { value: 'MAPPA_REVIEW', text: 'MAPPA review' },
  { value: 'OASYS', text: 'OASys' },
  { value: 'PLACEMENT_REVIEW_FORM', text: 'Placement review form' },
  { value: 'PNC', text: 'PNC' },
  { value: 'RECATEGORISATION_REVIEW', text: 'Recategorisation review' },
  { value: 'ROTL_BOARD', text: 'ROTL board' },
  { value: 'SAFETY_AND_SECURITY_FORM', text: 'Safety & security form' },
  { value: 'SAFETY_DIAGNOSTIC_TOOL', text: 'Safety diagnostic tool' },
  { value: 'SECURITY_FILE', text: 'Security file' },
  { value: 'SENTENCE_PLAN', text: 'Sentence plan' },
  { value: 'TRANSFER_CONFIRMATION_FORM', text: 'Transfer confirmation form' },
  { value: 'VIPER', text: 'ViPER' },
  { value: 'OTHER', text: 'Other' },
]

const reviewEvidenceDetail = {
  detailLabel: 'Provide details of the evidence',
  detailValidationMessages: { required: 'Enter details of the evidence' },
}

const reviewDetail = {
  detailLabel: 'Provide details',
  detailValidationMessages: { required: 'Enter details' },
}

const reviewQuestions = {
  offenceMurderManslaughter: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there any evidence of murder, manslaughter or a life-threatening assault on another prisoner while in custody?',
    'offenceMurderManslaughter',
    'offenceMurderManslaughterDetail',
    {
      validationMessages: {
        required:
          'Select yes if there is evidence of murder, manslaughter or a life-threatening assault on another prisoner while in custody',
      },
      ...reviewEvidenceDetail,
    },
  ),
  offenceAssistingSuicide: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there any evidence of assisting a suicide while in custody?',
    'offenceAssistingSuicide',
    'offenceAssistingSuicideDetail',
    {
      validationMessages: { required: 'Select yes if there is evidence of assisting a suicide while in custody' },
      ...reviewEvidenceDetail,
    },
  ),
  offenceSexualAssault: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there evidence of sexual assault of a same sex victim?',
    'offenceSexualAssault',
    'offenceSexualAssaultDetail',
    {
      hint: 'Either while in custody or in the community.',
      validationMessages: { required: 'Select yes if there is evidence of sexual assault of a same sex victim' },
      ...reviewEvidenceDetail,
    },
  ),
  offenceRepeatedViolence: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there evidence of repeated violence in custody?',
    'offenceRepeatedViolence',
    'offenceRepeatedViolenceDetail',
    {
      validationMessages: { required: 'Select yes if there is evidence of repeated violence in custody' },
      ...reviewEvidenceDetail,
    },
  ),
  offencePrejudiceMotivated: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there evidence of racial, homophobic or other offending motivated by prejudice?',
    'offencePrejudiceMotivated',
    'offencePrejudiceMotivatedDetail',
    {
      hint: 'This includes in adjudication reports.',
      validationMessages: {
        required: 'Select yes if there is evidence of racial, homophobic or other offending motivated by prejudice',
      },
      ...reviewEvidenceDetail,
    },
  ),
  healthcareIncreasedRisk: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there new information from a healthcare assessment that indicates a change in cell sharing risk?',
    'healthcareIncreasedRisk',
    'healthcareIncreasedRiskDetail',
    {
      validationMessages: {
        required:
          'Select yes if there is new information from a healthcare assessment that indicates a change in cell sharing risk',
      },
      ...reviewDetail,
    },
  ),
  secureHospitalInpatient: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Was the prisoner previously an in-patient at a special hospital or secure unit?',
    'secureHospitalInpatient',
    'secureHospitalInpatientDetail',
    {
      validationMessages: {
        required: 'Select yes if the prisoner was previously an in-patient at a special hospital or secure unit',
      },
      ...reviewDetail,
    },
  ),
  personalityDisorder: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Has the prisoner been diagnosed with a personality disorder?',
    'personalityDisorder',
    'personalityDisorderDetail',
    {
      validationMessages: { required: 'Select yes if the prisoner has been diagnosed with a personality disorder' },
      ...reviewDetail,
    },
  ),
  otherHighRiskIndicators: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Are there any other indicators to suggest the prisoner is high risk?',
    'otherHighRiskIndicators',
    'otherHighRiskIndicatorsDetail',
    {
      validationMessages: {
        required: 'Select yes if there are any other indicators to suggest the prisoner is high risk',
      },
      ...reviewDetail,
    },
  ),
}

const mdtReviewReasons: (CsraReviewReason | null)[] = [
  'NEW_OR_ADDITIONAL_INFORMATION',
  'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
]

/** The new or additional information review (type 3) after an MDT has reviewed the risk. */
export const isNewInformationMdtReview = (answers: CsraReviewAnswers) =>
  answers.reviewReason === 'NEW_OR_ADDITIONAL_INFORMATION' && answers.mdtReviewed === true

/**
 * Where a review goes after its last question page. Reviews an MDT has reviewed (types 3 and 4) check their
 * answers before a rating is selected.
 */
export const reviewCompletionPath = (answers: CsraReviewAnswers) =>
  mdtReviewReasons.includes(answers.reviewReason) && answers.mdtReviewed === true ? 'check-answers' : 'select-rating'

/**
 * A question page asked only after an MDT has reviewed the risk, for the review types given by `askedWhen`
 * (type 3 now, type 4 later).
 */
class MdtReviewQuestionStep extends Step<CsraReviewAnswers> {
  constructor(questions: Question<CsraReviewAnswers>[], askedWhen: (answers: CsraReviewAnswers) => boolean) {
    super({ questions })
    this.onlyWhen(askedWhen)
  }

  override eraseAnswers(answers: CsraReviewAnswers) {
    // Hiding these pages, for example while the MDT answer is changed, must not erase answers already saved on them.
    return answers
  }
}

const newInformationStep = (questions: Question<CsraReviewAnswers>[]) =>
  new MdtReviewQuestionStep(questions, isNewInformationMdtReview)

export type ReviewStep = {
  path: string
  persistence: 'stage-reason' | 'pending' | 'create' | 'update'
  step: Step<CsraReviewAnswers>
}

export const reviewSteps: ReviewStep[] = [
  {
    path: 'reason',
    persistence: 'stage-reason',
    step: new Step<CsraReviewAnswers>({ questions: [reasonQuestion], title: 'Review reason' }),
  },
  {
    path: 'scheduled-review',
    persistence: 'pending',
    step: new Step<CsraReviewAnswers>({ questions: [], title: 'Scheduled long term high risk review' }).dependsOn(
      'reviewReason',
      'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
    ),
  },
  {
    path: 'multidisciplinary-team-review',
    persistence: 'pending',
    step: new Step<CsraReviewAnswers>({ questions: [], title: 'Multidisciplinary team review' }).onlyWhen(answers =>
      mdtReviewReasons.includes(answers.reviewReason),
    ),
  },
  {
    path: 'evidence',
    persistence: 'create',
    step: new Step<CsraReviewAnswers>({
      questions: [new ReviewEvidenceCheckbox(evidenceSources)],
      title: 'Evidence sources',
    }),
  },
  {
    path: 'murder-and-assisting-suicide',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.offenceMurderManslaughter, reviewQuestions.offenceAssistingSuicide]),
  },
  {
    path: 'sexual-assault',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.offenceSexualAssault]),
  },
  {
    path: 'repeated-violence',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.offenceRepeatedViolence]),
  },
  {
    path: 'prejudice',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.offencePrejudiceMotivated]),
  },
  {
    path: 'healthcare',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.healthcareIncreasedRisk]),
  },
  {
    path: 'special-hospital-or-secure-unit',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.secureHospitalInpatient]),
  },
  {
    path: 'personality-disorder',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.personalityDisorder]),
  },
  {
    path: 'other-indicators',
    persistence: 'update',
    step: newInformationStep([reviewQuestions.otherHighRiskIndicators]),
  },
]
