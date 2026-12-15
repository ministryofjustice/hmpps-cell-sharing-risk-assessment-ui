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

const detailOptions = (appendedText?: string) => ({
  detailLabel: `Provide details${appendedText ? ` ${appendedText}` : ''}`,
  detailValidationMessages: { required: `Enter details${appendedText ? ` ${appendedText}` : ''}` },
})

const reviewEvidenceDetail = detailOptions('of the evidence')
const reviewDetail = detailOptions()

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
  offenceArson: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there evidence of arson or fire setting?',
    'offenceArson',
    'offenceArsonDetail',
    {
      hint: 'Either while in custody or in the community.',
      validationMessages: {
        required: 'Select yes if there is evidence of arson or fire setting',
      },
      ...reviewEvidenceDetail,
    },
  ),
  offenceKidnapHostage: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there evidence of kidnap, hostage taking and false imprisonment?',
    'offenceKidnapHostage',
    'offenceKidnapHostageDetail',
    {
      hint: 'Either while in custody or in the community.',
      validationMessages: {
        required: 'Select yes if there is evidence of kidnap, hostage taking or false imprisonment',
      },
      ...reviewEvidenceDetail,
    },
  ),
  likelyToHarmCellmate: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Has the prisoner said anything to indicate they are an increased risk when sharing a cell?',
    'likelyToHarmCellmate',
    'likelyToHarmCellmateDetail',
    {
      validationMessages: {
        required:
          'Select yes if the prisoner has said anything to indicate they are an increased risk when sharing a cell',
      },
      ...detailOptions('of what the prisoner said'),
    },
  ),
  significantlyVulnerable: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is the prisoner significantly vulnerable to assault by others?',
    'significantlyVulnerable',
    'significantlyVulnerableDetail',
    {
      validationMessages: {
        required: 'Select yes if the prisoner is significantly vulnerable to assault by others',
      },
      ...detailOptions('of why the prisoner is at risk'),
    },
  ),
  healthcareIncreasedRiskType1: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there a healthcare assessment which indicates the prisoner is an increased risk?',
    'healthcareIncreasedRisk',
    'healthcareIncreasedRiskDetail',
    {
      validationMessages: {
        required: 'Select whether there is a healthcare assessment that indicates the prisoner is an increased risk',
      },
      ...detailOptions('of the risk identified in the healthcare assessment'),
    },
  ),
  healthcareIncreasedRiskType3: new YesNoWithDetailQuestion<CsraReviewAnswers>(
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
  wantsToHarmOrKill: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there any evidence that the prisoner wants to seriously harm or kill someone?',
    'wantsToHarmOrKill',
    'wantsToHarmOrKillDetail',
    {
      validationMessages: {
        required: 'Select yes if there is any evidence that the prisoner wants to seriously harm or kill someone',
      },
      ...reviewEvidenceDetail,
    },
  ),
  strangeOrUnusualBehaviour: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Has any strange or unusual behaviour been observed?',
    'strangeOrUnusualBehaviour',
    'strangeOrUnusualBehaviourDetail',
    {
      validationMessages: { required: 'Select yes if any strange or unusual behaviour has been observed' },
      ...reviewDetail,
    },
  ),
  clinicalParanoidBehaviour: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there clinical evidence of paranoid behaviour?',
    'clinicalParanoidBehaviour',
    'clinicalParanoidBehaviourDetail',
    {
      hint: 'This must be confirmed by a healthcare assessment.',
      validationMessages: { required: 'Select yes if there is clinical evidence of paranoid behaviour' },
      ...reviewEvidenceDetail,
    },
  ),
  // Recent change in behaviour (type 4) words these differently from the scheduled review, but saves the same answers.
  saidIncreasedRisk: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Has the prisoner said anything that indicates an increased risk when sharing a cell?',
    'likelyToHarmCellmate',
    'likelyToHarmCellmateDetail',
    {
      validationMessages: {
        required: 'Select yes if the prisoner has said anything that indicates an increased risk when sharing a cell',
      },
      ...detailOptions('of what the prisoner said'),
    },
  ),
  repeatedViolenceTowardsStaffOrPrisoners: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Is there evidence of repeated violence towards staff or other prisoners in custody?',
    'offenceRepeatedViolence',
    'offenceRepeatedViolenceDetail',
    {
      hint: 'Including in other establishments or previous custody towards either staff or other prisoners.',
      validationMessages: {
        required: 'Select yes if there is evidence of repeated violence towards staff or other prisoners in custody',
      },
      ...reviewEvidenceDetail,
    },
  ),
  frequentCellChangeRequests: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Has the prisoner or their cellmate frequently requested to change cell?',
    'frequentCellChangeRequests',
    'frequentCellChangeRequestsDetail',
    {
      validationMessages: {
        required: 'Select yes if the prisoner or their cellmate has frequently requested to change cell',
      },
      ...reviewDetail,
    },
  ),
  otherHighRiskIndicatorsType1: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Are there any other indicators to suggest the prisoner is high risk?',
    'otherHighRiskIndicators',
    'otherHighRiskIndicatorsDetail',
    {
      hint: 'This includes officer observation.',
      validationMessages: {
        required: 'Select whether there are any other indicators to suggest the prisoner is high risk',
      },
      ...detailOptions('of the other risk indicators'),
    },
  ),
  otherHighRiskIndicatorsType3: new YesNoWithDetailQuestion<CsraReviewAnswers>(
    'Are there any other indicators to suggest the prisoner is high risk?',
    'otherHighRiskIndicators',
    'otherHighRiskIndicatorsDetail',
    {
      validationMessages: {
        required: 'Select whether there are any other indicators to suggest the prisoner is high risk',
      },
      ...detailOptions('of the other risk indicators'),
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
export const reviewCompletionPath = (answers: CsraReviewAnswers) => {
  return answers.reviewReason === 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW' ||
    (mdtReviewReasons.includes(answers.reviewReason) && answers.mdtReviewed === true)
    ? 'check-answers'
    : 'select-rating'
}

/** A review question page whose saved answers are kept when it is hidden. */
class ReviewQuestionStep extends Step<CsraReviewAnswers> {
  constructor(questions: Question<CsraReviewAnswers>[], askedWhen: (answers: CsraReviewAnswers) => boolean) {
    super({ questions })
    this.onlyWhen(askedWhen)
  }

  override eraseAnswers(answers: CsraReviewAnswers) {
    // Hiding these pages, for example while the MDT answer is changed, must not erase answers already saved on them.
    return answers
  }
}

const reviewQuestionStep = (questions: Question<CsraReviewAnswers>[]) =>
  new ReviewQuestionStep(
    questions,
    answers => !mdtReviewReasons.includes(answers.reviewReason) || answers.mdtReviewed === true,
  )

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
    step: reviewQuestionStep([
      reviewQuestions.offenceMurderManslaughter,
      reviewQuestions.offenceAssistingSuicide,
    ]).onlyForType(1, 3),
  },
  {
    path: 'sexual-assault',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.offenceSexualAssault]).onlyForType(1, 3),
  },
  {
    path: 'repeated-violence',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.offenceRepeatedViolence]).onlyForType(1, 3),
  },
  {
    path: 'prejudice',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.offencePrejudiceMotivated]).onlyForType(1, 3),
  },
  {
    path: 'arson',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.offenceArson]).onlyForType(1),
  },
  {
    path: 'kidnap-hostage',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.offenceKidnapHostage]).onlyForType(1),
  },
  {
    path: 'likely-to-harm-or-be-harmed',
    persistence: 'update',
    step: reviewQuestionStep([
      reviewQuestions.likelyToHarmCellmate,
      reviewQuestions.significantlyVulnerable,
    ]).onlyForType(1),
  },
  {
    path: 'healthcare-1',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.healthcareIncreasedRiskType1]).onlyForType(1),
  },
  {
    path: 'healthcare-3',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.healthcareIncreasedRiskType3]).onlyForType(3),
  },
  {
    path: 'special-hospital-or-secure-unit',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.secureHospitalInpatient]).onlyForType(3),
  },
  {
    path: 'personality-disorder',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.personalityDisorder]).onlyForType(3),
  },
  {
    path: 'serious-harm',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.wantsToHarmOrKill]).onlyForType(4),
  },
  {
    path: 'strange-or-unusual-behaviour',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.strangeOrUnusualBehaviour]).onlyForType(4),
  },
  {
    path: 'paranoid-behaviour',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.clinicalParanoidBehaviour]).onlyForType(4),
  },
  {
    path: 'increased-risk-and-vulnerability',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.saidIncreasedRisk, reviewQuestions.significantlyVulnerable]).onlyForType(
      4,
    ),
  },
  {
    path: 'violence-towards-staff-or-prisoners',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.repeatedViolenceTowardsStaffOrPrisoners]).onlyForType(4),
  },
  {
    path: 'requests-to-change-cell',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.frequentCellChangeRequests]).onlyForType(4),
  },
  {
    path: 'other-indicators-1',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.otherHighRiskIndicatorsType1]).onlyForType(1),
  },
  {
    path: 'other-indicators-3',
    persistence: 'update',
    step: reviewQuestionStep([reviewQuestions.otherHighRiskIndicatorsType3]).onlyForType(3, 4),
  },
]

