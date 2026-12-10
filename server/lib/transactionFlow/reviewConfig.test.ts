import { availableReviewReasons, evidenceSources, reasonQuestion, reviewSteps } from './reviewConfig'
import { CsraDetailedRating } from '../../data/csraApiTypes'
import ReviewEvidenceCheckbox from './questionTypes/reviewEvidenceCheckbox'

describe('review flow config', () => {
  it('lists evidence sources alphabetically with Other last', () => {
    const labels = evidenceSources.slice(0, -1).map(source => source.text)
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')))
    expect(evidenceSources.at(-1)).toEqual({ value: 'OTHER', text: 'Other' })
  })

  it('defines the ordered steps and their save behaviour', () => {
    expect(reviewSteps.map(({ path, persistence }) => ({ path, persistence }))).toEqual([
      { path: 'reason', persistence: 'stage-reason' },
      { path: 'multidisciplinary-team-review', persistence: 'pending' },
      { path: 'evidence', persistence: 'create' },
      { path: 'murder-and-assisting-suicide', persistence: 'update' },
      { path: 'sexual-assault', persistence: 'update' },
      { path: 'repeated-violence', persistence: 'update' },
      { path: 'prejudice', persistence: 'update' },
      { path: 'arson', persistence: 'update' },
      { path: 'kidnap-hostage', persistence: 'update' },
      { path: 'likely-to-harm-or-be-harmed', persistence: 'update' },
      { path: 'healthcare-1', persistence: 'update' },
      { path: 'healthcare-3', persistence: 'update' },
      { path: 'special-hospital-or-secure-unit', persistence: 'update' },
      { path: 'personality-disorder', persistence: 'update' },
      { path: 'serious-harm', persistence: 'update' },
      { path: 'strange-or-unusual-behaviour', persistence: 'update' },
      { path: 'paranoid-behaviour', persistence: 'update' },
      { path: 'increased-risk-and-vulnerability', persistence: 'update' },
      { path: 'violence-towards-staff-or-prisoners', persistence: 'update' },
      { path: 'requests-to-change-cell', persistence: 'update' },
      { path: 'other-indicators-1', persistence: 'update' },
      { path: 'other-indicators-3', persistence: 'update' },
    ])
    expect(reviewSteps[0].step.questions).toEqual([reasonQuestion])
    expect(reviewSteps[2].step.questions[0]).toBeInstanceOf(ReviewEvidenceCheckbox)
    expect(evidenceSources.find(source => source.value === 'DPS')?.text).toBe('DPS')
  })

  it('configures the review question pages and their evidence details', () => {
    const steps = reviewSteps.slice(3)
    expect(steps.map(({ step }) => step.questions.map(question => question.question))).toEqual([
      [
        'Is there any evidence of murder, manslaughter or a life-threatening assault on another prisoner while in custody?',
        'Is there any evidence of assisting a suicide while in custody?',
      ],
      ['Is there evidence of sexual assault of a same sex victim?'],
      ['Is there evidence of repeated violence in custody?'],
      ['Is there evidence of racial, homophobic or other offending motivated by prejudice?'],
      ['Is there evidence of arson or fire setting?'],
      ['Is there evidence of kidnap, hostage taking and false imprisonment?'],
      [
        'Has the prisoner said anything to indicate they are an increased risk when sharing a cell?',
        'Is the prisoner significantly vulnerable to assault by others?',
      ],
      ['Is there a healthcare assessment which indicates the prisoner is an increased risk?'],
      ['Is there new information from a healthcare assessment that indicates a change in cell sharing risk?'],
      ['Was the prisoner previously an in-patient at a special hospital or secure unit?'],
      ['Has the prisoner been diagnosed with a personality disorder?'],
      ['Is there any evidence that the prisoner wants to seriously harm or kill someone?'],
      ['Has any strange or unusual behaviour been observed?'],
      ['Is there clinical evidence of paranoid behaviour?'],
      [
        'Has the prisoner said anything that indicates an increased risk when sharing a cell?',
        'Is the prisoner significantly vulnerable to assault by others?',
      ],
      ['Is there evidence of repeated violence towards staff or other prisoners in custody?'],
      ['Has the prisoner or their cellmate frequently requested to change cell?'],
      ['Are there any other indicators to suggest the prisoner is high risk?'],
      ['Are there any other indicators to suggest the prisoner is high risk?'],
    ])

    const murderQuestion = steps[0].step.questions[0]
    expect(murderQuestion.validations()[0](undefined)).toContain('Select yes if')
    expect(
      murderQuestion.mutateAssessmentAnswers(
        {
          reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
          evidenceSources: [],
          offenceMurderManslaughter: true,
          offenceMurderManslaughterDetail: 'Existing details',
        },
        { offenceMurderManslaughter: 'NO' },
      ),
    ).toMatchObject({ offenceMurderManslaughter: false, offenceMurderManslaughterDetail: null })
  })

  it.each([
    [
      'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
      undefined,
      [
        'murder-and-assisting-suicide',
        'sexual-assault',
        'repeated-violence',
        'prejudice',
        'arson',
        'kidnap-hostage',
        'likely-to-harm-or-be-harmed',
        'healthcare-1',
        'other-indicators-1',
      ],
    ],
    ['SHORT_TERM_HIGH_RISK_REVIEW', undefined, []],
    [
      'NEW_OR_ADDITIONAL_INFORMATION',
      true,
      [
        'murder-and-assisting-suicide',
        'sexual-assault',
        'repeated-violence',
        'prejudice',
        'healthcare-3',
        'special-hospital-or-secure-unit',
        'personality-disorder',
        'other-indicators-3',
      ],
    ],
    ['NEW_OR_ADDITIONAL_INFORMATION', false, []],
    ['NEW_OR_ADDITIONAL_INFORMATION', undefined, []],
    [
      'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
      true,
      [
        'serious-harm',
        'strange-or-unusual-behaviour',
        'paranoid-behaviour',
        'increased-risk-and-vulnerability',
        'violence-towards-staff-or-prisoners',
        'requests-to-change-cell',
        'other-indicators-3',
      ],
    ],
    ['RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING', false, []],
    ['RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING', undefined, []],
  ] as const)(
    'includes the expected question pages for %s with MDT reviewed %s',
    (reviewReason, mdtReviewed, paths) => {
      const available = reviewSteps
        .slice(3)
        .filter(({ step }) => !step.removeIf({ reviewReason, mdtReviewed, evidenceSources: [] }))
      expect(available.map(({ path }) => path)).toEqual(paths)
    },
  )

  it('uses the review reason API values', () => {
    expect(reasonQuestion.items.map(item => item.value)).toEqual([
      'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
      'SHORT_TERM_HIGH_RISK_REVIEW',
      'NEW_OR_ADDITIONAL_INFORMATION',
      'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
    ])
    const attributes = reasonQuestion.componentAttributes(
      undefined,
      {},
      { reviewReason: null, evidenceSources: [] },
    ) as {
      items: { hint?: { text: string } }[]
    }
    expect(attributes.items[0].hint).toEqual({ text: reasonQuestion.items[0].hint })
    expect(
      reasonQuestion.mutateAssessmentAnswers(
        { reviewReason: null, evidenceSources: [] },
        { reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' },
      ),
    ).toEqual({
      reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
      evidenceSources: [],
    })
  })

  it('treats a legacy high rating as unspecified high risk and legacy standard as standard', () => {
    const rating: CsraDetailedRating = {
      prisonerNumber: 'A1234BC',
      status: 'COMPLETE',
      provisional: false,
      finalRating: 'HIGH',
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    }
    expect(availableReviewReasons(rating)).toEqual(reasonQuestion.items.map(item => item.value))
    expect(availableReviewReasons({ ...rating, finalRating: 'STANDARD' })).toEqual(
      reasonQuestion.items.slice(2).map(item => item.value),
    )
  })
})
