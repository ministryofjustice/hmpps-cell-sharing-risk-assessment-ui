import CsraService from './csraService'
import { CsraApiClient } from '../data'
import type {
  CsraAssessment,
  CsraAssessmentsInProgress,
  CsraDetailedRating,
  CsraHighRiskDueForReview,
  CsraPrisonPrisonerList,
  CsraPrisonRatingSummary,
  CsraRecentArrivals,
  CsraReviewHistory,
  CsraAssessmentStageAnswers,
  CsraAssessmentFinalStageRequest,
  CsraReviewStageRequest,
} from '../data/csraApiTypes'

jest.mock('../data')

describe('CsraService', () => {
  let csraApiClient: jest.Mocked<CsraApiClient>
  let csraService: CsraService

  beforeEach(() => {
    csraApiClient = {
      getCurrentCsraRating: jest.fn(),
      getDetailedRating: jest.fn(),
      getAssessmentsInProgress: jest.fn(),
      getCsraHistory: jest.fn(),
      getCsraAssessment: jest.fn(),
      updateCsraAssessment: jest.fn(),
      startCsraAssessment: jest.fn(),
      cancelCsraAssessment: jest.fn(),
      cancelCsraReview: jest.fn(),
      submitProvisionalRating: jest.fn(),
      submitFinalRating: jest.fn(),
      getReviewForEditing: jest.fn(),
      submitFinalReview: jest.fn(),
      getRatingSummary: jest.fn(),
      getHighRiskDueForReview: jest.fn(),
      getPrisonPrisoners: jest.fn(),
      getRecentArrivals: jest.fn(),
    } as unknown as jest.Mocked<CsraApiClient>
    csraService = new CsraService(csraApiClient)
  })

  afterEach(() => {
    jest.resetAllMocks()
  })

  it('delegates review cancellation to the API client', async () => {
    const rating = { finalRating: 'STANDARD' } as CsraDetailedRating
    csraApiClient.cancelCsraReview.mockResolvedValue(rating)
    await expect(csraService.cancelCsraReview('AUSER_GEN', 'A1234BC', 'review-123', 'LEI')).resolves.toBe(rating)
    expect(csraApiClient.cancelCsraReview).toHaveBeenCalledWith(
      'AUSER_GEN',
      { prisonerNumber: 'A1234BC', reviewId: 'review-123' },
      { prisonId: 'LEI' },
    )
  })

  describe('getCurrentRating', () => {
    it('delegates to the client, passing the username and prisoner number', async () => {
      const currentRating = { prisonerNumber: 'A1234BC', status: 'COMPLETE' } as CsraDetailedRating
      ;(csraApiClient.getCurrentCsraRating as unknown as jest.Mock).mockResolvedValue(currentRating)

      const result = await csraService.getCurrentRating('AUSER_GEN', 'A1234BC')

      expect(result).toEqual(currentRating)
      expect(csraApiClient.getCurrentCsraRating).toHaveBeenCalledWith('AUSER_GEN', { prisonerNumber: 'A1234BC' })
    })
  })

  describe('submitFinalReview', () => {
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
    it('submits the final review payload to the API client', async () => {
      const currentRating = { finalRating: 'STANDARD', inProgress: null } as CsraDetailedRating
      csraApiClient.submitFinalReview.mockResolvedValue(currentRating)
      await expect(csraService.submitFinalReview('AUSER_GEN', 'A1234BC', 'review-123', payload)).resolves.toBe(
        currentRating,
      )
      expect(csraApiClient.submitFinalReview).toHaveBeenCalledWith(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC', reviewId: 'review-123' },
        payload,
      )
      expect(csraApiClient.getReviewForEditing).not.toHaveBeenCalled()
    })
  })

  describe('updateCsraAssessment', () => {
    it.each([undefined, null, false, true])(
      'omits offenceEvidenceReviewed (%s) from provisional updates but preserves it for final updates',
      async offenceEvidenceReviewed => {
        const answers = { prisonId: 'MDI', version: 1, offenceEvidenceReviewed }
        await csraService.updateCsraAssessment('AUSER_GEN', 'A1234BC', 'assessment-1', answers, 'PROVISIONAL')
        expect(csraApiClient.updateCsraAssessment.mock.calls[0][2]).toEqual({ prisonId: 'MDI', version: 1 })
        expect(csraApiClient.updateCsraAssessment.mock.calls[0][2]).not.toHaveProperty('offenceEvidenceReviewed')

        await csraService.updateCsraAssessment('AUSER_GEN', 'A1234BC', 'assessment-1', answers, 'FINAL')
        expect(csraApiClient.updateCsraAssessment.mock.calls[1][2]).toEqual(answers)
        expect(answers).toHaveProperty('offenceEvidenceReviewed', offenceEvidenceReviewed)
      },
    )

    it.each(['PROVISIONAL', 'FINAL'] as const)('passes the %s stage to the API client', async stage => {
      const answers: Partial<CsraAssessmentStageAnswers> = {
        stage,
        prisonId: 'MDI',
        offenceEvidence: [],
        riskTo: [],
        vulnerabilities: [],
        version: 1,
        ...(stage === 'FINAL' ? { provisionalReviewed: false } : {}),
      }

      await csraService.updateCsraAssessment('AUSER_GEN', 'A1234BC', 'assessment-1', answers, stage)

      expect(csraApiClient.updateCsraAssessment).toHaveBeenCalledWith(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC', assessmentId: 'assessment-1', stage },
        answers,
      )
    })

    it('delegates detailed-rating reads with the acting username and assessment id', async () => {
      const rating: CsraDetailedRating = {
        prisonerNumber: 'A1234BC',
        status: 'PROVISIONAL',
        provisional: true,
        riskTo: [],
        vulnerabilities: [],
        stages: [],
      }
      csraApiClient.getDetailedRating.mockResolvedValue(rating)

      expect(await csraService.getDetailedRating('AUSER_GEN', 'assessment-123')).toEqual(rating)
      expect(csraApiClient.getDetailedRating).toHaveBeenCalledWith('AUSER_GEN', { id: 'assessment-123' })
    })
  })

  describe('getAssessmentsInProgress', () => {
    it('delegates to the client, passing the username and prison id', async () => {
      const assessmentsInProgress: CsraAssessmentsInProgress = {
        assessmentStarted: [
          {
            reviewId: 'de91dfa7-821f-4552-a427-bf2f32eafeb0',
            prisonerNumber: 'A9354JF',
            startedOn: '2026-07-06',
            startedBy: 'JBLOGGS',
          },
        ],
        provisionalRatingEntered: [
          {
            reviewId: '6a4fa388-3aae-4c9f-8fc7-fb85ac2ed27f',
            prisonerNumber: 'A5197BD',
            assessedOn: '2026-07-06',
            assessedBy: 'MSTANLEY',
            rating: 'HIGH_SPECIFIC',
          },
        ],
      }
      ;(csraApiClient.getAssessmentsInProgress as unknown as jest.Mock).mockResolvedValue(assessmentsInProgress)

      const result = await csraService.getAssessmentsInProgress('AUSER_GEN', 'MDI')

      expect(result).toEqual(assessmentsInProgress)
      expect(csraApiClient.getAssessmentsInProgress).toHaveBeenCalledWith('AUSER_GEN', { prisonId: 'MDI' })
    })
  })

  describe('getHistory', () => {
    it('delegates to the client, passing the username, prisoner number and query', async () => {
      const history = { summary: { totalCsras: 0 }, content: [] } as unknown as CsraReviewHistory
      ;(csraApiClient.getCsraHistory as unknown as jest.Mock).mockResolvedValue(history)

      const query = { page: '0', size: '20', ratings: ['HIGH'] }
      const result = await csraService.getHistory('AUSER_GEN', 'A1234BC', query)

      expect(result).toEqual(history)
      expect(csraApiClient.getCsraHistory).toHaveBeenCalledWith('AUSER_GEN', { prisonerNumber: 'A1234BC', ...query })
    })
  })

  describe('getRatingSummary', () => {
    it('delegates to the client, passing the username and prison id', async () => {
      const ratingSummary = {
        prisonId: 'MDI',
        total: 1015,
        noRating: 3,
        highRisk: 217,
        standardRisk: 795,
      } as unknown as CsraPrisonRatingSummary
      ;(csraApiClient.getRatingSummary as unknown as jest.Mock).mockResolvedValue(ratingSummary)

      const result = await csraService.getRatingSummary('AUSER_GEN', 'MDI')

      expect(result).toEqual(ratingSummary)
      expect(csraApiClient.getRatingSummary).toHaveBeenCalledWith('AUSER_GEN', { prisonId: 'MDI' })
    })
  })

  describe('getHighRiskDueForReview', () => {
    it('delegates to the client, passing the username, prison id and query', async () => {
      const dueForReview = {
        content: [{ prisonerNumber: 'A1234BC', reviewDueBy: '2026-06-29' }],
        totalResults: 1,
        availableRatingTypes: ['HIGH'],
      } as unknown as CsraHighRiskDueForReview
      ;(csraApiClient.getHighRiskDueForReview as unknown as jest.Mock).mockResolvedValue(dueForReview)

      const result = await csraService.getHighRiskDueForReview('AUSER_GEN', 'MDI', { ratingTypes: ['HIGH'] })

      expect(result).toEqual(dueForReview)
      expect(csraApiClient.getHighRiskDueForReview).toHaveBeenCalledWith('AUSER_GEN', {
        prisonId: 'MDI',
        ratingTypes: ['HIGH'],
      })
    })

    it('uses an empty query when none is passed', async () => {
      ;(csraApiClient.getHighRiskDueForReview as unknown as jest.Mock).mockResolvedValue({
        content: [],
        totalResults: 0,
        availableRatingTypes: [],
      })

      await csraService.getHighRiskDueForReview('AUSER_GEN', 'MDI')

      expect(csraApiClient.getHighRiskDueForReview).toHaveBeenCalledWith('AUSER_GEN', { prisonId: 'MDI' })
    })
  })

  describe('getPrisonPrisoners', () => {
    const prisonerList: CsraPrisonPrisonerList = {
      content: [{ prisonerNumber: 'A1234BC', provisional: false }],
      page: 0,
      size: 25,
      totalElements: 1,
      totalPages: 1,
    }

    it('delegates to the client, passing the username, prison id and query', async () => {
      ;(csraApiClient.getPrisonPrisoners as unknown as jest.Mock).mockResolvedValue(prisonerList)

      const query = { page: 0, size: 25, ratings: ['HIGH'], sort: 'RATING', direction: 'DESC' }
      const result = await csraService.getPrisonPrisoners('AUSER_GEN', 'MDI', query)

      expect(result).toEqual(prisonerList)
      expect(csraApiClient.getPrisonPrisoners).toHaveBeenCalledWith('AUSER_GEN', { prisonId: 'MDI', ...query })
    })

    it('uses an empty query when none is passed', async () => {
      ;(csraApiClient.getPrisonPrisoners as unknown as jest.Mock).mockResolvedValue(prisonerList)

      await csraService.getPrisonPrisoners('AUSER_GEN', 'MDI')

      expect(csraApiClient.getPrisonPrisoners).toHaveBeenCalledWith('AUSER_GEN', { prisonId: 'MDI' })
    })
  })

  describe('getRecentArrivals', () => {
    const recentArrivals: CsraRecentArrivals = {
      days: [
        {
          date: '2026-08-06',
          arrivals: [
            {
              prisonerNumber: 'A5197BD',
              firstName: 'DANIEL',
              lastName: 'HAVERS',
              arrivalType: 'NEW_ADMISSION',
              arrivedAt: '2026-08-06T14:03:00',
            },
          ],
        },
        { date: '2026-08-05', arrivals: [] },
      ],
      totalResults: 1,
      arrivalTypeCounts: { NEW_ADMISSION: 1, TRANSFER_IN: 0, COURT_RETURN: 0, TEMPORARY_ABSENCE_RETURN: 0 },
      fromDate: '2026-08-04',
      toDate: '2026-08-06',
    }

    it('delegates to the client, passing the username, prison id and query', async () => {
      ;(csraApiClient.getRecentArrivals as unknown as jest.Mock).mockResolvedValue(recentArrivals)

      const result = await csraService.getRecentArrivals('AUSER_GEN', 'LEI', {
        days: 3,
        arrivalTypes: ['NEW_ADMISSION'],
      })

      expect(result).toEqual(recentArrivals)
      expect(csraApiClient.getRecentArrivals).toHaveBeenCalledWith('AUSER_GEN', {
        prisonId: 'LEI',
        days: 3,
        arrivalTypes: ['NEW_ADMISSION'],
      })
    })

    it('uses an empty query when none is passed', async () => {
      ;(csraApiClient.getRecentArrivals as unknown as jest.Mock).mockResolvedValue(recentArrivals)

      await csraService.getRecentArrivals('AUSER_GEN', 'LEI')

      expect(csraApiClient.getRecentArrivals).toHaveBeenCalledWith('AUSER_GEN', { prisonId: 'LEI' })
    })
  })

  describe('startCsraAssessment', () => {
    it('delegates to the client, passing the username, prisoner number and prison id', async () => {
      ;(csraApiClient.startCsraAssessment as unknown as jest.Mock).mockResolvedValue({ assessmentId: 'assessment-1' })

      const result = await csraService.startCsraAssessment('AUSER_GEN', 'A1234BC', 'MDI')

      expect(result).toEqual({ assessmentId: 'assessment-1' })
      expect(csraApiClient.startCsraAssessment).toHaveBeenCalledWith(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC' },
        { prisonId: 'MDI' },
      )
    })
  })

  describe('cancelCsraAssessment', () => {
    it('delegates to the client, passing the username, prisoner number, assessment id and prison id', async () => {
      const currentRating = { prisonerNumber: 'A1234BC', status: 'NO_RATING' } as CsraDetailedRating
      ;(csraApiClient.cancelCsraAssessment as unknown as jest.Mock).mockResolvedValue(currentRating)

      const result = await csraService.cancelCsraAssessment('AUSER_GEN', 'A1234BC', 'assessment-1', 'MDI')

      expect(result).toEqual(currentRating)
      expect(csraApiClient.cancelCsraAssessment).toHaveBeenCalledWith(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC', assessmentId: 'assessment-1' },
        { prisonId: 'MDI' },
      )
    })
  })

  describe('submitProvisionalRating', () => {
    it.each([undefined, null, false, true])(
      'omits offenceEvidenceReviewed (%s) from provisional rating submissions',
      async offenceEvidenceReviewed => {
        const payload: Parameters<CsraApiClient['submitProvisionalRating']>[2] = {
          prisonId: 'MDI',
          rating: 'HIGH_GENERAL',
          assessmentComment: 'Awaiting remaining sources',
          offenceEvidence: [],
          riskTo: [],
          vulnerabilities: [],
        }
        const answers = { ...payload, offenceEvidenceReviewed }
        await csraService.submitProvisionalRating('AUSER_GEN', 'A1234BC', 'assessment-1', answers)
        expect(csraApiClient.submitProvisionalRating.mock.calls[0][2]).toEqual(payload)
        expect(csraApiClient.submitProvisionalRating.mock.calls[0][2]).not.toHaveProperty('offenceEvidenceReviewed')
        expect(answers).toHaveProperty('offenceEvidenceReviewed', offenceEvidenceReviewed)
      },
    )

    it('delegates to the client, passing the username, assessment id and provisional rating payload', async () => {
      const stageAnswers: CsraAssessmentStageAnswers = {
        stage: 'PROVISIONAL',
        prisonId: 'MDI',
        offenceEvidence: [],
        riskTo: [],
        vulnerabilities: [],
        version: 1,
        pncChecked: true,
      }
      ;(csraApiClient.submitProvisionalRating as unknown as jest.Mock).mockResolvedValue({
        assessmentId: 'assessment-1',
      } as CsraAssessment)

      await csraService.submitProvisionalRating('AUSER_GEN', 'A1234BC', 'assessment-1', {
        rating: 'HIGH_GENERAL',
        assessmentComment: 'WIP generated comment',
        ...stageAnswers,
      })

      expect(csraApiClient.submitProvisionalRating).toHaveBeenCalledWith(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC', assessmentId: 'assessment-1' },
        expect.objectContaining({
          rating: 'HIGH_GENERAL',
          assessmentComment: 'WIP generated comment',
          stage: 'PROVISIONAL',
          prisonId: 'MDI',
          pncChecked: true,
        }),
      )
    })
  })

  describe('submitFinalRating', () => {
    const payload: CsraAssessmentFinalStageRequest = {
      offenceEvidenceReviewed: true,
      rating: 'HIGH_GENERAL',
      assessmentComment: 'Assessment complete',
      nextReviewDate: '2099-05-17',
      prisonId: 'MDI',
      offenceEvidence: [],
      riskTo: [],
      vulnerabilities: [],
    }

    it('passes the final rating and ISO review date to the client and returns its response', async () => {
      const response = { assessmentId: 'assessment-1' }
      csraApiClient.submitFinalRating.mockResolvedValue(response)

      const result = await csraService.submitFinalRating('AUSER_GEN', 'A1234BC', 'assessment-1', payload)

      expect(result).toEqual(response)
      expect(csraApiClient.submitFinalRating).toHaveBeenCalledWith(
        'AUSER_GEN',
        { prisonerNumber: 'A1234BC', assessmentId: 'assessment-1' },
        payload,
      )
    })

    it('propagates submission errors', async () => {
      const error = new Error('API unavailable')
      csraApiClient.submitFinalRating.mockRejectedValue(error)

      await expect(csraService.submitFinalRating('AUSER_GEN', 'A1234BC', 'assessment-1', payload)).rejects.toThrow(
        error,
      )
    })
  })
})