/** The pages from evidence sources on that this review asks but has not fully answered. */
export const unansweredReviewSteps = (answers: CsraReviewAnswers) =>
  reviewSteps.filter(
    ({ persistence, step }) =>
      (persistence === 'create' || persistence === 'update') && !step.removeIf(answers) && !step.isAnswered(answers),
  )

/** Whether the review shows check answers, and every page it asks has been answered. */
export const isReadyToCheckAnswers = (answers: CsraReviewAnswers) =>
  reviewCompletionPath(answers) === 'check-answers' && unansweredReviewSteps(answers).length === 0

export type ReviewQuestionAnswer = {
  path: string
  question: string
  answer: boolean | null | undefined
  detail: string | null | undefined
}

/** Every Yes/No question this review asks, in journey order, with the page it is asked on. */
export const reviewQuestionAnswers = (answers: CsraReviewAnswers): ReviewQuestionAnswer[] =>
  reviewSteps
    .filter(({ persistence, step }) => persistence === 'update' && !step.removeIf(answers))
    .flatMap(({ path, step }) =>
      step.questions
        .filter(
          (question): question is YesNoWithDetailQuestion<CsraReviewAnswers> =>
            question instanceof YesNoWithDetailQuestion,
        )
        .map(question => ({
          path,
          question: question.question,
          answer: answers[question.id] as boolean | null | undefined,
          detail: answers[question.detailField] as string | null | undefined,
        })),
    )

const mandatoryHighGeneralQuestions = [
  'offenceMurderManslaughter',
  'offenceAssistingSuicide',
  'offenceSexualAssault',
] as const

/**
 * The questions answered Yes that mean a new or additional information review (type 3) can only be rated high
 * risk – general. Matches the API's rule, which applies to that review type only.
 */
export const highGeneralAnswers = (answers: CsraReviewAnswers) =>
  mandatoryHighGeneralQuestions.filter(field => answers[field] === true)
