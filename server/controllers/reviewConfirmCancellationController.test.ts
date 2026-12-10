import type { Request, Response } from 'express'
import CsraService from '../services/csraService'
import reviewConfirmCancellationController from './reviewConfirmCancellationController'

jest.mock('../services/csraService')

describe('review cancellation session state', () => {
  const csraService = jest.mocked(new CsraService(null))
  const controller = reviewConfirmCancellationController({ csraService })
  const key = 'A1234BC:review-123'
  const otherKey = 'A1234BC:another-review'

  beforeEach(() => {
    jest.clearAllMocks()
    csraService.getReviewForEditing.mockResolvedValue({
      reviewId: 'review-123',
      prisonerNumber: 'A1234BC',
      prisonId: 'LEI',
      status: 'IN_PROGRESS',
      interimResult: null,
      finalResult: null,
      stages: [],
    })
  })

  const request = (confirmCancel = 'yes') =>
    ({
      method: 'POST',
      params: { reviewId: 'review-123' },
      query: {},
      body: { confirmCancel },
      session: {
        reviewSelectedRatings: { [key]: 'STANDARD', [otherKey]: 'HIGH_GENERAL' },
        reviewReasons: { [key]: 'NEW_OR_ADDITIONAL_INFORMATION', [otherKey]: 'SHORT_TERM_HIGH_RISK_REVIEW' },
        reviewMdtAnswers: { [key]: 'NO', [otherKey]: 'YES' },
        reviewInterimAnswers: { [key]: { interimRatingReason: 'Pending' }, [otherKey]: { confirmed: true } },
      },
    }) as unknown as Request

  const response = () =>
    ({
      locals: {
        prisoner: { prisonerNumber: 'A1234BC' },
        user: { username: 'user1' },
        feComponents: { sharedData: { activeCaseLoad: { caseLoadId: 'LEI' } } },
      },
      redirect: jest.fn(),
      render: jest.fn(),
    }) as unknown as Response

  it('clears only the cancelled review state after successful cancellation', async () => {
    const req = request()
    const res = response()

    await controller(req, res, jest.fn())

    expect(csraService.cancelCsraReview).toHaveBeenCalledWith('user1', 'A1234BC', 'review-123', 'LEI')
    expect(req.session.reviewSelectedRatings).toEqual({ [otherKey]: 'HIGH_GENERAL' })
    expect(req.session.reviewReasons).toEqual({ [otherKey]: 'SHORT_TERM_HIGH_RISK_REVIEW' })
    expect(req.session.reviewMdtAnswers).toEqual({ [otherKey]: 'YES' })
    expect(req.session.reviewInterimAnswers).toEqual({ [otherKey]: { confirmed: true } })
    expect(res.redirect).toHaveBeenCalledWith('/prisoner/A1234BC/review/cancelled')
  })

  it('keeps session state when cancellation is declined', async () => {
    const req = request('no')
    const original = structuredClone(req.session)

    await controller(req, response(), jest.fn())

    expect(req.session).toEqual(original)
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it('keeps session state when the API fails so cancellation can be retried', async () => {
    const req = request()
    const res = response()
    const original = structuredClone(req.session)
    const error = new Error('API unavailable')
    csraService.cancelCsraReview.mockRejectedValueOnce(error)

    await expect(controller(req, res, jest.fn())).rejects.toThrow(error)

    expect(req.session).toEqual(original)
    expect(res.redirect).not.toHaveBeenCalled()
  })

  it('can cancel when no journey state has been saved in the session', async () => {
    const req = request()
    delete req.session.reviewSelectedRatings
    delete req.session.reviewReasons
    delete req.session.reviewMdtAnswers
    delete req.session.reviewInterimAnswers
    const res = response()

    await controller(req, res, jest.fn())

    expect(res.redirect).toHaveBeenCalledWith('/prisoner/A1234BC/review/cancelled')
  })
})
