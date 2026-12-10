import nock from 'nock'
import type { AuthenticationClient } from '@ministryofjustice/hmpps-auth-clients'
import CsraApiClient from './csraApiClient'
import config from '../config'
import { RedisClient } from './redisClient'
import type {
  AgencyStatus,
  CsraAssessmentFinalStageRequest,
  CsraAssessmentsInProgress,
  CsraDetailedRating,
  CsraHighRiskDueForReview,
  CsraPrisonPrisonerList,
  CsraPrisonRatingSummary,
  CsraReviewHistory,
  CsraReviewStageRequest,
} from './csraApiTypes'

describe('CsraApiClient', () => {
  let csraApiClient: CsraApiClient
  let mockAuthenticationClient: jest.Mocked<AuthenticationClient>
  const redisClient = { get: jest.fn(), set: jest.fn(), del: jest.fn() } as unknown as RedisClient

  beforeEach(() => {
    mockAuthenticationClient = {
      getToken: jest.fn().mockResolvedValue('test-system-token'),
    } as unknown as jest.Mocked<AuthenticationClient>

    csraApiClient = new CsraApiClient(redisClient, mockAuthenticationClient)
  })

  afterEach(() => {
    nock.cleanAll()
    jest.resetAllMocks()
  })

  it('creates, reads and updates a review using the review answers contract', async () => {
    const answers = {
      reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION' as const,
      evidenceSources: [{ source: 'PNC' as const }],
    }
    const params = { prisonerNumber: 'A1234BC', reviewId: 'review-123' }
    const scope = nock(config.apis.csraApi.url)
      .post('/csra-review/prisoner/A1234BC/review', { prisonId: 'LEI', answers })
      .reply(201, { reviewId: 'review-123' })
      .get('/csra-review/prisoner/A1234BC/review/review-123')
      .reply(200, { reviewId: 'review-123' })
      .put('/csra-review/prisoner/A1234BC/review/review-123/answers', { prisonId: 'LEI', version: 3, answers })
      .reply(200, { reviewId: 'review-123' })

    await csraApiClient.startCsraReview('AUSER_GEN', { prisonerNumber: 'A1234BC' }, { prisonId: 'LEI', answers })
    await csraApiClient.getReviewForEditing('AUSER_GEN', params)
    await csraApiClient.updateReviewAnswers('AUSER_GEN', params, { prisonId: 'LEI', version: 3, answers })
    expect(scope.isDone()).toBe(true)
    expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
  })

  it('starts an interim review without draft answers and submits its interim rating', async () => {
    const request = {
      rating: 'HIGH_GENERAL',
      prisonId: 'LEI',
      reviewComment: 'Urgent risk concern',
      reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
      mdtReviewed: false,
      nextReviewDate: '2099-05-17',
    } as const
    const scope = nock(config.apis.csraApi.url)
      .post('/csra-review/prisoner/A1234BC/review', { prisonId: 'LEI' })
      .reply(201, { reviewId: 'review-123' })
      .put('/csra-review/prisoner/A1234BC/review/review-123/interim', request)
      .reply(200, {})

    await csraApiClient.startCsraReview('AUSER_GEN', { prisonerNumber: 'A1234BC' }, { prisonId: 'LEI' })
    await csraApiClient.submitInterimReviewRating(
      'AUSER_GEN',
      { prisonerNumber: 'A1234BC', reviewId: 'review-123' },
      request,
    )
    expect(scope.isDone()).toBe(true)
    expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
  })

  it('confirms a final review with its saved answers using a system token', async () => {
    const payload: CsraReviewStageRequest = {
      rating: 'STANDARD',
      prisonId: 'LEI',
      reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
      evidenceSources: [{ source: 'PNC' }],
      reviewComment: 'Review complete',
      mdtChairName: 'Sue Carter',
      riskTo: [],
      vulnerabilities: [],
    }
    const scope = nock(config.apis.csraApi.url)
      .put('/csra-review/prisoner/A1234BC/review/review-123/final', payload)
      .matchHeader('authorization', 'Bearer test-system-token')
      .reply(200, { finalRating: 'STANDARD', inProgress: null })
    const result = await csraApiClient.submitFinalReview(
      'AUSER_GEN',
      { prisonerNumber: 'A1234BC', reviewId: 'review-123' },
      payload,
    )
    expect(result).toEqual({ finalRating: 'STANDARD', inProgress: null })
    expect(scope.isDone()).toBe(true)
    expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
  })

  it('cancels a review using an acting-user system token', async () => {
    const scope = nock(config.apis.csraApi.url)
      .post('/csra-review/prisoner/A1234BC/review/review-123/cancel', { prisonId: 'LEI' })
      .reply(200, { finalRating: 'STANDARD' })
    await expect(
      csraApiClient.cancelCsraReview(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC', reviewId: 'review-123' },
        { prisonId: 'LEI' },
      ),
    ).resolves.toEqual({ finalRating: 'STANDARD' })
    expect(scope.isDone()).toBe(true)
    expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
  })

  describe('getCurrentCsraRating', () => {
    it('should GET the current rating using a system token stamped with the username', async () => {
      const currentRating: CsraDetailedRating = {
        prisonerNumber: 'A1234BC',
        status: 'COMPLETE',
        finalRating: 'STANDARD',
        provisional: false,
        riskTo: [],
        vulnerabilities: [],
        finalDate: '2026-07-01',
        stages: [],
      }

      nock(config.apis.csraApi.url)
        .get('/csra-review/prisoner/A1234BC/current-rating')
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, currentRating)

      const response = await csraApiClient.getCurrentCsraRating('AUSER_GEN', { prisonerNumber: 'A1234BC' })

      expect(response).toEqual(currentRating)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })

    it('should return a NO_RATING result when the prisoner has no assessment', async () => {
      const noRating: CsraDetailedRating = {
        prisonerNumber: 'A1234BC',
        status: 'NO_RATING',
        provisional: false,
        finalRating: null,
        provisionalRating: null,
        riskTo: [],
        vulnerabilities: [],
        stages: [],
      }

      nock(config.apis.csraApi.url).get('/csra-review/prisoner/A1234BC/current-rating').reply(200, noRating)

      const response = await csraApiClient.getCurrentCsraRating('AUSER_GEN', { prisonerNumber: 'A1234BC' })

      expect(response.status).toBe('NO_RATING')
      expect(response.finalRating).toBeNull()
    })
  })

  describe('submitFinalRating', () => {
    it.each(['HIGH_GENERAL', 'STANDARD'] as const)(
      'PUTs the %s confirmation payload using a system token stamped with the username',
      async rating => {
        const payload: CsraAssessmentFinalStageRequest = {
          rating,
          assessmentComment: 'Assessment complete',
          nextReviewDate: rating === 'HIGH_GENERAL' ? '2099-05-17' : undefined,
          prisonId: 'MDI',
          offenceEvidence: [],
          riskTo: [],
          vulnerabilities: [],
          provisionalReviewed: true,
        }
        const scope = nock(config.apis.csraApi.url)
          .put('/csra-review/prisoner/A1234BC/assessment/assessment-1/final', JSON.parse(JSON.stringify(payload)))
          .matchHeader('authorization', 'Bearer test-system-token')
          .reply(200, {})

        const result = await csraApiClient.submitFinalRating(
          'AUSER_GEN',
          { prisonerNumber: 'A1234BC', assessmentId: 'assessment-1' },
          payload,
        )

        expect(result).toEqual({})
        expect(scope.isDone()).toBe(true)
        expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
      },
    )
  })

  it('gets the selected assessment detailed rating with an acting-user system token', async () => {
    const rating: CsraDetailedRating = {
      prisonerNumber: 'A1234BC',
      reviewId: 'assessment-123',
      status: 'PROVISIONAL',
      provisionalRating: 'HIGH_SPECIFIC',
      provisional: true,
      provisionalCompletedBy: 'ASSESSOR',
      provisionalDate: '2026-07-06',
      provisionalTime: '21:07:00',
      provisionalAssessmentComment: 'Provisional notes',
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    }
    const scope = nock(config.apis.csraApi.url)
      .get('/csra-review/assessment-123/detailed-rating')
      .matchHeader('authorization', /^Bearer /)
      .reply(200, rating)

    expect(await csraApiClient.getDetailedRating('AUSER_GEN', { id: 'assessment-123' })).toEqual(rating)
    expect(scope.isDone()).toBe(true)
    expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
  })

  it.each([true, false])('sends provisionalReviewed=%s when saving final-stage answers', async provisionalReviewed => {
    const answers = { prisonId: 'LEI', provisionalReviewed, version: 5 }
    const scope = nock(config.apis.csraApi.url)
      .put('/csra-review/prisoner/A1234BC/assessment/assessment-123/stage/FINAL/answers', answers)
      .matchHeader('authorization', /^Bearer /)
      .reply(200, { assessmentId: 'assessment-123' })

    await csraApiClient.updateCsraAssessment(
      'AUSER_GEN',
      { prisonerNumber: 'A1234BC', assessmentId: 'assessment-123', stage: 'FINAL' },
      answers,
    )
    expect(scope.isDone()).toBe(true)
    expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
  })

  describe('getAssessmentsInProgress', () => {
    it('should GET in-progress assessments using a system token stamped with the username', async () => {
      const assessmentsInProgress: CsraAssessmentsInProgress = {
        assessmentStarted: [
          {
            reviewId: 'de91dfa7-821f-4552-a427-bf2f32eafeb0',
            prisonerNumber: 'A9354JF',
            firstName: 'Simon',
            lastName: 'Kettleby',
            startedOn: '2026-07-06',
            startedBy: 'JBLOGGS',
          },
        ],
        provisionalRatingEntered: [
          {
            reviewId: '6a4fa388-3aae-4c9f-8fc7-fb85ac2ed27f',
            prisonerNumber: 'A5197BD',
            firstName: 'Daniel',
            lastName: 'Havers',
            assessedOn: '2026-07-06',
            assessedBy: 'MSTANLEY',
            rating: 'HIGH_SPECIFIC',
          },
        ],
      }

      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/assessments-in-progress')
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, assessmentsInProgress)

      const response = await csraApiClient.getAssessmentsInProgress('AUSER_GEN', { prisonId: 'MDI' })

      expect(response).toEqual(assessmentsInProgress)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })
  })

  describe('getCsraHistory', () => {
    const history: CsraReviewHistory = {
      summary: {
        totalCsras: 2,
        highCount: 1,
        standardCount: 1,
        firstAssessmentDate: '2020-01-01',
        lastAssessmentDate: '2024-07-23',
        lastHighDate: '2024-07-23',
        ratings: ['HIGH_SPECIFIC', 'STANDARD'],
        establishments: [{ prisonId: 'LEI', prisonName: 'Leeds (HMP)' }],
      },
      content: [
        {
          id: 'de91dfa7-821f-4552-a427-bf2f32eafeb0',
          type: 'CSRA_REVIEW',
          assessmentType: 'REVIEW',
          rating: 'HIGH_SPECIFIC',
          reviewComment: null,
          recordedDate: '2024-07-23',
          finalRating: 'HIGH_SPECIFIC',
          finalRecordedDate: '2024-07-23',
          finalPrisonId: 'LEI',
          finalPrisonName: 'Leeds (HMP)',
          provisionalRating: null,
          provisionalRecordedDate: null,
          provisionalPrisonId: null,
          provisionalPrisonName: null,
          interimReviewer: null,
          closureReason: null,
          riskTo: [],
          vulnerabilities: [],
          prisonId: 'LEI',
          prisonName: 'Leeds (HMP)',
        },
      ],
      page: 0,
      size: 20,
      totalElements: 2,
      totalPages: 1,
    }

    it('should GET the history with paging + filters as query params, using a system token', async () => {
      nock(config.apis.csraApi.url)
        .get('/csra-review/prisoner/A1234BC/history')
        .query({
          page: '0',
          size: '20',
          ratings: ['HIGH', 'STANDARD'],
          establishments: ['LEI', 'MDI'],
          fromDate: '2020-01-01',
          toDate: '2024-12-31',
        })
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, history)

      const response = await csraApiClient.getCsraHistory('AUSER_GEN', {
        prisonerNumber: 'A1234BC',
        page: '0',
        size: '20',
        ratings: ['HIGH', 'STANDARD'],
        establishments: ['LEI', 'MDI'],
        fromDate: '2020-01-01',
        toDate: '2024-12-31',
      })

      expect(response).toEqual(history)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })

    it('should omit undefined filter query params', async () => {
      // nock only matches the exact query below, so this fails if fromDate/toDate/ratings are sent.
      nock(config.apis.csraApi.url)
        .get('/csra-review/prisoner/A1234BC/history')
        .query({ page: '0', size: '20' })
        .reply(200, history)

      const response = await csraApiClient.getCsraHistory('AUSER_GEN', {
        prisonerNumber: 'A1234BC',
        page: '0',
        size: '20',
      })

      expect(response).toEqual(history)
    })
  })

  describe('getRatingSummary', () => {
    it('should GET prison rating summary using a system token stamped with the username', async () => {
      const ratingSummary: CsraPrisonRatingSummary = {
        prisonId: 'MDI',
        total: 1015,
        noRating: 3,
        highRisk: 217,
        standardRisk: 795,
      }

      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/rating-summary')
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, ratingSummary)

      const response = await csraApiClient.getRatingSummary('AUSER_GEN', { prisonId: 'MDI' })

      expect(response).toEqual(ratingSummary)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })
  })

  describe('getHighRiskDueForReview', () => {
    it('should GET the high-risk due-for-review list using a system token', async () => {
      const dueForReview: CsraHighRiskDueForReview = {
        content: [
          {
            prisonerNumber: 'A1234BC',
            firstName: 'Callum',
            lastName: 'Reid',
            reviewDueBy: '2026-06-29',
            ratingType: 'HIGH_GENERAL',
            rating: 'HIGH_GENERAL',
            provisional: false,
            lastRatingSource: 'REVIEW',
            lastRatingDate: '2025-06-24',
          },
        ],
        totalResults: 1,
        availableRatingTypes: ['HIGH_GENERAL'],
      }

      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/high-risk-due-for-review')
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, dueForReview)

      const response = await csraApiClient.getHighRiskDueForReview('AUSER_GEN', { prisonId: 'MDI' })

      expect(response).toEqual(dueForReview)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })

    it('should pass filter query params when provided', async () => {
      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/high-risk-due-for-review')
        .query({
          ratingTypes: ['HIGH', 'HIGH_SPECIFIC'],
          reviewDateFrom: '2026-01-01',
          sort: 'NAME',
          direction: 'DESC',
        })
        .reply(200, { content: [], totalResults: 0, availableRatingTypes: [] })

      const response = await csraApiClient.getHighRiskDueForReview('AUSER_GEN', {
        prisonId: 'MDI',
        ratingTypes: ['HIGH', 'HIGH_SPECIFIC'],
        reviewDateFrom: '2026-01-01',
        sort: 'NAME',
        direction: 'DESC',
      })

      expect(response.content).toEqual([])
    })
  })

  describe('getPrisonPrisoners', () => {
    const prisonerList: CsraPrisonPrisonerList = {
      content: [
        {
          prisonerNumber: 'A1234BC',
          firstName: 'Matthew',
          lastName: 'Doyle',
          rating: 'STANDARD',
          provisional: false,
          assessmentType: 'ASSESSMENT',
          assessedOn: '2026-03-05',
        },
      ],
      page: 0,
      size: 25,
      totalElements: 1,
      totalPages: 1,
    }

    it('should GET the prisoner list using a system token stamped with the username', async () => {
      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/prisoners')
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, prisonerList)

      const response = await csraApiClient.getPrisonPrisoners('AUSER_GEN', { prisonId: 'MDI' })

      expect(response).toEqual(prisonerList)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })

    it('should pass all filter and sort query params when provided', async () => {
      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/prisoners')
        .query({
          page: '0',
          size: '25',
          sort: 'RATING',
          direction: 'DESC',
          ratings: ['HIGH', 'HIGH_GENERAL'],
          assessmentTypes: ['ASSESSMENT', 'REVIEW'],
          fromDate: '2026-01-01',
          toDate: '2026-12-31',
        })
        .reply(200, prisonerList)

      const response = await csraApiClient.getPrisonPrisoners('AUSER_GEN', {
        prisonId: 'MDI',
        page: 0,
        size: 25,
        sort: 'RATING',
        direction: 'DESC',
        ratings: ['HIGH', 'HIGH_GENERAL'],
        assessmentTypes: ['ASSESSMENT', 'REVIEW'],
        fromDate: '2026-01-01',
        toDate: '2026-12-31',
      })

      expect(response).toEqual(prisonerList)
    })

    it('should omit undefined filter query params', async () => {
      // nock only matches the exact query below, so this fails if any extra params are sent
      nock(config.apis.csraApi.url)
        .get('/csra-review/prison/MDI/prisoners')
        .query({ page: '0', size: '25' })
        .reply(200, prisonerList)

      const response = await csraApiClient.getPrisonPrisoners('AUSER_GEN', {
        prisonId: 'MDI',
        page: 0,
        size: 25,
      })

      expect(response).toEqual(prisonerList)
    })
  })

  describe('rollout admin', () => {
    const agencies: AgencyStatus[] = [
      { agencyId: 'LEI', name: 'Leeds (HMP)', active: false },
      { agencyId: 'MDI', name: 'Moorland (HMP)', active: true },
    ]

    it('should GET all agencies using a system token stamped with the username', async () => {
      nock(config.apis.csraApi.url)
        .get('/active-agencies/all')
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, agencies)

      const response = await csraApiClient.getAllAgencies('AUSER_GEN', {})

      expect(response).toEqual(agencies)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })

    it('should PUT the new active state for an agency', async () => {
      const updated: AgencyStatus = { agencyId: 'MDI', name: 'Moorland (HMP)', active: true }

      nock(config.apis.csraApi.url)
        .put('/active-agencies/MDI', { active: true })
        .matchHeader('authorization', 'Bearer test-system-token')
        .reply(200, updated)

      const response = await csraApiClient.setAgencyActive('AUSER_GEN', { agencyId: 'MDI' }, { active: true })

      expect(response).toEqual(updated)
      expect(mockAuthenticationClient.getToken).toHaveBeenCalledWith('AUSER_GEN')
    })

    it('should read the active agency ids from the public info endpoint without a token', async () => {
      nock(config.apis.csraApi.url)
        .get('/info')
        .reply(200, { build: { name: 'csra-api' }, activeAgencies: ['LEI', 'MDI'] })

      expect(await csraApiClient.getActiveAgencyIds()).toEqual(['LEI', 'MDI'])
      expect(mockAuthenticationClient.getToken).not.toHaveBeenCalled()
    })

    it('should default to no active agencies when info omits the key', async () => {
      nock(config.apis.csraApi.url)
        .get('/info')
        .reply(200, { build: { name: 'csra-api' } })

      expect(await csraApiClient.getActiveAgencyIds()).toEqual([])
    })
  })
})
