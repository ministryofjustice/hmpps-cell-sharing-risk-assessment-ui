import request from 'supertest'
import { appWithAllRoutes, flashProvider, user } from './testutils/appSetup'
import { Role } from '../utils/roles'
import { CsraReview, CsraReviewAnswers, CsraReviewReason } from '../data/csraApiTypes'
import { csraRatingLabel } from '../utils/utils'

const prisoner = {
  prisonerNumber: 'A1234BC',
  firstName: 'JOHN',
  lastName: 'SMITH',
  dateOfBirth: '1972-02-03',
  prisonId: 'LEI',
  prisonName: 'Leeds (HMP)',
}
const overview = '/prisoner/A1234BC'
const base = `${overview}/review/review-123`
const review: CsraReview = {
  reviewId: 'review-123',
  prisonerNumber: prisoner.prisonerNumber,
  prisonId: 'LEI',
  status: 'IN_PROGRESS',
  interimResult: null,
  finalResult: null,
  stages: [
    {
      stage: 'FINAL',
      version: 3,
      answers: {
        reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
        evidenceSources: [{ source: 'PNC' }, { source: 'OTHER', details: 'Wing notes' }],
      },
    },
  ],
}

describe('review rating confirmation', () => {
  const csraService = {
    getReviewForEditing: jest.fn(),
    getCurrentRating: jest.fn(),
    submitFinalReview: jest.fn(),
    updateReviewAnswers: jest.fn(),
  }
  const services = {
    csraService,
    prisonerSearchService: { getPrisoner: jest.fn().mockResolvedValue(prisoner) },
    manageUsersService: { getUserCaseloads: jest.fn().mockResolvedValue({ caseloads: [{ id: 'LEI' }] }) },
    activeAgenciesService: { isPrisonActive: jest.fn().mockResolvedValue(true) },
  }
  const app = (roles = [Role.CSRA__REVIEW_EDIT, Role.CSRA__ASSESSMENT_EDIT]) =>
    appWithAllRoutes({
      services: services as never,
      userSupplier: () => ({ ...user, userRoles: roles }),
      activeCaseloadId: 'LEI',
    })
  const agentFor = async (rating: string, checksAnswers = false) => {
    const agent = request.agent(app())
    if (checksAnswers) await agent.get(`${base}/check-answers`).expect(200)
    await agent
      .post(`${base}/select-rating`)
      .type('form')
      .send({ selectedRating: rating })
      .expect(302)
      .expect('Location', `${base}/confirm-rating/${rating}`)
    return agent
  }
  const validValues = {
    reviewComment: '  Reviewed and agreed  ',
    nextReviewDate: '17/5/2099',
    mdtChairName: '  Sue Carter  ',
    riskTo: 'OTHER',
    RISK_TO_OTHER_DETAILS: '  Specific risk  ',
    vulnerabilities: 'NONE',
    VULNERABILITIES_NONE_DETAILS: 'Discard this',
  }

  beforeEach(() => {
    jest.clearAllMocks()
    csraService.getReviewForEditing.mockResolvedValue(review)
    csraService.getCurrentRating.mockResolvedValue({ finalRating: 'HIGH_SPECIFIC' })
    csraService.submitFinalReview.mockImplementation(async (_username, _prisonerNumber, _reviewId, payload) => ({
      finalRating: payload.rating,
    }))
    flashProvider.mockReturnValue([])
  })

  it.each(['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD'])('shows the %s fields in page order', async rating => {
    const agent = await agentFor(rating)
    const page = await agent.get(`${base}/confirm-rating/${rating}?referrer=reviews-in-progress`).expect(200)
    expect(page.text).toMatch(/<h1[^>]*>\s*Confirm CSRA rating\s*<\/h1>/)
    expect(page.text).toContain(csraRatingLabel(rating))
    expect(page.text).toContain('Prison number: A1234BC')
    expect(page.text).toContain('Date of birth: 3 February 1972')
    expect(page.text).toContain('John Smith')
    expect(page.text).toContain(`href="${base}/select-rating?referrer=reviews-in-progress"`)
    expect(page.text).toContain(`href="${overview}?referrer=reviews-in-progress"`)
    expect(page.text).toContain('data-prevent-double-click="true"')
    const fields = [
      ...(rating === 'HIGH_SPECIFIC' ? ['riskTo', 'vulnerabilities'] : []),
      'reviewComment',
      ...(rating !== 'STANDARD' ? ['nextReviewDate'] : []),
      'mdtChairName',
    ]
    const positions = fields.map(field => page.text.indexOf(`name="${field}"`))
    expect(positions.every(position => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(page.text.includes('name="nextReviewDate"')).toBe(rating !== 'STANDARD')
    expect(page.text.includes('name="riskTo"')).toBe(rating === 'HIGH_SPECIFIC')
    expect(page.text).not.toContain('Assessment comment')
  })

  it.each(['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD'])('validates empty %s fields in page order', async rating => {
    const agent = await agentFor(rating)
    const page = await agent.post(`${base}/confirm-rating/${rating}`).type('form').send({}).expect(200)
    const errors = [
      ...(rating === 'HIGH_SPECIFIC' ? ['riskTo', 'vulnerabilities'] : []),
      'reviewComment',
      ...(rating !== 'STANDARD' ? ['nextReviewDate'] : []),
      'mdtChairName',
    ]
    const links = [...page.text.matchAll(/href="#([^"]+)"/g)]
      .map(match => match[1])
      .filter(field => field !== 'main-content')
    expect(links).toEqual(errors)
    expect(page.text).toContain('Enter a review comment')
    expect(page.text).toContain('Enter the name of the multidisciplinary meeting chair')
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
  })

  it.each([
    ['17/5', 'Enter a full date'],
    ['tomorrow', 'Enter the date in the correct format'],
    ['31/2/2099', 'Enter a real date'],
    ['1/1/2000', 'Select an available date from the calendar'],
    [
      `${new Date().getDate()}/${new Date().getMonth() + 1}/${new Date().getFullYear()}`,
      'Select an available date from the calendar',
    ],
  ])('rejects date %s and retains the other inputs', async (nextReviewDate, error) => {
    const agent = await agentFor('HIGH_GENERAL')
    const page = await agent
      .post(`${base}/confirm-rating/HIGH_GENERAL`)
      .type('form')
      .send({ ...validValues, nextReviewDate })
      .expect(200)
    expect(page.text).toContain(error)
    expect(page.text).toContain('Reviewed and agreed')
    expect(page.text).toContain('value="Sue Carter"')
    expect(page.text).toContain(`value="${nextReviewDate}"`)
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
  })

  it('retains checkbox selections and details when conditional fields are missing', async () => {
    const agent = await agentFor('HIGH_SPECIFIC')
    const page = await agent
      .post(`${base}/confirm-rating/HIGH_SPECIFIC`)
      .type('form')
      .send({
        ...validValues,
        RISK_TO_OTHER_DETAILS: '',
        vulnerabilities: 'OTHER',
        VULNERABILITIES_OTHER_DETAILS: 'Notes',
      })
      .expect(200)
    expect(page.text).toContain('Enter details of who this person is a risk to')
    expect(page.text).toMatch(/name="riskTo"[^>]*value="OTHER"[^>]*checked/)
    expect(page.text).toMatch(/name="vulnerabilities"[^>]*value="OTHER"[^>]*checked/)
    expect(page.text).toContain('Notes')
    expect(page.text).toContain('Reviewed and agreed')
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
  })

  it.each([
    { riskTo: ['NONE', 'OTHER'], error: 'Select valid groups this person is a risk to' },
    { vulnerabilities: ['NONE', 'OTHER'], error: 'Select valid vulnerable or at risk groups' },
    { riskTo: 'INVALID', error: 'Select valid groups this person is a risk to' },
    { vulnerabilities: 'INVALID', error: 'Select valid vulnerable or at risk groups' },
    { vulnerabilities: 'OTHER', error: 'Enter details of why this person is vulnerable or at risk' },
    { reviewComment: ['bad', 'input'], error: 'Enter a review comment' },
    { mdtChairName: '   ', error: 'Enter the name of the multidisciplinary meeting chair' },
  ])('rejects invalid category or text input: $error', async ({ error, ...values }) => {
    const agent = await agentFor('HIGH_SPECIFIC')
    const page = await agent
      .post(`${base}/confirm-rating/HIGH_SPECIFIC`)
      .type('form')
      .send({ ...validValues, ...values })
      .expect(200)
    expect(page.text).toContain(error)
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
  })

  it.each(['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD'])(
    'confirms %s and discards inapplicable inputs',
    async rating => {
      const agent = await agentFor(rating)
      await agent
        .post(`${base}/confirm-rating/${rating}?referrer=reviews-in-progress`)
        .type('form')
        .send(validValues)
        .expect(302)
        .expect('Location', `${overview}?referrer=reviews-in-progress`)
      expect(csraService.submitFinalReview).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', {
        ...review.stages[0].answers,
        rating,
        prisonId: 'LEI',
        reviewComment: 'Reviewed and agreed',
        mdtChairName: 'Sue Carter',
        riskTo: rating === 'HIGH_SPECIFIC' ? [{ category: 'OTHER', details: 'Specific risk' }] : [],
        vulnerabilities: rating === 'HIGH_SPECIFIC' ? [{ category: 'NONE' }] : [],
        ...(rating !== 'STANDARD' ? { nextReviewDate: '2099-05-17' } : {}),
      })
      expect(flashProvider).toHaveBeenCalledWith('success', {
        title: 'CSRA rating confirmed',
        content: `John’s CSRA rating has been confirmed as ${csraRatingLabel(rating).toLowerCase()}.`,
      })
      await agent.post(`${base}/confirm-rating/${rating}`).type('form').send(validValues).expect(302)
      expect(csraService.submitFinalReview).toHaveBeenCalledTimes(1)
      await agent.get(`${base}/confirm-rating/${rating}`).expect(302).expect('Location', overview)
    },
  )

  it.each(
    (
      [
        'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
        'SHORT_TERM_HIGH_RISK_REVIEW',
        'NEW_OR_ADDITIONAL_INFORMATION',
        'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
      ] as CsraReviewReason[]
    ).flatMap(reviewReason => ['STANDARD', 'HIGH_GENERAL', 'HIGH_SPECIFIC'].map(rating => ({ reviewReason, rating }))),
  )('preserves saved answers for $reviewReason when confirming $rating', async ({ reviewReason, rating }) => {
    const checkedAnswers: Partial<Record<CsraReviewReason, Partial<CsraReviewAnswers>>> = {
      NEW_OR_ADDITIONAL_INFORMATION: {
        offenceMurderManslaughter: false,
        offenceAssistingSuicide: false,
        offenceSexualAssault: false,
        offenceRepeatedViolence: false,
        offencePrejudiceMotivated: false,
        healthcareIncreasedRisk: false,
        secureHospitalInpatient: false,
      },
      RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING: {
        wantsToHarmOrKill: false,
        strangeOrUnusualBehaviour: false,
        clinicalParanoidBehaviour: false,
        likelyToHarmCellmate: false,
        significantlyVulnerable: false,
        offenceRepeatedViolence: false,
        frequentCellChangeRequests: false,
      },
      SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW: {
        offenceMurderManslaughter: false,
        offenceAssistingSuicide: false,
        offenceSexualAssault: false,
        offenceRepeatedViolence: false,
        offencePrejudiceMotivated: false,
        offenceArson: false,
        offenceKidnapHostage: false,
        likelyToHarmCellmate: false,
        significantlyVulnerable: false,
        healthcareIncreasedRisk: false,
        otherHighRiskIndicators: false,
      },
    }
    const answers = {
      ...review.stages[0].answers,
      ...checkedAnswers[reviewReason],
      reviewReason,
      mdtReviewed: true,
      personalityDisorder: false,
      otherHighRiskIndicators: false,
    }
    csraService.getReviewForEditing.mockResolvedValue({ ...review, stages: [{ ...review.stages[0], answers }] })
    const agent = await agentFor(rating, reviewReason === 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW')
    await agent.get(`${base}/confirm-rating/${rating}`).expect(200)
    await agent.post(`${base}/confirm-rating/${rating}`).type('form').send(validValues).expect(302)
    expect(csraService.submitFinalReview.mock.calls[0][3]).toEqual(expect.objectContaining(answers))
  })

  describe('new or additional information review', () => {
    const type3Answers = {
      ...review.stages[0].answers,
      reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' as const,
      mdtReviewed: true,
      offenceMurderManslaughter: false,
      offenceAssistingSuicide: false,
      offenceSexualAssault: false,
      offenceRepeatedViolence: false,
      offencePrejudiceMotivated: false,
      healthcareIncreasedRisk: false,
      secureHospitalInpatient: false,
      personalityDisorder: false,
      otherHighRiskIndicators: false,
    }
    const withAnswers = (answers: object) =>
      csraService.getReviewForEditing.mockResolvedValue({ ...review, stages: [{ ...review.stages[0], answers }] })

    it('sends the user back to select a rating when an answer now makes high risk – general mandatory', async () => {
      withAnswers(type3Answers)
      const agent = await agentFor('STANDARD')
      withAnswers({ ...type3Answers, offenceSexualAssault: true, offenceSexualAssaultDetail: 'Evidence' })
      await agent.get(`${base}/confirm-rating/STANDARD`).expect(302).expect('Location', `${base}/select-rating`)
      await agent
        .post(`${base}/confirm-rating/STANDARD`)
        .type('form')
        .send(validValues)
        .expect(302)
        .expect('Location', `${base}/select-rating`)
      expect(csraService.submitFinalReview).not.toHaveBeenCalled()
    })

    it('sends the user back when a question is no longer answered', async () => {
      withAnswers(type3Answers)
      const agent = await agentFor('STANDARD')
      withAnswers({ ...type3Answers, personalityDisorder: null })
      await agent.get(`${base}/confirm-rating/STANDARD`).expect(302).expect('Location', `${base}/select-rating`)
      expect(csraService.submitFinalReview).not.toHaveBeenCalled()
    })
  })

  it.each(['get', 'post'] as const)('redirects direct %s access without a selected rating', async method => {
    await request(app())[method](`${base}/confirm-rating/STANDARD`).expect(302).expect('Location', overview)
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
  })

  it('cannot confirm a different rating, prisoner, closed review or completed review', async () => {
    const agent = await agentFor('STANDARD')
    await agent.get(`${base}/confirm-rating/HIGH_GENERAL`).expect(302).expect('Location', overview)
    csraService.getReviewForEditing.mockResolvedValue({ ...review, prisonerNumber: 'B1234CD' })
    await agent.get(`${base}/confirm-rating/STANDARD`).expect(404)
    csraService.getReviewForEditing.mockResolvedValue({ ...review, status: 'CLOSED' })
    await agent.post(`${base}/confirm-rating/STANDARD`).type('form').send(validValues).expect(409)
    csraService.getReviewForEditing.mockResolvedValue({ ...review, status: 'COMPLETE', finalResult: 'STANDARD' })
    await agent.post(`${base}/confirm-rating/STANDARD`).type('form').send(validValues).expect(302)
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
  })

  it('keeps selection on Back, discards confirmation inputs on Cancel and leaves the rating unchanged', async () => {
    const agent = await agentFor('HIGH_GENERAL')
    await agent.get(`${base}/confirm-rating/HIGH_GENERAL`).expect(200)
    const back = await agent.get(`${base}/select-rating`).expect(200)
    expect(back.text).toMatch(/value="HIGH_GENERAL"[^>]*checked/)
    await agent.get(overview).expect(200)
    const returned = await agent.get(`${base}/confirm-rating/HIGH_GENERAL`).expect(200)
    expect(returned.text).not.toContain('Reviewed and agreed')
    expect(csraService.submitFinalReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('renders the completed review card, due date and role-based start actions', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      finalRating: 'HIGH_GENERAL',
      assessmentType: 'REVIEW',
      ratingStage: 'FINAL',
      reviewId: 'review-123',
      assessmentComment: 'Reviewed and agreed',
      prisonName: 'Leeds (HMP)',
      finalDate: '2026-12-02',
      provisionalDate: '2026-11-01',
      nextReviewDate: '2099-05-17',
      riskTo: [],
      vulnerabilities: [],
      inProgress: null,
    })
    const page = await request(app()).get(overview).expect(200)
    expect(page.text).toContain('<span class="govuk-caption-m">Review</span>')
    expect(page.text).toContain('Review comment: Reviewed and agreed')
    expect(page.text).toContain('Reviewed at Leeds (HMP) on')
    expect(page.text).not.toContain('1 November 2026')
    expect(page.text).toContain('View full review')
    expect(page.text).toContain('Start assessment')
    expect(page.text).toContain('Start review')
    expect(page.text).toContain('Review due by')
    expect(page.text).not.toContain('Continue review')
    const readOnly = await request(app([])).get(overview).expect(200)
    expect(readOnly.text).not.toContain('Start assessment')
    expect(readOnly.text).not.toContain('Start review')
  })

  it('requires the reviewer role', async () => {
    await request(app([])).get(`${base}/confirm-rating/STANDARD`).expect(302).expect('Location', '/sign-out')
  })

  it('surfaces API errors and retains selection for retry without flashing success', async () => {
    const agent = await agentFor('STANDARD')
    csraService.submitFinalReview.mockRejectedValue(new Error('API unavailable'))
    await agent.post(`${base}/confirm-rating/STANDARD`).type('form').send(validValues).expect(500)
    await agent.get(`${base}/confirm-rating/STANDARD`).expect(200)
    expect(flashProvider).not.toHaveBeenCalledWith('success', expect.anything())
  })

  it('names the actual confirmed rating if another submission completed the review first', async () => {
    const agent = await agentFor('STANDARD')
    csraService.submitFinalReview.mockResolvedValue({ finalRating: 'HIGH_GENERAL' })
    await agent.post(`${base}/confirm-rating/STANDARD`).type('form').send(validValues).expect(302)
    expect(flashProvider).toHaveBeenCalledWith('success', {
      title: 'CSRA rating confirmed',
      content: 'John’s CSRA rating has been confirmed as high risk – general.',
    })
  })

  it('does not report success when the API response has no confirmed rating', async () => {
    const agent = await agentFor('STANDARD')
    csraService.submitFinalReview.mockResolvedValue({})
    await agent.post(`${base}/confirm-rating/STANDARD`).type('form').send(validValues).expect(500)
    expect(flashProvider).not.toHaveBeenCalledWith('success', expect.anything())
  })
})
