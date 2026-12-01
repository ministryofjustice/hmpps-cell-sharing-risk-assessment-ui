import nunjucks from 'nunjucks'
import { CsraReviewAnswers } from '../../../data/csraApiTypes'
import { evidenceSources } from '../reviewConfig'
import { validateStep } from '../stepSubmission'
import Step from '../step'
import ReviewEvidenceCheckbox from './reviewEvidenceCheckbox'

describe('ReviewEvidenceCheckbox', () => {
  beforeAll(() => {
    nunjucks.configure('node_modules/govuk-frontend/dist/', { autoescape: true })
  })

  const question = new ReviewEvidenceCheckbox(evidenceSources)
  const step = new Step({ questions: [question] })
  const answers: CsraReviewAnswers = {
    reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
    evidenceSources: [{ source: 'PNC' }, { source: 'OTHER', details: 'Staff record' }],
  }

  it('renders the supporting-information question, hint and restored selections', () => {
    const values = question.getFormValues(answers)
    const attributes = question.componentAttributes(undefined, values, answers)
    expect(attributes.fieldset.legend.text).toBe('Which evidence sources contain supporting information?')
    expect(attributes.hint).toEqual({ text: 'Select all that apply.' })
    expect(attributes.items.filter(item => item.checked).map(item => item.value)).toEqual(['PNC', 'OTHER'])
    expect(values.otherEvidenceDetail).toBe('Staff record')
    expect(attributes.items.find(item => item.value === 'OTHER').conditional.html).toContain('Staff record')
  })

  it('requires a source even when evidence was previously saved', () => {
    const result = validateStep(step, {}, question.getFormValues(answers))
    expect(result.errors).toEqual({ evidenceSources: { text: 'Select at least one evidence source' } })
    expect(result.values.evidenceSources).toBeUndefined()
  })

  it('requires the name of an Other source and retains the selected sources on errors', () => {
    const result = validateStep(
      step,
      { evidenceSources: ['PNC', 'OTHER'], otherEvidenceDetail: '  ' },
      question.getFormValues(answers),
    )
    expect(result.errors).toEqual({ otherEvidenceDetail: { text: 'Enter the name of the evidence source' } })
    expect(result.values.evidenceSources).toEqual(['PNC', 'OTHER'])
    expect(result.values.otherEvidenceDetail).toBe('  ')
  })

  it('trims and saves the name of a selected Other source', () => {
    const result = validateStep(
      step,
      { evidenceSources: ['DPS', 'OTHER'], otherEvidenceDetail: '  Staff record  ' },
      question.getFormValues(answers),
    )
    expect(result.errors).toEqual({})
    expect(question.mutateAssessmentAnswers(answers, result.newValues)).toEqual({
      reviewReason: answers.reviewReason,
      evidenceSources: [{ source: 'DPS' }, { source: 'OTHER', details: 'Staff record' }],
    })
  })

  it('discards Other details when the source is unticked', () => {
    const result = validateStep(
      step,
      { evidenceSources: 'PNC', otherEvidenceDetail: 'Do not save' },
      question.getFormValues(answers),
    )
    expect(result.errors).toEqual({})
    expect(question.mutateAssessmentAnswers(answers, result.newValues)).toEqual({
      reviewReason: answers.reviewReason,
      evidenceSources: [{ source: 'PNC' }],
    })
  })

  it('treats missing sources and unnamed Other evidence as unanswered', () => {
    expect(question.isAnswered({ ...answers, evidenceSources: [] })).toBe(false)
    expect(question.isAnswered({ ...answers, evidenceSources: [{ source: 'OTHER' }] })).toBe(false)
    expect(question.isAnswered({ ...answers, evidenceSources: [{ source: 'OTHER', details: '  ' }] })).toBe(false)
  })

  it('treats named Other evidence as answered', () => {
    expect(question.isAnswered(answers)).toBe(true)
  })
})
