import request from 'supertest'
import { appWithAllRoutes, flashProvider, user } from './testutils/appSetup'
import { Role } from '../utils/roles'
import { CsraReview, CsraReviewAnswers } from '../data/csraApiTypes'
import { parseUkDate } from '../utils/utils'
import { reasonQuestion, reviewSteps } from '../lib/transactionFlow/reviewConfig'
import RadioQuestion from '../lib/transactionFlow/questionTypes/radio'
import YesNoWithDetailQuestion from '../lib/transactionFlow/questionTypes/yesNoWithDetail'
import TextAreaQuestion from '../lib/transactionFlow/questionTypes/textArea'
import Step from '../lib/transactionFlow/step'

const prisoner = {
  prisonerNumber: 'A1234BC',
  firstName: 'JOHN',
  lastName: 'SMITH',
  prisonId: 'LEI',
  prisonName: 'Leeds (HMP)',
  dateOfBirth: '1972-02-03',
}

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
        reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
        evidenceSources: [{ source: 'PNC' }],
        offenceMurderManslaughter: true,
        offenceMurderManslaughterDetail: 'Existing detail',
      },
    },
  ],
}

describe('review journey', () => {
  const csraService = {
    startCsraReview: jest.fn(),
    getReviewForEditing: jest.fn(),
    updateReviewAnswers: jest.fn(),
    submitInterimReviewRating: jest.fn(),
    getCurrentRating: jest.fn(),
  }
  const services = {
    csraService,
    prisonerSearchService: { getPrisoner: jest.fn().mockResolvedValue(prisoner) },
    manageUsersService: {
      getUserCaseloads: jest.fn().mockResolvedValue({
        username: user.username,
        active: true,
        accountType: 'GENERAL',
        activeCaseload: { id: 'LEI', name: 'Leeds (HMP)' },
        caseloads: [{ id: 'LEI', name: 'Leeds (HMP)' }],
      }),
    },
    activeAgenciesService: { isPrisonActive: jest.fn().mockResolvedValue(true) },
  }

  const app = (activeCaseloadId: string | (() => string | undefined) = 'LEI') => {
    const result = appWithAllRoutes({
      services: services as never,
      userSupplier: () => ({ ...user, userRoles: [Role.CSRA__REVIEW_EDIT] }),
      activeCaseloadId,
    })
    result.locals.feComponents = { sharedData: { activeCaseLoad: { caseLoadId: 'LEI' } } }
    return result
  }
  const base = '/prisoner/A1234BC/review'

  function expectQuestionBannerFullWidthAndTitleInTwoThirdsColumn(text: string) {
    expect(text).toMatch(/<div class="govuk-grid-column-full">\s*<div class="compact-prisoner-banner"/)
    const titleStart = text.indexOf('<h1')
    const columnStart = text.lastIndexOf('<div class="govuk-grid-column-two-thirds">', titleStart)
    const titleColumn = text.slice(columnStart, titleStart)
    const openDivs = titleColumn.match(/<div\b/g)?.length ?? 0
    const closedDivs = titleColumn.match(/<\/div>/g)?.length ?? 0
    expect(columnStart).toBeGreaterThan(-1)
    expect(openDivs).toBeGreaterThan(closedDivs)
  }

  function expectQuestionErrorSummaryInTwoThirdsColumn(text: string) {
    expect(text).toMatch(/<div class="govuk-grid-column-two-thirds">\s*<div class="govuk-error-summary"/)
  }

  beforeEach(() => {
    jest.clearAllMocks()
    csraService.startCsraReview.mockResolvedValue({ reviewId: 'review-123' })
    csraService.getReviewForEditing.mockResolvedValue(review)
    csraService.updateReviewAnswers.mockResolvedValue(review)
    csraService.submitInterimReviewRating.mockResolvedValue({})
    csraService.getCurrentRating.mockResolvedValue({ finalRating: 'HIGH_SPECIFIC', provisional: false })
    flashProvider.mockReturnValue([])
  })

  it('does not save after the active caseload changes and retains the previously saved answer', async () => {
    let activeCaseload = 'LEI'
    csraService.updateReviewAnswers.mockImplementationOnce(
      async (_username, _number, _id, _prisonId, version, answers) => {
        const saved = { ...review, stages: [{ stage: 'FINAL', version: version + 1, answers }] }
        csraService.getReviewForEditing.mockResolvedValue(saved)
        return saved
      },
    )
    const agent = request.agent(app(() => activeCaseload))
    await agent
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ version: '3', evidenceSources: 'PNC' })
      .expect(302)
    expect(csraService.updateReviewAnswers).toHaveBeenCalledTimes(1)

    activeCaseload = 'MDI'
    await agent
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ version: '4', evidenceSources: 'DPS' })
      .expect(302)
      .expect('Location', '/prisoner/A1234BC')
    expect(csraService.updateReviewAnswers).toHaveBeenCalledTimes(1)

    activeCaseload = 'LEI'
    const page = await agent.get(`${base}/review-123/evidence`).expect(200)
    expect(page.text).toMatch(/value="PNC"[^>]*checked/)
  })

  it.each([
    ['NEW_OR_ADDITIONAL_INFORMATION', 'murder-and-assisting-suicide'],
    ['RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING', 'serious-harm'],
  ] as const)('continues an interim %s review through its questions', async (reviewReason, firstQuestion) => {
    const interimReview: CsraReview = {
      ...review,
      interimResult: 'HIGH_GENERAL',
      stages: [
        { stage: 'INTERIM', version: 1, answers: { reviewReason, evidenceSources: [], mdtReviewed: false } },
        { stage: 'FINAL', version: 4, answers: { reviewReason: null, evidenceSources: [] } },
      ],
    }
    csraService.getReviewForEditing.mockResolvedValue(interimReview)
    const agent = request.agent(app())
    const saved = `${base}/review-123`
    await agent.get(saved).expect(302).expect('Location', `${saved}/evidence`)
    const evidence = await agent.get(`${saved}/evidence`).expect(200)
    expect(evidence.text).toContain('href="/prisoner/A1234BC"')
    await agent
      .post(`${saved}/evidence`)
      .type('form')
      .send({ version: '4', evidenceSources: 'PNC' })
      .expect(302)
      .expect('Location', `${saved}/${firstQuestion}`)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 4, {
      reviewReason,
      evidenceSources: [{ source: 'PNC' }],
      mdtReviewed: true,
    })
    expect(interimReview.stages[0].answers.mdtReviewed).toBe(false)
  })

  describe('when the prisoner is in transit', () => {
    const inTransit = { ...prisoner, prisonId: 'TRN', lastPrisonId: 'LEI' }

    beforeEach(() => {
      services.prisonerSearchService.getPrisoner.mockResolvedValue(inTransit)
    })

    afterEach(() => {
      services.prisonerSearchService.getPrisoner.mockResolvedValue(prisoner)
    })

    it.each([
      'reason',
      'multidisciplinary-team-review',
      'mdt-review-unavailable',
      'evidence',
      'interim-rating',
      'confirm-interim-rating',
    ])('sends the user back to the CSRA page from the new review page %s', async path => {
      await request(app()).get(`${base}/${path}`).expect(302).expect('Location', '/prisoner/A1234BC')
    })

    it('does not create a review when the prisoner leaves part way through starting one', async () => {
      services.prisonerSearchService.getPrisoner.mockResolvedValue(prisoner)
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
      await agent.get(`${base}/evidence`).expect(200)

      services.prisonerSearchService.getPrisoner.mockResolvedValue(inTransit)
      await agent
        .post(`${base}/evidence`)
        .type('form')
        .send({ evidenceSources: 'PNC' })
        .expect(302)
        .expect('Location', '/prisoner/A1234BC')

      expect(csraService.startCsraReview).not.toHaveBeenCalled()
    })

    it('still saves answers to a review in progress', async () => {
      await request(app())
        .post(`${base}/review-123/evidence`)
        .type('form')
        .send({ version: '3', evidenceSources: 'PNC' })
        .expect(302)

      expect(csraService.updateReviewAnswers).toHaveBeenCalledTimes(1)
    })
  })

  it('only creates a review when valid evidence and the selected reason are submitted together', async () => {
    const agent = request.agent(app())
    const reasonPage = await agent.get(`${base}/reason`)
    expect(reasonPage.status).toBe(200)
    expectQuestionBannerFullWidthAndTitleInTwoThirdsColumn(reasonPage.text)
    expect(reasonPage.text).toContain('What is the reason for the review?')
    expect(reasonPage.text).toMatch(/<h1[^>]*>\s*What is the reason for the review\?\s*<\/h1>/)
    expect(reasonPage.text.match(/<h1\b/g)).toHaveLength(1)
    expect(reasonPage.text).toMatch(/<p>\s*Choose the reason for reviewing the prisoner’s cell sharing risk\.\s*<\/p>/)
    const invalidReason = await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'INVALID' })
    expect(invalidReason.text).toContain('Select the reason for review')
    expectQuestionBannerFullWidthAndTitleInTwoThirdsColumn(invalidReason.text)
    expectQuestionErrorSummaryInTwoThirdsColumn(invalidReason.text)
    expect(invalidReason.text).toMatch(/<h1[^>]*>\s*What is the reason for the review\?\s*<\/h1>/)
    expect(invalidReason.text).toContain('Choose the reason for reviewing the prisoner’s cell sharing risk.')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    await agent
      .post(`${base}/reason`)
      .type('form')
      .send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
      .expect(302)
      .expect('Location', `${base}/multidisciplinary-team-review`)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    const evidencePage = await agent.get(`${base}/evidence`).expect(200)
    expect(evidencePage.text).toContain('Which evidence sources contain supporting information?')
    expect(evidencePage.text).toMatch(/<h1[^>]*>\s*Which evidence sources contain supporting information\?\s*<\/h1>/)
    expect(evidencePage.text.match(/<h1\b/g)).toHaveLength(1)
    expect(evidencePage.text).toMatch(/<legend[^>]*class="[^"]*govuk-visually-hidden[^"]*"[^>]*>/)
    expect(evidencePage.text).toMatch(/>\s*DPS\s*<\/label>/)
    const invalid = await agent.post(`${base}/evidence`).type('form').send({ evidenceSources: 'OTHER' }).expect(200)
    expect(invalid.text).toContain('Enter the name of the evidence source')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    const result = await agent
      .post(`${base}/evidence`)
      .type('form')
      .send({ evidenceSources: ['PNC', 'OTHER'], otherEvidenceDetail: '  Staff record  ' })
      .expect(302)
    expect(result.headers.location).toBe(`${base}/review-123/select-rating`)
    expect(csraService.startCsraReview).toHaveBeenCalledWith(user.username, 'A1234BC', 'LEI', {
      reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
      evidenceSources: [{ source: 'PNC' }, { source: 'OTHER', details: 'Staff record' }],
    })
  })

  it('starts the MDT-reviewed question flow and saves the answers as the user progresses', async () => {
    const agent = request.agent(app())
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' }).expect(302)
    await agent
      .post(`${base}/multidisciplinary-team-review`)
      .type('form')
      .send({ mdtReviewed: 'YES' })
      .expect(302)
      .expect('Location', `${base}/evidence`)

    await agent
      .post(`${base}/evidence`)
      .type('form')
      .send({ evidenceSources: 'PNC' })
      .expect(302)
      .expect('Location', `${base}/review-123/murder-and-assisting-suicide`)
    expect(csraService.startCsraReview).toHaveBeenCalledWith(user.username, 'A1234BC', 'LEI', {
      reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
      evidenceSources: [{ source: 'PNC' }],
      mdtReviewed: true,
    })

    const type3Review: CsraReview = {
      ...review,
      stages: [
        {
          ...review.stages[0],
          version: 3,
          answers: {
            reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
            evidenceSources: [{ source: 'PNC' }],
            mdtReviewed: true,
            offenceAssistingSuicideDetail: 'Old detail',
          },
        },
      ],
    }
    csraService.getReviewForEditing.mockResolvedValue(type3Review)

    const firstQuestion = await agent.get(`${base}/review-123/murder-and-assisting-suicide`).expect(200)
    expect(firstQuestion.text).toContain(
      'Is there any evidence of murder, manslaughter or a life-threatening assault on another prisoner while in custody?',
    )
    expect(firstQuestion.text).toContain('Is there any evidence of assisting a suicide while in custody?')
    expect(firstQuestion.text.match(/Provide details of the evidence/g)).toHaveLength(2)

    const unanswered = await agent
      .post(`${base}/review-123/murder-and-assisting-suicide`)
      .type('form')
      .send({ version: '3' })
      .expect(200)
    expect(unanswered.text).toContain('Select yes if there is evidence of murder')
    expect(unanswered.text).toContain('Select yes if there is evidence of assisting a suicide')

    const missingDetails = await agent
      .post(`${base}/review-123/murder-and-assisting-suicide`)
      .type('form')
      .send({ version: '3', offenceMurderManslaughter: 'YES', offenceAssistingSuicide: 'NO' })
      .expect(200)
    expect(missingDetails.text).toContain('Enter details of the evidence')
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()

    await agent
      .post(`${base}/review-123/murder-and-assisting-suicide`)
      .type('form')
      .send({
        version: '3',
        offenceMurderManslaughter: 'YES',
        offenceMurderManslaughterDetail: 'Murder evidence',
        offenceAssistingSuicide: 'NO',
      })
      .expect(302)
      .expect('Location', `${base}/review-123/sexual-assault`)
    expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(
      user.username,
      'A1234BC',
      'review-123',
      'LEI',
      3,
      expect.objectContaining({
        offenceMurderManslaughter: true,
        offenceMurderManslaughterDetail: 'Murder evidence',
        offenceAssistingSuicide: false,
        offenceAssistingSuicideDetail: null,
        mdtReviewed: true,
      }),
    )

    const savedEvidence = await agent.get(`${base}/review-123/evidence`).expect(200)
    expect(savedEvidence.text).toContain(`href="${base}/review-123/multidisciplinary-team-review"`)

    const backToMdt = await agent.get(`${base}/review-123/multidisciplinary-team-review`).expect(200)
    expect(backToMdt.text).toMatch(/value="YES"[^>]*checked/)
    expect(backToMdt.text).toMatch(/value="NO"/)
  })

  it('goes from the last new information question to check answers', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [{ ...review.stages[0], answers: { ...review.stages[0].answers, mdtReviewed: true } }],
    })
    await request(app())
      .post(`${base}/review-123/other-indicators-3`)
      .type('form')
      .send({ version: '3', otherHighRiskIndicators: 'NO' })
      .expect(302)
      .expect('Location', `${base}/review-123/check-answers`)
  })

  it('navigates through the type 3 healthcare question', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [{ ...review.stages[0], answers: { ...review.stages[0].answers, mdtReviewed: true } }],
    })
    const agent = request.agent(app())
    await agent
      .post(`${base}/review-123/prejudice`)
      .type('form')
      .send({ version: '3', offencePrejudiceMotivated: 'NO' })
      .expect(302)
      .expect('Location', `${base}/review-123/healthcare-3`)
    const page = await agent.get(`${base}/review-123/healthcare-3`).expect(200)
    expect(page.text).toContain(`href="${base}/review-123/prejudice"`)
    await agent
      .post(`${base}/review-123/healthcare-3`)
      .type('form')
      .send({ version: '3', healthcareIncreasedRisk: 'NO' })
      .expect(302)
      .expect('Location', `${base}/review-123/special-hospital-or-secure-unit`)
  })

  describe('MDT-reviewed recent change in behaviour or thinking review', () => {
    const type4Answers: CsraReviewAnswers = {
      reviewReason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
      evidenceSources: [{ source: 'PNC' }],
      mdtReviewed: true,
    }
    const type4Review = (answers: Partial<CsraReviewAnswers> = {}): CsraReview => ({
      ...review,
      stages: [{ stage: 'FINAL', version: 3, answers: { ...type4Answers, ...answers } }],
    })

    it('saves evidence as a new review and goes to the first question, with a back link to the MDT answer', async () => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING' })
      await agent
        .post(`${base}/multidisciplinary-team-review`)
        .type('form')
        .send({ mdtReviewed: 'YES' })
        .expect(302)
        .expect('Location', `${base}/evidence`)
      const evidence = await agent.get(`${base}/evidence`).expect(200)
      expect(evidence.text).toContain(`href="${base}/multidisciplinary-team-review"`)
      const mdt = await agent.get(`${base}/multidisciplinary-team-review`).expect(200)
      expect(mdt.text).toMatch(/value="YES"[^>]*checked/)
      await agent
        .post(`${base}/evidence`)
        .type('form')
        .send({ evidenceSources: 'PNC' })
        .expect(302)
        .expect('Location', `${base}/review-123/serious-harm`)
      expect(csraService.startCsraReview).toHaveBeenCalledWith(user.username, 'A1234BC', 'LEI', type4Answers)
    })

    it('updates the review already in progress when evidence is saved again', async () => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      await request(app())
        .post(`${base}/review-123/evidence`)
        .type('form')
        .send({ version: '3', evidenceSources: ['PNC', 'DPS'] })
        .expect(302)
        .expect('Location', `${base}/review-123/serious-harm`)
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
      expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 3, {
        ...type4Answers,
        evidenceSources: [{ source: 'PNC' }, { source: 'DPS' }],
      })
    })

    it.each([
      [
        'serious-harm',
        'evidence',
        'strange-or-unusual-behaviour',
        { wantsToHarmOrKill: 'YES', wantsToHarmOrKillDetail: 'Threats' },
      ],
      [
        'strange-or-unusual-behaviour',
        'serious-harm',
        'paranoid-behaviour',
        { strangeOrUnusualBehaviour: 'YES', strangeOrUnusualBehaviourDetail: 'Talking to himself' },
      ],
      [
        'paranoid-behaviour',
        'strange-or-unusual-behaviour',
        'increased-risk-and-vulnerability',
        { clinicalParanoidBehaviour: 'NO' },
      ],
      [
        'increased-risk-and-vulnerability',
        'paranoid-behaviour',
        'violence-towards-staff-or-prisoners',
        { likelyToHarmCellmate: 'NO', significantlyVulnerable: 'NO' },
      ],
      [
        'violence-towards-staff-or-prisoners',
        'increased-risk-and-vulnerability',
        'requests-to-change-cell',
        { offenceRepeatedViolence: 'NO' },
      ],
      [
        'requests-to-change-cell',
        'violence-towards-staff-or-prisoners',
        'other-indicators-3',
        { frequentCellChangeRequests: 'NO' },
      ],
      ['other-indicators-3', 'requests-to-change-cell', 'check-answers', { otherHighRiskIndicators: 'NO' }],
    ])('links %s back to %s and saves on to %s', async (path, previous, next, body) => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      const page = await request(app()).get(`${base}/review-123/${path}`).expect(200)
      expect(page.text).toContain(`href="${base}/review-123/${previous}"`)
      expect(page.text).toContain(`href="/prisoner/A1234BC"`)
      await request(app())
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', ...body })
        .expect(302)
        .expect('Location', `${base}/review-123/${next}`)
      expect(csraService.updateReviewAnswers).toHaveBeenCalledTimes(1)
    })

    it('shows the question wording, hints and detail labels', async () => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      const agent = request.agent(app())
      const seriousHarm = await agent.get(`${base}/review-123/serious-harm`).expect(200)
      expect(seriousHarm.text).toMatch(
        /<h1[^>]*>\s*Is there any evidence that the prisoner wants to seriously harm or kill someone\?\s*<\/h1>/,
      )
      expect(seriousHarm.text).toContain('Provide details of the evidence')
      const strange = await agent.get(`${base}/review-123/strange-or-unusual-behaviour`).expect(200)
      expect(strange.text).toMatch(/>\s*Provide details\s*</)
      const paranoid = await agent.get(`${base}/review-123/paranoid-behaviour`).expect(200)
      expect(paranoid.text).toContain('This must be confirmed by a healthcare assessment.')
      const increasedRisk = await agent.get(`${base}/review-123/increased-risk-and-vulnerability`).expect(200)
      expect(increasedRisk.text).toContain(
        'Has the prisoner said anything that indicates an increased risk when sharing a cell?',
      )
      expect(increasedRisk.text).toContain('Provide details of what the prisoner said')
      expect(increasedRisk.text).toContain('Provide details of why the prisoner is at risk')
      const violence = await agent.get(`${base}/review-123/violence-towards-staff-or-prisoners`).expect(200)
      expect(violence.text).toContain(
        'Including in other establishments or previous custody towards either staff or other prisoners.',
      )
      const cellChange = await agent.get(`${base}/review-123/requests-to-change-cell`).expect(200)
      expect(cellChange.text).toContain('Has the prisoner or their cellmate frequently requested to change cell?')
    })

    it('shows both errors on the increased risk page and keeps what was entered', async () => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      const unanswered = await request(app())
        .post(`${base}/review-123/increased-risk-and-vulnerability`)
        .type('form')
        .send({ version: '3' })
        .expect(200)
      expect(unanswered.text).toContain(
        'Select yes if the prisoner has said anything that indicates an increased risk when sharing a cell',
      )
      expect(unanswered.text).toContain('Select yes if the prisoner is significantly vulnerable to assault by others')

      const missingDetails = await request(app())
        .post(`${base}/review-123/increased-risk-and-vulnerability`)
        .type('form')
        .send({ version: '3', likelyToHarmCellmate: 'YES', significantlyVulnerable: 'YES' })
        .expect(200)
      expect(missingDetails.text).toContain('Enter details of what the prisoner said')
      expect(missingDetails.text).toContain('Enter details of why the prisoner is at risk')
      expect(missingDetails.text).toMatch(/value="YES"[^>]*checked/)
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
    })

    it.each([
      ['serious-harm', 'Select yes if there is any evidence that the prisoner wants to seriously harm or kill someone'],
      ['strange-or-unusual-behaviour', 'Select yes if any strange or unusual behaviour has been observed'],
      ['paranoid-behaviour', 'Select yes if there is clinical evidence of paranoid behaviour'],
      [
        'violence-towards-staff-or-prisoners',
        'Select yes if there is evidence of repeated violence towards staff or other prisoners in custody',
      ],
      [
        'requests-to-change-cell',
        'Select yes if the prisoner or their cellmate has frequently requested to change cell',
      ],
    ])('requires %s to be answered', async (path, error) => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      const page = await request(app())
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3' })
        .expect(200)
      expect(page.text).toContain(error)
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
    })

    it.each([
      ['serious-harm', 'wantsToHarmOrKill', 'Enter details of the evidence'],
      ['strange-or-unusual-behaviour', 'strangeOrUnusualBehaviour', 'Enter details'],
      ['paranoid-behaviour', 'clinicalParanoidBehaviour', 'Enter details of the evidence'],
      ['violence-towards-staff-or-prisoners', 'offenceRepeatedViolence', 'Enter details of the evidence'],
      ['requests-to-change-cell', 'frequentCellChangeRequests', 'Enter details'],
    ])('requires details when %s is answered Yes', async (path, field, error) => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      const page = await request(app())
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', [field]: 'YES' })
        .expect(200)
      expect(page.text).toContain(error)
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
    })

    it('does not save details typed before the answer changed to No, and shows saved answers on return', async () => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      await request(app())
        .post(`${base}/review-123/serious-harm`)
        .type('form')
        .send({ version: '3', wantsToHarmOrKill: 'NO', wantsToHarmOrKillDetail: 'Typed then changed' })
        .expect(302)
      const saved = csraService.updateReviewAnswers.mock.calls[0][5]
      expect(saved).toMatchObject({ ...type4Answers, wantsToHarmOrKill: false })
      expect(saved.wantsToHarmOrKillDetail).toBeFalsy()

      csraService.getReviewForEditing.mockResolvedValue(
        type4Review({ strangeOrUnusualBehaviour: true, strangeOrUnusualBehaviourDetail: 'Saved detail' }),
      )
      const page = await request(app()).get(`${base}/review-123/strange-or-unusual-behaviour`).expect(200)
      expect(page.text).toMatch(/value="YES"[^>]*checked/)
      expect(page.text).toContain('Saved detail')
    })

    it('does not show the questions of other review types', async () => {
      csraService.getReviewForEditing.mockResolvedValue(type4Review())
      await request(app()).get(`${base}/review-123/murder-and-assisting-suicide`).expect(404)
      await request(app()).get(`${base}/review-123/likely-to-harm-or-be-harmed`).expect(404)
      await request(app()).get(`${base}/review-123/repeated-violence`).expect(404)
    })

    describe('check answers and rating', () => {
      const saved = `${base}/review-123`
      const answered: Partial<CsraReviewAnswers> = {
        evidenceSources: [{ source: 'PNC' }, { source: 'OTHER', details: 'Wing notes' }, { source: 'DPS' }],
        wantsToHarmOrKill: true,
        wantsToHarmOrKillDetail: 'Threatened his cellmate',
        strangeOrUnusualBehaviour: false,
        clinicalParanoidBehaviour: false,
        likelyToHarmCellmate: false,
        significantlyVulnerable: true,
        significantlyVulnerableDetail: 'Debt',
        offenceRepeatedViolence: false,
        frequentCellChangeRequests: false,
        otherHighRiskIndicators: false,
      }
      const rowValues = (html: string) =>
        [...html.matchAll(/<dd class="govuk-summary-list__value">\s*([\s\S]*?)\s*<\/dd>/g)].map(match => match[1])

      beforeEach(() => csraService.getReviewForEditing.mockResolvedValue(type4Review(answered)))

      it('shows the reason, evidence and all eight answers with links to change them', async () => {
        const page = await request(app()).get(`${saved}/check-answers`).expect(200)
        expect(page.text).toMatch(/<h1[^>]*>\s*Check answers before you confirm a CSRA rating\s*<\/h1>/)
        expect(page.text).toContain(`href="${saved}/other-indicators-3"`)

        const reason = page.text.slice(
          page.text.indexOf('data-qa="review-reason"'),
          page.text.indexOf('data-qa="evidence-sources"'),
        )
        expect(rowValues(reason)).toEqual(['Recent change in behaviour or thinking'])
        expect(reason).not.toContain('Change')
        expect(rowValues(page.text)[1]).toBe('DPS<br>PNC<br>Other – Wing notes')

        const questionsStart = page.text.indexOf('data-qa="review-questions"')
        const questions = page.text.slice(questionsStart, page.text.indexOf('</dl>', questionsStart))
        expect(
          [...questions.matchAll(/<dt class="govuk-summary-list__key">\s*([\s\S]*?)\s*<\/dt>/g)].map(m => m[1]),
        ).toEqual([
          'Is there any evidence that the prisoner wants to seriously harm or kill someone?',
          'Has any strange or unusual behaviour been observed?',
          'Is there clinical evidence of paranoid behaviour?',
          'Has the prisoner said anything that indicates an increased risk when sharing a cell?',
          'Is the prisoner significantly vulnerable to assault by others?',
          'Is there evidence of repeated violence towards staff or other prisoners in custody?',
          'Has the prisoner or their cellmate frequently requested to change cell?',
          'Are there any other indicators to suggest the prisoner is high risk?',
        ])
        expect(rowValues(questions)).toEqual([
          'Yes – Threatened his cellmate',
          'No',
          'No',
          'No',
          'Yes – Debt',
          'No',
          'No',
          'No',
        ])
        expect([...questions.matchAll(/href="([^"]+)"/g)].map(m => m[1])).toEqual(
          [
            'serious-harm',
            'strange-or-unusual-behaviour',
            'paranoid-behaviour',
            'increased-risk-and-vulnerability',
            'increased-risk-and-vulnerability',
            'violence-towards-staff-or-prisoners',
            'requests-to-change-cell',
            'other-indicators-3',
          ].map(path => `${saved}/${path}?returnTo=check-answers`),
        )
        expect(page.text).toMatch(new RegExp(`href="${saved}/select-rating"[^>]*>\\s*Continue to rating\\s*<`))
        expect(page.text).toContain(`href="/prisoner/A1234BC"`)
      })

      it('redirects to the overview when a question is unanswered', async () => {
        csraService.getReviewForEditing.mockResolvedValue(
          type4Review({ ...answered, frequentCellChangeRequests: null }),
        )
        await request(app()).get(`${saved}/check-answers`).expect(302).expect('Location', '/prisoner/A1234BC')
      })

      it('offers all three ratings, with a back link to check answers', async () => {
        const page = await request(app()).get(`${saved}/select-rating`).expect(200)
        expect(page.text).toMatch(/<h1[^>]*>\s*Select a CSRA rating\s*<\/h1>/)
        expect(page.text.match(/name="selectedRating" type="radio"/g)).toHaveLength(3)
        expect(page.text).toContain(`href="${saved}/check-answers"`)
        await request(app())
          .post(`${saved}/select-rating`)
          .type('form')
          .send({ selectedRating: 'STANDARD' })
          .expect(302)
          .expect('Location', `${saved}/confirm-rating/STANDARD`)
      })
    })
  })

  it('does not show recent change in behaviour questions for other review types', async () => {
    await request(app()).get(`${base}/review-123/serious-harm`).expect(404)
  })

  it('redirects to the reason if no reason was selected', async () => {
    await request(app()).get(`${base}/evidence`).expect(302).expect('Location', `${base}/reason`)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
  })

  it.each([['PNC', 'PNC'], ['INVALID']])(
    'rejects invalid or duplicate evidence sources %s',
    async (...evidenceSources) => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
      const response = await agent.post(`${base}/evidence`).type('form').send({ evidenceSources }).expect(200)
      expect(response.text).toContain('Select valid evidence sources')
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
    },
  )

  it('requires review edit permission', async () => {
    const instance = appWithAllRoutes({
      services: services as never,
      userSupplier: () => ({ ...user, userRoles: [] }),
      activeCaseloadId: 'LEI',
    })
    await request(instance).get(`${base}/reason`).expect(302).expect('Location', '/sign-out')
    await request(instance).get(`${base}/multidisciplinary-team-review`).expect(302).expect('Location', '/sign-out')
    await request(instance).get(`${base}/interim-rating`).expect(302).expect('Location', '/sign-out')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
  })

  it.each([
    ['STANDARD', false, 'FINAL', ['NEW_OR_ADDITIONAL_INFORMATION', 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING']],
    ['HIGH_GENERAL', false, 'FINAL', ['SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW', 'SHORT_TERM_HIGH_RISK_REVIEW']],
    [
      'HIGH_SPECIFIC',
      false,
      'FINAL',
      [
        'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
        'SHORT_TERM_HIGH_RISK_REVIEW',
        'NEW_OR_ADDITIONAL_INFORMATION',
        'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
      ],
    ],
    [
      'STANDARD',
      true,
      'PROVISIONAL',
      [
        'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
        'SHORT_TERM_HIGH_RISK_REVIEW',
        'NEW_OR_ADDITIONAL_INFORMATION',
        'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
      ],
    ],
    [
      'HIGH_GENERAL',
      true,
      'INTERIM',
      [
        'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
        'SHORT_TERM_HIGH_RISK_REVIEW',
        'NEW_OR_ADDITIONAL_INFORMATION',
        'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
      ],
    ],
  ])(
    'shows the allowed reasons in order for %s (inherited: %s, stage: %s)',
    async (rating, inherited, stage, reasons) => {
      csraService.getCurrentRating.mockResolvedValue({
        finalRating: stage === 'FINAL' ? rating : null,
        provisionalRating: stage === 'FINAL' ? null : rating,
        inheritedAfterTransfer: inherited,
        ratingStage: stage,
      })
      const response = await request(app()).get(`${base}/reason`).expect(200)
      const options = [...response.text.matchAll(/name="reviewReason" type="radio" value="([^"]+)"/g)].map(
        match => match[1],
      )
      expect(options).toEqual(reasons)
      expect(response.text).toContain('Continue')
      reasonQuestion.items.forEach(option => {
        if (reasons.includes(option.value)) expect(response.text).toContain(option.hint)
      })
    },
  )

  it.each([
    ['SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW', 'evidence'],
    ['SHORT_TERM_HIGH_RISK_REVIEW', 'evidence'],
    ['NEW_OR_ADDITIONAL_INFORMATION', 'multidisciplinary-team-review'],
    ['RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING', 'multidisciplinary-team-review'],
  ])('stages %s without creating a review and navigates to %s', async (reason, next) => {
    const agent = request.agent(app())
    await agent
      .post(`${base}/reason`)
      .type('form')
      .send({ reviewReason: reason })
      .expect(302)
      .expect('Location', `${base}/${next}`)
    const page = await agent.get(`${base}/${next}`).expect(200)
    if (next === 'evidence') {
      expect(page.text).toContain('Which evidence sources contain supporting information?')
    } else if (next === 'multidisciplinary-team-review') {
      expect(page.text).toContain('Has a multidisciplinary team reviewed the prisoner&#39;s cell sharing risk?')
    }
    expect(page.text).toContain(`href="${base}/reason"`)
    expect(page.text).toContain('href="/prisoner/A1234BC"')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('creates a scheduled review after saving evidence and progresses through all review questions', async () => {
    const agent = request.agent(app())
    await agent
      .post(`${base}/reason`)
      .type('form')
      .send({ reviewReason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW' })
      .expect(302)
      .expect('Location', `${base}/evidence`)
    const answers: CsraReviewAnswers = {
      reviewReason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
      evidenceSources: [{ source: 'PNC' }],
    }
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [{ stage: 'FINAL', version: 3, answers }],
    })
    await agent
      .post(`${base}/evidence?referrer=reviews-in-progress`)
      .type('form')
      .send({ evidenceSources: 'PNC' })
      .expect(302)
      .expect('Location', `${base}/review-123/murder-and-assisting-suicide?referrer=reviews-in-progress`)
    expect(csraService.startCsraReview).toHaveBeenCalledWith(user.username, 'A1234BC', 'LEI', answers)
    const page = await agent
      .get(`${base}/review-123/murder-and-assisting-suicide?referrer=reviews-in-progress`)
      .expect(200)
    expect(page.text).toContain('Is there any evidence of assisting a suicide while in custody?')
    expect(page.text).not.toContain('The questions for this review are not yet available.')
    expect(page.text).toContain(`href="${base}/review-123/evidence?referrer=reviews-in-progress"`)
    expect(page.text).toContain('href="/prisoner/A1234BC?referrer=reviews-in-progress"')
    const evidence = await agent.get(`${base}/review-123/evidence`).expect(200)
    expect(evidence.text).toMatch(/value="PNC"[^>]*checked/)
    await agent
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ evidenceSources: 'PNC', version: '3' })
      .expect(302)
      .expect('Location', `${base}/review-123/murder-and-assisting-suicide`)
    expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(
      user.username,
      'A1234BC',
      'review-123',
      'LEI',
      3,
      answers,
    )

    const questionPages = [
      [
        'murder-and-assisting-suicide',
        {
          offenceMurderManslaughter: 'YES',
          offenceMurderManslaughterDetail: 'Murder evidence',
          offenceAssistingSuicide: 'NO',
        },
        'sexual-assault',
      ],
      ['sexual-assault', { offenceSexualAssault: 'NO' }, 'repeated-violence'],
      ['repeated-violence', { offenceRepeatedViolence: 'NO' }, 'prejudice'],
      ['prejudice', { offencePrejudiceMotivated: 'NO' }, 'arson'],
      ['arson', { offenceArson: 'NO' }, 'kidnap-hostage'],
      ['kidnap-hostage', { offenceKidnapHostage: 'NO' }, 'likely-to-harm-or-be-harmed'],
      ['likely-to-harm-or-be-harmed', { likelyToHarmCellmate: 'NO', significantlyVulnerable: 'NO' }, 'healthcare-1'],
      ['healthcare-1', { healthcareIncreasedRisk: 'NO' }, 'other-indicators-1'],
      ['other-indicators-1', { otherHighRiskIndicators: 'NO' }, 'check-answers'],
    ] as const
    let previous = 'evidence'
    /* eslint-disable no-await-in-loop -- Follow the question journey in page order. */
    for (const [path, values, next] of questionPages) {
      const question = await agent.get(`${base}/review-123/${path}`).expect(200)
      expect(question.text).toContain(`href="${base}/review-123/${previous}"`)
      await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ ...values, version: '3' })
        .expect(302)
        .expect('Location', `${base}/review-123/${next}`)
      previous = path
    }
    /* eslint-enable no-await-in-loop */
    expect(csraService.updateReviewAnswers).toHaveBeenCalledTimes(10)
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [
        {
          stage: 'FINAL',
          version: 3,
          answers: {
            ...answers,
            offenceMurderManslaughter: true,
            offenceMurderManslaughterDetail: 'Murder evidence',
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
        },
      ],
    })
    const checkAnswers = await agent.get(`${base}/review-123/check-answers?referrer=reviews-in-progress`).expect(200)
    expect(checkAnswers.text).toContain('Check answers before you confirm a CSRA rating')
    const selectRating = await agent.get(`${base}/review-123/select-rating?referrer=reviews-in-progress`).expect(200)
    expect(selectRating.text).toContain(`href="${base}/review-123/check-answers?referrer=reviews-in-progress"`)
    expect(selectRating.text).toContain(
      'Based on their offence history, the prisoner must be high risk – general until the offender manager provides evidence that risk has clearly and permanently reduced.',
    )
    expect(selectRating.text.match(/name="selectedRating" type="radio"/g)).toHaveLength(3)
    await agent
      .post(`${base}/review-123/select-rating`)
      .type('form')
      .send({ selectedRating: 'STANDARD' })
      .expect(302)
      .expect('Location', `${base}/review-123/confirm-rating/STANDARD`)
    const invalidRating = await agent.post(`${base}/review-123/select-rating`).type('form').send({}).expect(200)
    expect(invalidRating.text).toContain(`href="${base}/review-123/check-answers"`)
    await agent.get(`${base}/review-123/special-hospital-or-secure-unit`).expect(404)
    await agent.get(`${base}/review-123/personality-disorder`).expect(404)
  })

  it.each([
    ['arson', 'offenceArson', 'of the evidence', {}],
    ['kidnap-hostage', 'offenceKidnapHostage', 'of the evidence', {}],
    [
      'likely-to-harm-or-be-harmed',
      'likelyToHarmCellmate',
      'of what the prisoner said',
      { significantlyVulnerable: 'NO' },
    ],
    [
      'likely-to-harm-or-be-harmed',
      'significantlyVulnerable',
      'of why the prisoner is at risk',
      { likelyToHarmCellmate: 'NO' },
    ],
  ] as const)(
    'validates and saves %s details for %s in scheduled reviews',
    async (path, field, detailText, otherValues) => {
      const answers: CsraReviewAnswers = {
        reviewReason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
        evidenceSources: [{ source: 'PNC' }],
      }
      csraService.getReviewForEditing.mockResolvedValue({
        ...review,
        stages: [{ ...review.stages[0], answers }],
      })
      const agent = request.agent(app())
      const page = await agent.get(`${base}/review-123/${path}`).expect(200)
      expect(page.text).toContain(`Provide details ${detailText}`)
      const unanswered = await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', ...otherValues })
        .expect(200)
      expect(unanswered.text).toContain('Select yes if')
      const missingDetails = await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', ...otherValues, [field]: 'YES' })
        .expect(200)
      expect(missingDetails.text).toContain(`Enter details ${detailText}`)
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
      await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', ...otherValues, [field]: 'YES', [`${field}Detail`]: 'Evidence notes' })
        .expect(302)
      expect(csraService.updateReviewAnswers).toHaveBeenLastCalledWith(
        user.username,
        'A1234BC',
        'review-123',
        'LEI',
        3,
        expect.objectContaining({ [field]: true, [`${field}Detail`]: 'Evidence notes' }),
      )
      csraService.getReviewForEditing.mockResolvedValue({
        ...review,
        stages: [
          {
            ...review.stages[0],
            answers: { ...answers, [field]: true, [`${field}Detail`]: 'Evidence notes' },
          },
        ],
      })
      await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', ...otherValues, [field]: 'NO', [`${field}Detail`]: 'Discard this' })
        .expect(302)
      expect(csraService.updateReviewAnswers).toHaveBeenLastCalledWith(
        user.username,
        'A1234BC',
        'review-123',
        'LEI',
        3,
        expect.objectContaining({ [field]: false, [`${field}Detail`]: null }),
      )
      csraService.getReviewForEditing.mockResolvedValue({
        ...review,
        stages: [
          {
            ...review.stages[0],
            answers: { ...answers, reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION', mdtReviewed: true },
          },
        ],
      })
      await agent.get(`${base}/review-123/${path}`).expect(404)
    },
  )

  it.each([
    {
      reason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
      path: 'healthcare-1',
      otherPath: 'healthcare-3',
      field: 'healthcareIncreasedRisk',
      question: 'Is there a healthcare assessment which indicates the prisoner is an increased risk?',
      required: 'Select whether there is a healthcare assessment that indicates the prisoner is an increased risk',
      detail: 'of the risk identified in the healthcare assessment',
    },
    {
      reason: 'NEW_OR_ADDITIONAL_INFORMATION',
      path: 'healthcare-3',
      otherPath: 'healthcare-1',
      field: 'healthcareIncreasedRisk',
      question: 'Is there new information from a healthcare assessment that indicates a change in cell sharing risk?',
      required:
        'Select yes if there is new information from a healthcare assessment that indicates a change in cell sharing risk',
      detail: '',
    },
    ...(
      [
        ['SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW', 'other-indicators-1', 'other-indicators-3', true],
        ['NEW_OR_ADDITIONAL_INFORMATION', 'other-indicators-3', 'other-indicators-1', false],
        ['RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING', 'other-indicators-3', 'other-indicators-1', false],
      ] as const
    ).map(([reason, path, otherPath, hint]) => ({
      reason,
      path,
      otherPath,
      field: 'otherHighRiskIndicators',
      question: 'Are there any other indicators to suggest the prisoner is high risk?',
      required: 'Select whether there are any other indicators to suggest the prisoner is high risk',
      detail: 'of the other risk indicators',
      hint,
    })),
  ] as const)(
    'renders, validates and saves $path for $reason',
    async ({ reason, path, otherPath, field, question, required, detail, ...options }) => {
      const answers: CsraReviewAnswers = {
        reviewReason: reason,
        evidenceSources: [{ source: 'PNC' }],
        mdtReviewed: true,
      }
      const setAnswers = (saved: CsraReviewAnswers) =>
        csraService.getReviewForEditing.mockResolvedValue({
          ...review,
          stages: [{ ...review.stages[0], answers: saved }],
        })
      setAnswers(answers)
      const agent = request.agent(app())
      const page = await agent.get(`${base}/review-123/${path}`).expect(200)
      expect(page.text).toContain(question)
      expect(page.text).toContain(`Provide details${detail ? ` ${detail}` : ''}`)
      if ('hint' in options && options.hint) expect(page.text).toContain('This includes officer observation.')
      else expect(page.text).not.toContain('This includes officer observation.')
      await agent.get(`${base}/review-123/${otherPath}`).expect(404)

      const missingAnswer = await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3' })
        .expect(200)
      expect(missingAnswer.text).toContain(required)
      const missingDetails = await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', [field]: 'YES' })
        .expect(200)
      expect(missingDetails.text).toContain(`Enter details${detail ? ` ${detail}` : ''}`)
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()

      await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', [field]: 'YES', [`${field}Detail`]: 'Saved notes' })
        .expect(302)
      expect(csraService.updateReviewAnswers).toHaveBeenLastCalledWith(
        user.username,
        'A1234BC',
        'review-123',
        'LEI',
        3,
        expect.objectContaining({ [field]: true, [`${field}Detail`]: 'Saved notes' }),
      )
      setAnswers({ ...answers, [field]: true, [`${field}Detail`]: 'Saved notes' })
      const savedPage = await agent.get(`${base}/review-123/${path}`).expect(200)
      expect(savedPage.text).toContain('Saved notes')
      await agent
        .post(`${base}/review-123/${path}`)
        .type('form')
        .send({ version: '3', [field]: 'NO', [`${field}Detail`]: 'Discarded notes' })
        .expect(302)
      expect(csraService.updateReviewAnswers).toHaveBeenLastCalledWith(
        user.username,
        'A1234BC',
        'review-123',
        'LEI',
        3,
        expect.objectContaining({ [field]: false, [`${field}Detail`]: null }),
      )
    },
  )

  it('does not expose offences for other review reasons or the removed scheduled-review page', async () => {
    await request(app()).get(`${base}/review-123/offences`).expect(404)
    await request(app()).get(`${base}/review-123/scheduled-review`).expect(404)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it.each(['NEW_OR_ADDITIONAL_INFORMATION', 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING'])(
    'stages the MDT answer for %s without saving a review',
    async reason => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: reason }).expect(302)
      const invalid = await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({}).expect(200)
      expect(invalid.text).toContain('Select yes if a multidisciplinary team has reviewed')
      expectQuestionBannerFullWidthAndTitleInTwoThirdsColumn(invalid.text)
      await agent
        .post(`${base}/multidisciplinary-team-review`)
        .type('form')
        .send({ mdtReviewed: 'NO' })
        .expect(302)
        .expect('Location', `${base}/interim-rating`)
      const interim = await agent.get(`${base}/interim-rating`).expect(200)
      expect(interim.text).toContain('The prisoner must not share a cell with anyone')
      expect(interim.text).toContain('Continue with interim rating')
      const back = await agent.get(`${base}/multidisciplinary-team-review`).expect(200)
      expect(back.text).toMatch(/value="NO"[^>]*checked/)
      await agent
        .post(`${base}/multidisciplinary-team-review`)
        .type('form')
        .send({ mdtReviewed: 'YES' })
        .expect(302)
        .expect('Location', `${base}/evidence`)
      await agent.get(`${base}/interim-rating`).expect(302).expect('Location', `${base}/multidisciplinary-team-review`)
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
    },
  )

  it('rejects invalid MDT answers and does not allow skipping the question', async () => {
    const agent = request.agent(app())
    await agent.get(`${base}/multidisciplinary-team-review`).expect(302).expect('Location', `${base}/reason`)
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
    await agent.get(`${base}/interim-rating`).expect(302).expect('Location', `${base}/multidisciplinary-team-review`)
    const invalid = await agent
      .post(`${base}/multidisciplinary-team-review`)
      .type('form')
      .send({ mdtReviewed: 'INVALID' })
      .expect(200)
    expect(invalid.text).toContain('Select yes if a multidisciplinary team has reviewed')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
  })

  it('validates and confirms a high general interim rating exactly once', async () => {
    const agent = request.agent(app())
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' }).expect(302)
    await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' }).expect(302)
    await agent.get(`${base}/interim-rating`).expect(200)
    await agent.get(`${base}/confirm-interim-rating`).expect(200)

    const blank = await agent.post(`${base}/confirm-interim-rating`).type('form').send({}).expect(200)
    expectQuestionBannerFullWidthAndTitleInTwoThirdsColumn(blank.text)
    expect(blank.text).toContain('Enter a reason for the interim rating')
    expect(blank.text).toContain('Enter or select a date')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()

    const pastDate = await agent
      .post(`${base}/confirm-interim-rating`)
      .type('form')
      .send({ interimRatingReason: 'Urgent risk concern', nextReviewDate: '1/1/2000' })
      .expect(200)
    expect(pastDate.text).toContain('Select an available date from the calendar')
    expect(pastDate.text).toContain('Urgent risk concern')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    await agent.get(`${base}/interim-rating`).expect(200)
    const restored = await agent.get(`${base}/confirm-interim-rating`).expect(200)
    expect(restored.text).toContain('Urgent risk concern')
    expect(restored.text).toContain('value="1/1/2000"')

    const nextReviewDate = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
    }).format(new Date(Date.now() + 5 * 24 * 60 * 60 * 1000))
    await agent
      .post(`${base}/confirm-interim-rating`)
      .type('form')
      .send({ interimRatingReason: 'Urgent risk concern', nextReviewDate })
      .expect(302)
      .expect('Location', `${base}/interim-rating-confirmed`)

    expect(csraService.startCsraReview).toHaveBeenCalledTimes(1)
    expect(csraService.startCsraReview).toHaveBeenCalledWith(user.username, prisoner.prisonerNumber, 'LEI')
    expect(csraService.submitInterimReviewRating).toHaveBeenCalledTimes(1)
    expect(csraService.submitInterimReviewRating).toHaveBeenCalledWith(
      user.username,
      prisoner.prisonerNumber,
      'review-123',
      {
        rating: 'HIGH_GENERAL',
        prisonId: 'LEI',
        reviewComment: 'Urgent risk concern',
        reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
        mdtReviewed: false,
        nextReviewDate: parseUkDate(nextReviewDate),
      },
    )

    const confirmed = await agent.get(`${base}/interim-rating-confirmed`).expect(200)
    expect(confirmed.text.match(/<h1\b/g)).toHaveLength(1)
    expect(confirmed.text).toContain('Interim rating confirmed')
    expect(confirmed.text).toContain('John is rated High risk – general (interim)')
    expect(confirmed.text).toContain('The interim rating will apply until the CSRA review is completed.')
    expect(confirmed.text).toContain('What to do next')
    expect(confirmed.text).toContain('href="/prisoner/A1234BC"')
    expect(confirmed.text).not.toContain('govuk-back-link')

    await agent
      .post(`${base}/confirm-interim-rating`)
      .type('form')
      .send({ interimRatingReason: 'Urgent risk concern', nextReviewDate })
      .expect(302)
      .expect('Location', `${base}/interim-rating-confirmed`)
    expect(csraService.startCsraReview).toHaveBeenCalledTimes(1)
    expect(csraService.submitInterimReviewRating).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['', '1/1/2099', 'Enter a reason for the interim rating'],
    ['Urgent risk concern', 'bad-date', 'Enter the date in the correct format'],
    ['Urgent risk concern', '1/1/2000', 'Select an available date from the calendar'],
  ])(
    'keeps form answers and rejects invalid interim confirmation data',
    async (interimRatingReason, nextReviewDate, error) => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING' })
      await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
      const response = await agent
        .post(`${base}/confirm-interim-rating`)
        .type('form')
        .send({ interimRatingReason, nextReviewDate })
        .expect(200)
      expect(response.text).toContain(error)
      if (interimRatingReason) expect(response.text).toContain(interimRatingReason)
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
      expect(csraService.submitInterimReviewRating).not.toHaveBeenCalled()
    },
  )

  it('rejects a reason that is unavailable for the current rating', async () => {
    csraService.getCurrentRating.mockResolvedValue({ finalRating: 'STANDARD' })
    const agent = request.agent(app())
    const response = await agent
      .post(`${base}/reason`)
      .type('form')
      .send({ reviewReason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW' })
      .expect(200)
    expect(response.text).toContain('Select the reason for review')
    await agent.get(`${base}/evidence`).expect(302).expect('Location', `${base}/reason`)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
  })

  it.each(['multidisciplinary-team-review', 'interim-rating', 'confirm-interim-rating'])(
    'cancels from %s without starting a review',
    async page => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
      if (page !== 'multidisciplinary-team-review') {
        await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
      }
      const response = await agent.get(`${base}/${page}`).expect(200)
      expect(response.text).toContain('href="/prisoner/A1234BC"')
      await agent.get('/prisoner/A1234BC').expect(200)
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
      expect(csraService.submitInterimReviewRating).not.toHaveBeenCalled()
    },
  )

  it('keeps entered evidence and detail on errors without saving', async () => {
    const agent = request.agent(app())
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' }).expect(302)
    const response = await agent
      .post(`${base}/evidence`)
      .type('form')
      .send({ evidenceSources: ['PNC', 'OTHER', 'INVALID'], otherEvidenceDetail: 'Staff record' })
      .expect(200)
    expect(response.text).toContain('Select valid evidence sources')
    expect(response.text).toMatch(/value="PNC"[^>]*checked/)
    expect(response.text).toMatch(/value="OTHER"[^>]*checked/)
    expect(response.text).toMatch(/name="otherEvidenceDetail"[^>]*value="Staff record"/)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('shows the specified error and overview links without saving when nothing is selected', async () => {
    const instance = app()
    const page = await request(instance).get(`${base}/reason`).expect(200)
    expect(page.text).toContain('href="/prisoner/A1234BC"')
    const response = await request(instance).post(`${base}/reason`).type('form').send({}).expect(200)
    expect(response.text).toContain('Select the reason for review')
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('discards the staged reason when returning to the prisoner overview', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: prisoner.prisonerNumber,
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    const agent = request.agent(app())
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' }).expect(302)
    const overview = await agent.get('/prisoner/A1234BC').expect(200)
    expect(overview.text).toContain('Start review')
    expect(overview.text).not.toContain('Continue review')
    const page = await agent.get(`${base}/reason`).expect(200)
    expect(page.text).not.toMatch(/value="SHORT_TERM_HIGH_RISK_REVIEW"[^>]*checked/)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('links the prisoner page directly to evidence for an in-progress review', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: prisoner.prisonerNumber,
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
      inProgress: { type: 'CSRA_REVIEW', reviewId: 'review-123' },
    })
    const page = await request(app()).get('/prisoner/A1234BC?referrer=reviews-in-progress').expect(200)
    expect(page.text).toContain(`href="${base}/review-123/evidence?referrer=reviews-in-progress"`)
    expect(page.text).toContain('Continue review')
    expect(page.text).not.toContain(`${base}/reason`)
  })

  it('discards the MDT answer when the reason changes or the journey is cancelled', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: prisoner.prisonerNumber,
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    const agent = request.agent(app())
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
    await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING' })
    await agent.get(`${base}/interim-rating`).expect(302).expect('Location', `${base}/multidisciplinary-team-review`)
    await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
    await agent.get('/prisoner/A1234BC').expect(200)
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING' })
    await agent.get(`${base}/interim-rating`).expect(302).expect('Location', `${base}/multidisciplinary-team-review`)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
  })

  it('supports future review-specific steps without losing saved answers', async () => {
    const question = new RadioQuestion<CsraReviewAnswers>(
      'Review-specific question?',
      'offenceMurderManslaughterDetail',
      [
        { text: 'First', value: 'FIRST' },
        { text: 'Second', value: 'SECOND' },
      ],
    )
    reviewSteps.push({ path: 'question/0', persistence: 'update', step: new Step({ questions: [question] }) })
    try {
      const instance = app()
      const page = await request(instance).get(`${base}/review-123/question/0`).expect(200)
      expect(page.text).toContain('Review-specific question?')
      await request(instance).post(`${base}/review-123/question/0`).type('form').send({ version: '3' }).expect(200)
      const invalid = await request(instance)
        .post(`${base}/review-123/question/0`)
        .type('form')
        .send({ offenceMurderManslaughterDetail: 'INVALID', version: '3' })
        .expect(200)
      expect(invalid.text).toContain('Select a valid option')
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
      await request(instance)
        .post(`${base}/review-123/question/0`)
        .type('form')
        .send({ offenceMurderManslaughterDetail: 'FIRST', version: '3' })
        .expect(302)
        .expect('Location', `${base}/review-123/select-rating`)
      expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 3, {
        ...review.stages[0].answers,
        offenceMurderManslaughterDetail: 'FIRST',
      })
    } finally {
      reviewSteps.pop()
    }
  })

  it('uses question headings instead of a page heading for multi-question steps', async () => {
    const radio = new RadioQuestion<CsraReviewAnswers>('First review question?', 'offenceMurderManslaughterDetail', [
      { text: 'First', value: 'FIRST' },
    ])
    const textarea = new TextAreaQuestion<CsraReviewAnswers>('Second review question?', 'offenceAssistingSuicideDetail')
    reviewSteps.push({
      path: 'multiple-questions',
      persistence: 'update',
      step: new Step({ title: 'Review step title', questions: [radio, textarea] }),
    })
    try {
      const instance = app()
      const page = await request(instance).get(`${base}/review-123/multiple-questions`).expect(200)
      expect(page.text).not.toMatch(/<h1\b/)
      expect(page.text).toMatch(/<h2[^>]*>\s*First review question\?\s*<\/h2>/)
      expect(page.text).toMatch(/<h2[^>]*>\s*Second review question\?\s*<\/h2>/)
      expect(page.text).not.toMatch(/<h[12][^>]*>\s*Review step title\s*<\/h[12]>/)
      expect(page.text).toMatch(/<legend[^>]*class="[^"]*govuk-visually-hidden[^"]*"[^>]*>/)
      expect(page.text).toMatch(
        /<label[^>]*class="[^"]*govuk-visually-hidden[^"]*"[^>]*for="offenceAssistingSuicideDetail"/,
      )
      const invalid = await request(instance)
        .post(`${base}/review-123/multiple-questions`)
        .type('form')
        .send({ version: '3' })
        .expect(200)
      expect(invalid.text).not.toMatch(/<h1\b/)
      expect(invalid.text).toMatch(/<h2[^>]*>\s*First review question\?\s*<\/h2>/)
      expect(invalid.text).toMatch(/<h2[^>]*>\s*Second review question\?\s*<\/h2>/)
    } finally {
      reviewSteps.pop()
    }
  })

  it('navigates and saves additional configured steps in order', async () => {
    const first = new RadioQuestion<CsraReviewAnswers>('First review question?', 'offenceMurderManslaughterDetail', [
      { text: 'First', value: 'FIRST' },
    ])
    const second = new RadioQuestion<CsraReviewAnswers>('Second review question?', 'offenceAssistingSuicideDetail', [
      { text: 'Second', value: 'SECOND' },
    ])
    reviewSteps.push(
      { path: 'additional/first', persistence: 'update', step: new Step({ questions: [first] }) },
      { path: 'additional/second', persistence: 'update', step: new Step({ questions: [second] }) },
    )
    try {
      const agent = request.agent(app())
      await agent
        .post(`${base}/reason`)
        .type('form')
        .send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
        .expect(302)
      await agent
        .post(`${base}/evidence`)
        .type('form')
        .send({ evidenceSources: 'PNC' })
        .expect(302)
        .expect('Location', `${base}/review-123/additional/first`)
      const firstPage = await agent.get(`${base}/review-123/additional/first`).expect(200)
      expect(firstPage.text).toContain('First review question?')
      await agent
        .post(`${base}/review-123/additional/first`)
        .type('form')
        .send({ offenceMurderManslaughterDetail: 'FIRST', version: '3' })
        .expect(302)
        .expect('Location', `${base}/review-123/additional/second`)
      const secondPage = await agent.get(`${base}/review-123/additional/second`).expect(200)
      expect(secondPage.text).toContain('Second review question?')
      expect(secondPage.text).toContain(`href="${base}/review-123/additional/first"`)
      await agent
        .post(`${base}/review-123/additional/second`)
        .type('form')
        .send({ offenceAssistingSuicideDetail: 'SECOND', version: '3' })
        .expect(302)
        .expect('Location', `${base}/review-123/select-rating`)
      expect(csraService.startCsraReview).toHaveBeenCalledTimes(1)
      expect(csraService.updateReviewAnswers).toHaveBeenCalledTimes(2)
    } finally {
      reviewSteps.splice(-2)
    }
  })

  it('uses shared yes/no questions and conditional validation for review steps', async () => {
    const question = new YesNoWithDetailQuestion<CsraReviewAnswers>(
      'Review-specific risk?',
      'offenceMurderManslaughter',
      'offenceMurderManslaughterDetail',
      { detailValidationMessages: { required: 'Enter the review detail' } },
    )
    reviewSteps.push({ path: 'question/0', persistence: 'update', step: new Step({ questions: [question] }) })
    try {
      const instance = app()
      const page = await request(instance).get(`${base}/review-123/question/0`).expect(200)
      expect(page.text).toMatch(/<h1[^>]*>\s*Review-specific risk\?\s*<\/h1>/)
      expect(page.text).toMatch(/<label class="govuk-label[^"]*" for="offenceMurderManslaughterDetail">/)
      const invalid = await request(instance)
        .post(`${base}/review-123/question/0`)
        .type('form')
        .send({ offenceMurderManslaughter: 'YES', version: '3' })
        .expect(200)
      expect(invalid.text).toContain('Enter the review detail')
      expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
      await request(instance)
        .post(`${base}/review-123/question/0`)
        .type('form')
        .send({ offenceMurderManslaughter: 'NO', version: '3' })
        .expect(302)
      expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 3, {
        ...review.stages[0].answers,
        offenceMurderManslaughter: false,
        offenceMurderManslaughterDetail: null,
      })
    } finally {
      reviewSteps.pop()
    }
  })

  it('uses a text-area question as the sole page heading', async () => {
    const textarea = new TextAreaQuestion<CsraReviewAnswers>('Describe the review', 'offenceAssistingSuicideDetail')
    reviewSteps.push({
      path: 'text-question',
      persistence: 'update',
      step: new Step({ questions: [textarea] }),
    })
    try {
      const page = await request(app()).get(`${base}/review-123/text-question`).expect(200)
      expect(page.text).toMatch(/<h1[^>]*>\s*Describe the review\s*<\/h1>/)
      expect(page.text.match(/<h1\b/g)).toHaveLength(1)
      expect(page.text).toMatch(
        /<label[^>]*class="[^"]*govuk-visually-hidden[^"]*"[^>]*for="offenceAssistingSuicideDetail"/,
      )
    } finally {
      reviewSteps.pop()
    }
  })

  it('does not show assessment questions in the review', async () => {
    await request(app()).get(`${base}/review-123`).expect(302).expect('Location', `${base}/review-123/evidence`)
    await request(app()).get(`${base}/review-123/question/0`).expect(404)
  })

  it('rejects stale updates and prevents editing a completed review', async () => {
    const instance = app()
    await request(instance)
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ evidenceSources: 'PNC', version: '2' })
      .expect(409)
    csraService.getReviewForEditing.mockResolvedValue({ ...review, finalResult: 'STANDARD' })
    await request(instance).get(`${base}/review-123`).expect(409)
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('updates evidence without dropping saved answers', async () => {
    await request(app())
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ evidenceSources: 'DPS', version: '3' })
      .expect(302)
    expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 3, {
      ...review.stages[0].answers,
      evidenceSources: [{ source: 'DPS' }],
    })
  })

  it('restores selected review evidence and its conditional detail', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [
        {
          ...review.stages[0],
          answers: { ...review.stages[0].answers, evidenceSources: [{ source: 'OTHER', details: 'Staff record' }] },
        },
      ],
    })
    const response = await request(app()).get(`${base}/review-123/evidence`).expect(200)
    expect(response.text).toMatch(/value="OTHER"[^>]*checked/)
    expect(response.text).toMatch(/name="otherEvidenceDetail"[^>]*value="Staff record"/)
  })

  it('redirects attempts to change the reason of an in-progress review to evidence', async () => {
    const agent = request.agent(app())
    await agent
      .get(`${base}/review-123/reason?referrer=reviews-in-progress`)
      .expect(302)
      .expect('Location', `${base}/review-123/evidence?referrer=reviews-in-progress`)
    await agent
      .post(`${base}/review-123/reason`)
      .type('form')
      .send({ reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' })
      .expect(302)
      .expect('Location', `${base}/review-123/evidence`)
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
    await agent
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ evidenceSources: 'PNC', version: '3' })
      .expect(302)
      .expect('Location', `${base}/review-123/select-rating`)
    expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 3, {
      ...review.stages[0].answers,
    })
  })

  it('redirects the reason page to evidence after an interim rating', async () => {
    csraService.getReviewForEditing.mockResolvedValue({ ...review, interimResult: 'STANDARD' })
    await request(app()).get(`${base}/review-123/reason`).expect(302).expect('Location', `${base}/review-123/evidence`)
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('redirects attempts to start a second review to the existing review evidence', async () => {
    const agent = request.agent(app())
    await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' }).expect(302)
    csraService.getCurrentRating.mockResolvedValue({
      finalRating: 'HIGH_SPECIFIC',
      inProgress: { type: 'CSRA_REVIEW', reviewId: 'review-123' },
    })
    await agent.get(`${base}/reason`).expect(302).expect('Location', `${base}/review-123/evidence`)
    await agent
      .post(`${base}/reason`)
      .type('form')
      .send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
      .expect(302)
      .expect('Location', `${base}/review-123/evidence`)
    await agent
      .post(`${base}/evidence`)
      .type('form')
      .send({ evidenceSources: 'PNC' })
      .expect(302)
      .expect('Location', `${base}/review-123/evidence`)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('renders blank evidence for an in-progress review without saved answers', async () => {
    csraService.getReviewForEditing.mockResolvedValue({ ...review, stages: [] })
    const agent = request.agent(app())
    await agent.get(`${base}/review-123`).expect(302).expect('Location', `${base}/review-123/evidence`)
    const page = await agent.get(`${base}/review-123/evidence`).expect(200)
    expect(page.text).toContain('Which evidence sources contain supporting information?')
    expect(page.text).not.toContain(`${base}/review-123/reason`)
    expect(page.text).toMatch(/name="version" value="1"/)
    expect(page.text).not.toMatch(/name="evidenceSources"[^>]*checked/)
    expect(csraService.startCsraReview).not.toHaveBeenCalled()
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('uses the final stage version when its answers are missing', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [{ stage: 'FINAL', version: 3, answers: null }],
    })
    const agent = request.agent(app())
    const page = await agent.get(`${base}/review-123/evidence`).expect(200)
    expect(page.text).toMatch(/name="version" value="3"/)
    await agent
      .post(`${base}/review-123/evidence`)
      .type('form')
      .send({ evidenceSources: 'PNC', version: '2' })
      .expect(409)
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })

  it('uses interim answers when the final stage has no answers', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [
        { stage: 'FINAL', version: 3, answers: null },
        { stage: 'INTERIM', version: 2, answers: review.stages[0].answers },
      ],
    })
    const page = await request(app()).get(`${base}/review-123/evidence`).expect(200)
    expect(page.text).toMatch(/value="PNC"[^>]*checked/)
    expect(page.text).toMatch(/name="version" value="3"/)
  })

  it('does not link back to the reason from evidence for an in-progress short-term review', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [
        {
          ...review.stages[0],
          answers: { ...review.stages[0].answers, reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' },
        },
      ],
    })
    const page = await request(app()).get(`${base}/review-123/evidence`).expect(200)
    expect(page.text).not.toContain(`${base}/review-123/reason`)
    expect(page.text).toContain('href="/prisoner/A1234BC"')
  })

  it('uses the saved reason when opening a pending step in a review with an interim rating', async () => {
    csraService.getReviewForEditing.mockResolvedValue({ ...review, interimResult: 'HIGH_GENERAL' })
    const page = await request(app()).get(`${base}/review-123/multidisciplinary-team-review`).expect(200)
    expect(page.text).toContain('The questions for this review are not yet available')
    expect(page.text).not.toContain(`${base}/review-123/reason`)
  })

  describe('short-term review rating selection', () => {
    beforeEach(() => {
      csraService.getReviewForEditing.mockResolvedValue({
        ...review,
        stages: [
          {
            ...review.stages[0],
            answers: { reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW', evidenceSources: [{ source: 'PNC' }] },
          },
        ],
      })
    })

    it('goes directly from newly saved evidence to rating selection', async () => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' }).expect(302)
      await agent
        .post(`${base}/evidence?referrer=reviews-in-progress`)
        .type('form')
        .send({ evidenceSources: 'PNC' })
        .expect(302)
        .expect('Location', `${base}/review-123/select-rating?referrer=reviews-in-progress`)
    })

    it('continues from existing evidence and restores the saved sources on return', async () => {
      const agent = request.agent(app())
      await agent
        .post(`${base}/review-123/evidence`)
        .type('form')
        .send({ evidenceSources: 'PNC', version: '3' })
        .expect(302)
        .expect('Location', `${base}/review-123/select-rating`)
      const page = await agent.get(`${base}/review-123/select-rating`).expect(200)
      expect(page.text).toContain(`href="${base}/review-123/evidence"`)
      const evidence = await agent.get(`${base}/review-123/evidence`).expect(200)
      expect(evidence.text).toMatch(/value="PNC"[^>]*checked/)
    })

    it('shows the required rating page content and navigation', async () => {
      const page = await request(app()).get(`${base}/review-123/select-rating?referrer=reviews-in-progress`).expect(200)
      expect(page.text).toMatch(/<h1[^>]*>\s*Select a CSRA rating\s*<\/h1>/)
      expect(page.text).toContain('Their current CSRA rating is <strong>High risk – specific</strong>.')
      expect(page.text).toContain('Cannot share with anyone.')
      expect(page.text).toContain('Can share with specific people.')
      expect(page.text).toContain('Standard risk')
      expect(page.text).toContain(
        "The prisoner's risk rating should only be reduced from high to standard with clear evidence and multidisciplinary team agreement.",
      )
      expect(page.text).toContain(`href="${base}/review-123/evidence?referrer=reviews-in-progress"`)
      expect(page.text).toContain('href="/prisoner/A1234BC?referrer=reviews-in-progress"')
      expect(page.text).not.toMatch(/name="selectedRating"[^>]*checked/)
      expect(page.text).toMatch(/>\s*Continue\s*<\/button>/)
    })

    it.each([
      ['PROVISIONAL', 'High risk – general (provisional)'],
      ['INTERIM', 'High risk – general (interim)'],
    ])('includes an inherited %s rating in the bold inset', async (ratingStage, label) => {
      csraService.getCurrentRating.mockResolvedValue({
        finalRating: null,
        provisionalRating: 'HIGH_GENERAL',
        ratingStage,
        inheritedAfterTransfer: true,
      })
      const page = await request(app()).get(`${base}/review-123/select-rating`).expect(200)
      expect(page.text).toContain(`Their current CSRA rating is <strong>${label}</strong>.`)
    })

    it.each([undefined, 'INVALID', ['STANDARD', 'HIGH_GENERAL']])(
      'rejects invalid selection %s',
      async selectedRating => {
        const response = await request(app())
          .post(`${base}/review-123/select-rating`)
          .type('form')
          .send(selectedRating === undefined ? {} : { selectedRating })
          .expect(200)
        expect(response.text).toContain('Error:</span> Select a CSRA rating')
        expect(response.text).toContain('href="#selectedRating"')
        expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
      },
    )

    it.each(['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD'])(
      'remembers %s without changing the current rating',
      async selectedRating => {
        const agent = request.agent(app())
        await agent
          .post(`${base}/review-123/select-rating?referrer=reviews-in-progress`)
          .type('form')
          .send({ selectedRating })
          .expect(302)
          .expect('Location', `${base}/review-123/confirm-rating/${selectedRating}?referrer=reviews-in-progress`)
        const confirmation = await agent.get(`${base}/review-123/confirm-rating/${selectedRating}`).expect(200)
        expect(confirmation.text).toContain('Confirm CSRA rating')
        expect(confirmation.text).toContain('Name of multidisciplinary meeting chair')
        const page = await agent.get(`${base}/review-123/select-rating`).expect(200)
        expect(page.text).toMatch(new RegExp(`value="${selectedRating}"[^>]*checked`))
        expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
        expect(csraService.startCsraReview).not.toHaveBeenCalled()
      },
    )

    it('requires saved evidence before selecting a rating', async () => {
      csraService.getReviewForEditing.mockResolvedValue({ ...review, stages: [] })
      await request(app())
        .get(`${base}/review-123/select-rating`)
        .expect(302)
        .expect('Location', `${base}/review-123/evidence`)
    })

    it('does not open a completed review or a different prisoner’s review', async () => {
      csraService.getReviewForEditing.mockResolvedValue({ ...review, finalResult: 'STANDARD' })
      await request(app()).get(`${base}/review-123/select-rating`).expect(409)
      csraService.getReviewForEditing.mockResolvedValue({ ...review, prisonerNumber: 'B1234CD' })
      await request(app()).get(`${base}/review-123/select-rating`).expect(404)
    })
  })

  it('refuses to open a review belonging to another prisoner', async () => {
    csraService.getReviewForEditing.mockResolvedValue({ ...review, prisonerNumber: 'B1234CD' })
    await request(app()).get(`${base}/review-123`).expect(404)
  })

  describe('interim rating journey', () => {
    const referrer = '?referrer=reviews-in-progress'
    const validNextReviewDate = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      day: 'numeric',
      month: 'numeric',
      year: 'numeric',
    }).format(new Date(Date.now() + 5 * 24 * 60 * 60 * 1000))
    const validAnswers = { interimRatingReason: 'Urgent risk concern', nextReviewDate: validNextReviewDate }

    const answerMdtNo = async (agent: ReturnType<typeof request.agent>) => {
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })
      await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
    }

    const startReviewButFailToSubmit = async (agent: ReturnType<typeof request.agent>) => {
      await answerMdtNo(agent)
      csraService.submitInterimReviewRating.mockRejectedValueOnce(new Error('API unavailable'))
      await agent.post(`${base}/confirm-interim-rating`).type('form').send(validAnswers).expect(500)
    }

    it('links every page to the previous step and keeps the referrer', async () => {
      const agent = request.agent(app())
      await agent.post(`${base}/reason`).type('form').send({ reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' })

      const mdt = await agent.get(`${base}/multidisciplinary-team-review${referrer}`).expect(200)
      expect(mdt.text).toContain(`href="${base}/reason${referrer}"`)
      expect(mdt.text).toContain(`href="/prisoner/A1234BC${referrer}"`)
      await agent
        .post(`${base}/multidisciplinary-team-review${referrer}`)
        .type('form')
        .send({ mdtReviewed: 'NO' })
        .expect('Location', `${base}/interim-rating${referrer}`)

      const interim = await agent.get(`${base}/interim-rating${referrer}`).expect(200)
      expect(interim.text).toContain(`href="${base}/multidisciplinary-team-review${referrer}"`)
      expect(interim.text).toContain(`href="${base}/confirm-interim-rating${referrer}"`)
      expect(interim.text).toContain(`href="/prisoner/A1234BC${referrer}"`)

      const confirm = await agent.get(`${base}/confirm-interim-rating${referrer}`).expect(200)
      expect(confirm.text).toContain(`href="${base}/interim-rating${referrer}"`)
      expect(confirm.text).toContain(`href="/prisoner/A1234BC${referrer}"`)
      expect(confirm.text).toContain('High risk – general (interim)')
      await agent
        .post(`${base}/confirm-interim-rating${referrer}`)
        .type('form')
        .send(validAnswers)
        .expect('Location', `${base}/interim-rating-confirmed${referrer}`)

      const confirmed = await agent.get(`${base}/interim-rating-confirmed${referrer}`).expect(200)
      expect(confirmed.text).toContain(`href="/prisoner/A1234BC${referrer}"`)
    })

    it('redirects to evidence only when the MDT has reviewed the risk', async () => {
      const agent = request.agent(app())
      await answerMdtNo(agent)
      await agent
        .get(`${base}/mdt-review-unavailable`)
        .expect(302)
        .expect('Location', `${base}/multidisciplinary-team-review`)
      await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'YES' })
      await agent.get(`${base}/mdt-review-unavailable`).expect(302).expect('Location', `${base}/evidence`)
      await agent
        .get(`${base}/confirm-interim-rating`)
        .expect(302)
        .expect('Location', `${base}/multidisciplinary-team-review`)
    })

    it('discards entered interim answers when the MDT answer changes to yes', async () => {
      const agent = request.agent(app())
      await answerMdtNo(agent)
      await agent
        .post(`${base}/confirm-interim-rating`)
        .type('form')
        .send({ interimRatingReason: 'Discard me', nextReviewDate: '' })
      await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'YES' })
      await agent.post(`${base}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
      const confirm = await agent.get(`${base}/confirm-interim-rating`).expect(200)
      expect(confirm.text).not.toContain('Discard me')
    })

    it('does not show the confirmation page before the interim rating is confirmed', async () => {
      const agent = request.agent(app())
      await answerMdtNo(agent)
      await agent
        .get(`${base}/interim-rating-confirmed`)
        .expect(302)
        .expect('Location', `${base}/confirm-interim-rating`)
    })

    it('returns to the reason page when the staged reason is no longer available', async () => {
      const agent = request.agent(app())
      await answerMdtNo(agent)
      csraService.getCurrentRating.mockResolvedValue({ finalRating: 'HIGH_GENERAL', ratingStage: 'FINAL' })
      for (const page of ['multidisciplinary-team-review', 'interim-rating', 'confirm-interim-rating']) {
        // eslint-disable-next-line no-await-in-loop
        await agent.get(`${base}/${page}`).expect(302).expect('Location', `${base}/reason`)
      }
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
    })

    it('resumes the started review when submitting the interim rating fails', async () => {
      const agent = request.agent(app())
      await startReviewButFailToSubmit(agent)
      csraService.getCurrentRating.mockResolvedValue({ finalRating: 'HIGH_GENERAL', ratingStage: 'FINAL' })

      for (const page of ['reason', 'multidisciplinary-team-review', 'interim-rating']) {
        // eslint-disable-next-line no-await-in-loop
        await agent.get(`${base}/${page}`).expect(302).expect('Location', `${base}/confirm-interim-rating`)
      }
      const retry = await agent.get(`${base}/confirm-interim-rating`).expect(200)
      expect(retry.text).toContain('Urgent risk concern')
      expect(csraService.getReviewForEditing).toHaveBeenCalledWith(user.username, prisoner.prisonerNumber, 'review-123')

      await agent
        .post(`${base}/confirm-interim-rating`)
        .type('form')
        .send(validAnswers)
        .expect('Location', `${base}/interim-rating-confirmed`)
      expect(csraService.startCsraReview).toHaveBeenCalledTimes(1)
      expect(csraService.submitInterimReviewRating).toHaveBeenCalledTimes(2)
      expect(csraService.submitInterimReviewRating).toHaveBeenLastCalledWith(
        user.username,
        prisoner.prisonerNumber,
        'review-123',
        expect.objectContaining({ rating: 'HIGH_GENERAL', mdtReviewed: false }),
      )
    })

    it('treats an interim rating already saved by the API as confirmed', async () => {
      const agent = request.agent(app())
      await startReviewButFailToSubmit(agent)
      csraService.getReviewForEditing.mockResolvedValue({ ...review, interimResult: 'HIGH_GENERAL' })

      await agent
        .get(`${base}/confirm-interim-rating`)
        .expect(302)
        .expect('Location', `${base}/interim-rating-confirmed`)
      await agent.get(`${base}/interim-rating-confirmed`).expect(200)
      for (const page of ['multidisciplinary-team-review', 'interim-rating', 'confirm-interim-rating']) {
        // eslint-disable-next-line no-await-in-loop
        await agent.get(`${base}/${page}`).expect(302).expect('Location', `${base}/interim-rating-confirmed`)
      }
      expect(csraService.submitInterimReviewRating).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['missing', null],
      ['for another prisoner', { ...review, prisonerNumber: 'B1234CD' }],
    ])('returns not found when the started review is %s', async (_description, startedReview) => {
      const agent = request.agent(app())
      await startReviewButFailToSubmit(agent)
      csraService.getReviewForEditing.mockResolvedValue(startedReview)
      await agent.get(`${base}/confirm-interim-rating`).expect(404)
      await agent.post(`${base}/confirm-interim-rating`).type('form').send(validAnswers).expect(404)
      expect(csraService.submitInterimReviewRating).toHaveBeenCalledTimes(1)
    })

    it('does not save without an active caseload', async () => {
      const agent = request.agent(
        appWithAllRoutes({
          services: services as never,
          userSupplier: () => ({ ...user, userRoles: [Role.CSRA__REVIEW_EDIT] }),
        }),
      )
      await agent
        .post(`${base}/confirm-interim-rating`)
        .type('form')
        .send(validAnswers)
        .expect(302)
        .expect('Location', '/prisoner/A1234BC')
      expect(csraService.startCsraReview).not.toHaveBeenCalled()
    })

    describe('changing the MDT answer on a saved review', () => {
      const saved = `${base}/review-123`
      const savedYesReview: CsraReview = {
        ...review,
        stages: [{ ...review.stages[0], answers: { ...review.stages[0].answers, mdtReviewed: true } }],
      }

      beforeEach(() => {
        csraService.getReviewForEditing.mockResolvedValue(savedYesReview)
      })

      it('shows both answers with the saved one selected', async () => {
        const page = await request(app()).get(`${saved}/multidisciplinary-team-review`).expect(200)
        expect(page.text).toMatch(/value="YES"[^>]*checked/)
        expect(page.text).toMatch(/value="NO"/)
        expect(page.text).not.toMatch(/disabled/)
        expect(page.text).toContain('href="/prisoner/A1234BC"')
        expect(page.text).not.toContain(`${base}/reason`)
      })

      it('validates the answer', async () => {
        const page = await request(app()).post(`${saved}/multidisciplinary-team-review`).type('form').send({})
        expect(page.status).toBe(200)
        expect(page.text).toContain('Select yes if a multidisciplinary team has reviewed')
      })

      it('changes to No and confirms an interim rating on the same review without saving anything earlier', async () => {
        const agent = request.agent(app())
        await agent
          .post(`${saved}/multidisciplinary-team-review`)
          .type('form')
          .send({ mdtReviewed: 'NO' })
          .expect(302)
          .expect('Location', `${saved}/interim-rating`)

        const interim = await agent.get(`${saved}/interim-rating`).expect(200)
        expect(interim.text).toContain(`href="${saved}/multidisciplinary-team-review"`)
        expect(interim.text).toContain(`href="${saved}/confirm-interim-rating"`)
        const back = await agent.get(`${saved}/multidisciplinary-team-review`).expect(200)
        expect(back.text).toMatch(/value="NO"[^>]*checked/)

        await agent.get(`${saved}/confirm-interim-rating`).expect(200)
        expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
        expect(csraService.submitInterimReviewRating).not.toHaveBeenCalled()

        await agent
          .post(`${saved}/confirm-interim-rating`)
          .type('form')
          .send(validAnswers)
          .expect(302)
          .expect('Location', `${saved}/interim-rating-confirmed`)
        expect(csraService.startCsraReview).not.toHaveBeenCalled()
        expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
        expect(csraService.submitInterimReviewRating).toHaveBeenCalledWith(
          user.username,
          'A1234BC',
          'review-123',
          expect.objectContaining({
            rating: 'HIGH_GENERAL',
            reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
            mdtReviewed: false,
            reviewComment: 'Urgent risk concern',
          }),
        )
        const confirmed = await agent.get(`${saved}/interim-rating-confirmed`).expect(200)
        expect(confirmed.text).toContain('Interim rating confirmed')
        await agent
          .get(`${saved}/confirm-interim-rating`)
          .expect(302)
          .expect('Location', `${saved}/interim-rating-confirmed`)
      })

      it('discards an unsaved No answer when the user cancels to the overview', async () => {
        csraService.getCurrentRating.mockResolvedValue({
          finalRating: 'HIGH_SPECIFIC',
          provisional: false,
          inProgress: { reviewId: 'review-123', type: 'CSRA_REVIEW' },
        })
        const agent = request.agent(app())
        await agent.post(`${saved}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
        await agent.get('/prisoner/A1234BC').expect(200)
        const page = await agent.get(`${saved}/multidisciplinary-team-review`).expect(200)
        expect(page.text).toMatch(/value="YES"[^>]*checked/)
        await agent
          .get(`${saved}/interim-rating`)
          .expect(302)
          .expect('Location', `${saved}/multidisciplinary-team-review`)
      })

      it('changes back to Yes and returns to evidence, keeping the saved answers', async () => {
        const agent = request.agent(app())
        await agent.post(`${saved}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
        await agent.post(`${saved}/confirm-interim-rating`).type('form').send({ interimRatingReason: 'Discard me' })
        await agent
          .post(`${saved}/multidisciplinary-team-review`)
          .type('form')
          .send({ mdtReviewed: 'YES' })
          .expect(302)
          .expect('Location', `${saved}/evidence`)
        expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
        await agent
          .get(`${saved}/interim-rating`)
          .expect(302)
          .expect('Location', `${saved}/multidisciplinary-team-review`)
        await agent.post(`${saved}/multidisciplinary-team-review`).type('form').send({ mdtReviewed: 'NO' })
        const confirm = await agent.get(`${saved}/confirm-interim-rating`).expect(200)
        expect(confirm.text).not.toContain('Discard me')
      })

      it('saves Yes when the saved review has no MDT answer', async () => {
        await request(app())
          .post(`${saved}/multidisciplinary-team-review`)
          .type('form')
          .send({ mdtReviewed: 'YES' })
          .expect(302)
          .expect('Location', `${saved}/evidence`)
        expect(csraService.getReviewForEditing).toHaveBeenCalled()
        expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()

        csraService.getReviewForEditing.mockResolvedValue(review)
        await request(app())
          .post(`${saved}/multidisciplinary-team-review`)
          .type('form')
          .send({ mdtReviewed: 'YES' })
          .expect(302)
          .expect('Location', `${saved}/evidence`)
        expect(csraService.updateReviewAnswers).toHaveBeenCalledWith(user.username, 'A1234BC', 'review-123', 'LEI', 3, {
          ...review.stages[0].answers,
          mdtReviewed: true,
        })
      })

      it('does not offer the interim pages once the review has an interim rating', async () => {
        csraService.getReviewForEditing.mockResolvedValue({ ...savedYesReview, interimResult: 'HIGH_GENERAL' })
        const agent = request.agent(app())
        await agent
          .post(`${saved}/multidisciplinary-team-review`)
          .type('form')
          .send({ mdtReviewed: 'NO' })
          .expect(302)
          .expect('Location', `${saved}/evidence`)
        await agent.get(`${saved}/interim-rating`).expect(302).expect('Location', `${saved}/evidence`)
        await agent.get(`${saved}/confirm-interim-rating`).expect(302).expect('Location', `${saved}/evidence`)
        expect(csraService.submitInterimReviewRating).not.toHaveBeenCalled()
      })
    })
  })

  describe('new or additional information check answers and rating', () => {
    const saved = `${base}/review-123`
    const type3Answers: CsraReviewAnswers = {
      reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
      mdtReviewed: true,
      evidenceSources: [{ source: 'PNC' }, { source: 'OTHER', details: 'Wing <notes>' }, { source: 'DPS' }],
      offenceMurderManslaughter: false,
      offenceAssistingSuicide: false,
      offenceSexualAssault: false,
      offenceRepeatedViolence: true,
      offenceRepeatedViolenceDetail: 'Three assaults',
      offencePrejudiceMotivated: false,
      healthcareIncreasedRisk: false,
      secureHospitalInpatient: false,
      personalityDisorder: false,
      otherHighRiskIndicators: false,
    }
    const withAnswers = (answers: CsraReviewAnswers) =>
      csraService.getReviewForEditing.mockResolvedValue({ ...review, stages: [{ ...review.stages[0], answers }] })
    const rowValues = (html: string) =>
      [...html.matchAll(/<dd class="govuk-summary-list__value">\s*([\s\S]*?)\s*<\/dd>/g)].map(match => match[1])

    beforeEach(() => withAnswers(type3Answers))

    it('shows every answer with links to change it', async () => {
      const page = await request(app()).get(`${saved}/check-answers?referrer=reviews-in-progress`).expect(200)
      const referrer = '?referrer=reviews-in-progress'
      const changeQuery = '?returnTo=check-answers&amp;referrer=reviews-in-progress'
      expect(page.text).toMatch(/<h1[^>]*>\s*Check answers before you confirm a CSRA rating\s*<\/h1>/)
      expect(page.text).toContain(`href="${saved}/other-indicators-3${referrer}"`)

      const reason = page.text.slice(
        page.text.indexOf('data-qa="review-reason"'),
        page.text.indexOf('data-qa="evidence-sources"'),
      )
      expect(rowValues(reason)).toEqual(['New or additional information'])
      expect(reason).not.toContain('Change')

      expect(rowValues(page.text)[1]).toBe('DPS<br>PNC<br>Other – Wing &lt;notes&gt;')
      expect(page.text).toContain(`href="${saved}/evidence${changeQuery}"`)

      const questionsStart = page.text.indexOf('data-qa="review-questions"')
      const questions = page.text.slice(questionsStart, page.text.indexOf('</dl>', questionsStart))
      expect(
        [...questions.matchAll(/<dt class="govuk-summary-list__key">\s*([\s\S]*?)\s*<\/dt>/g)].map(m => m[1]),
      ).toEqual([
        'Is there any evidence of murder, manslaughter or a life-threatening assault on another prisoner while in custody?',
        'Is there any evidence of assisting a suicide while in custody?',
        'Is there evidence of sexual assault of a same sex victim?',
        'Is there evidence of repeated violence in custody?',
        'Is there evidence of racial, homophobic or other offending motivated by prejudice?',
        'Is there new information from a healthcare assessment that indicates a change in cell sharing risk?',
        'Was the prisoner previously an in-patient at a special hospital or secure unit?',
        'Has the prisoner been diagnosed with a personality disorder?',
        'Are there any other indicators to suggest the prisoner is high risk?',
      ])
      expect(rowValues(questions)).toEqual(['No', 'No', 'No', 'Yes – Three assaults', 'No', 'No', 'No', 'No', 'No'])
      expect([...questions.matchAll(/href="([^"]+)"/g)].map(m => m[1])).toEqual(
        [
          'murder-and-assisting-suicide',
          'murder-and-assisting-suicide',
          'sexual-assault',
          'repeated-violence',
          'prejudice',
          'healthcare-3',
          'special-hospital-or-secure-unit',
          'personality-disorder',
          'other-indicators-3',
        ].map(path => `${saved}/${path}${changeQuery}`),
      )
      expect(page.text).toContain(`href="${saved}/select-rating${referrer}"`)
      expect(page.text).toContain(`href="/prisoner/A1234BC${referrer}"`)
    })

    it.each([
      ['a question is unanswered', { ...type3Answers, personalityDisorder: null }],
      ['a Yes has no details', { ...type3Answers, offenceRepeatedViolenceDetail: null }],
      ['the MDT has not reviewed the risk', { ...type3Answers, mdtReviewed: false }],
      ['the review does not check answers', { ...type3Answers, reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW' as const }],
    ])('redirects to the overview when %s', async (_, answers) => {
      withAnswers(answers)
      await request(app()).get(`${saved}/check-answers`).expect(302).expect('Location', '/prisoner/A1234BC')
    })

    it('goes back to check answers from a changed page, and on through the questions once saved', async () => {
      const agent = request.agent(app())
      const page = await agent.get(`${saved}/murder-and-assisting-suicide?returnTo=check-answers`).expect(200)
      expect(page.text).toContain(`href="${saved}/check-answers"`)
      expect(page.text).toMatch(/value="NO"[^>]*checked/)
      const evidence = await agent.get(`${saved}/evidence?returnTo=check-answers`).expect(200)
      expect(evidence.text).toContain(`href="${saved}/check-answers"`)

      await agent
        .post(`${saved}/murder-and-assisting-suicide?returnTo=check-answers`)
        .type('form')
        .send({ version: '3', offenceMurderManslaughter: 'NO', offenceAssistingSuicide: 'NO' })
        .expect(302)
        .expect('Location', `${saved}/sexual-assault`)
      const next = await agent.get(`${saved}/sexual-assault`).expect(200)
      expect(next.text).toContain(`href="${saved}/murder-and-assisting-suicide"`)
    })

    it('offers all three ratings when no mandatory question is answered Yes', async () => {
      const page = await request(app()).get(`${saved}/select-rating`).expect(200)
      expect(page.text).toMatch(/<h1[^>]*>\s*Select a CSRA rating\s*<\/h1>/)
      expect(page.text.match(/name="selectedRating" type="radio"/g)).toHaveLength(3)
      expect(page.text).not.toContain('should only be reduced from high to standard')
      expect(page.text).toContain(`href="${saved}/check-answers"`)
      await request(app())
        .post(`${saved}/select-rating`)
        .type('form')
        .send({ selectedRating: 'STANDARD' })
        .expect(302)
        .expect('Location', `${saved}/confirm-rating/STANDARD`)
    })

    it.each([
      [['offenceMurderManslaughter'], ['murder, manslaughter or life-threatening assault in custody']],
      [['offenceAssistingSuicide'], ['assisting a suicide in custody']],
      [['offenceSexualAssault'], ['sexual assault of someone of the same gender']],
      [
        ['offenceMurderManslaughter', 'offenceSexualAssault'],
        ['murder, manslaughter or life-threatening assault in custody', 'sexual assault of someone of the same gender'],
      ],
    ])('requires high risk – general when %s is Yes, listing only those', async (fields, listed) => {
      withAnswers({
        ...type3Answers,
        ...Object.fromEntries(
          fields.flatMap(field => [
            [field, true],
            [`${field}Detail`, 'Evidence'],
          ]),
        ),
      })
      const page = await request(app()).get(`${saved}/select-rating`).expect(200)
      expect(page.text).not.toMatch(/type="radio"/)
      expect(page.text).toContain('The rating must be high risk – general and the prisoner must not share a cell.')
      expect([...page.text.matchAll(/<li>([^<]+)<\/li>/g)].map(m => m[1])).toEqual(listed)
      expect(page.text).toContain(`href="${saved}/check-answers"`)

      await request(app()).post(`${saved}/select-rating`).type('form').send({ selectedRating: 'STANDARD' }).expect(200)
      await request(app())
        .post(`${saved}/select-rating`)
        .type('form')
        .send({ selectedRating: 'HIGH_GENERAL' })
        .expect(302)
        .expect('Location', `${saved}/confirm-rating/HIGH_GENERAL`)
    })

    it('sends an incomplete review back to check answers instead of rating it', async () => {
      withAnswers({ ...type3Answers, otherHighRiskIndicators: null })
      await request(app()).get(`${saved}/select-rating`).expect(302).expect('Location', `${saved}/check-answers`)
    })
  })
})
