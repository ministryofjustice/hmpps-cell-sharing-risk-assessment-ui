import type { Request, Response } from 'express'
import PrisonerCsraController from './prisonerCsraController'

describe('PrisonerCsraController', () => {
  const csraService = { getCurrentRating: jest.fn(), getReviewForEditing: jest.fn() }
  const manageUsersService = { getUserDetails: jest.fn() }

  const controller = () => new PrisonerCsraController({ csraService, manageUsersService } as any)

  const request = (prisonerNumber = 'A1234BC') =>
    ({
      params: { prisonerNumber },
      id: 'request-id-123',
      session: {},
      flash: jest.fn().mockReturnValue([]),
    }) as unknown as Request<{ prisonerNumber: string }>

  const response = () =>
    ({
      locals: {
        user: { username: 'user1' },
        prisoner: { prisonerNumber: 'A1234BC' },
      },
      render: jest.fn(),
    }) as unknown as Response

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('logs the page view and renders the current CSRA without a user-name lookup when not in progress', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'COMPLETE',
      finalRating: 'HIGH',
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    const res = response()

    await controller().index(request(), res, jest.fn())

    expect(csraService.getCurrentRating).toHaveBeenCalledWith('user1', 'A1234BC')
    expect(manageUsersService.getUserDetails).not.toHaveBeenCalled()
    expect(res.render).toHaveBeenCalledWith(
      'pages/prisonerCsra',
      expect.objectContaining({
        prisonerNumber: 'A1234BC',
        prisoner: res.locals.prisoner,
      }),
    )
  })

  it('looks up a display name when the current rating is in progress', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'IN_PROGRESS',
      finalRating: 'STANDARD',
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
      inProgress: {
        reviewId: 'review-123',
        type: 'CSRA_INITIAL_ASSESSMENT',
        startedBy: 'JBLOGGS',
        startedAt: '2026-08-01T09:00:00',
      },
    })
    manageUsersService.getUserDetails.mockResolvedValue({ name: 'Joe Bloggs' })
    const res = response()

    await controller().index(request(), res, jest.fn())

    expect(manageUsersService.getUserDetails).toHaveBeenCalledWith('user1', 'JBLOGGS')
    expect(res.locals.userDisplayNames).toBeInstanceOf(Map)
    expect(res.locals.userDisplayNames.get('JBLOGGS')).toBe('Joe Bloggs')
    expect(res.render).toHaveBeenCalledWith(
      'pages/prisonerCsra',
      expect.objectContaining({
        prisonerNumber: 'A1234BC',
      }),
    )
  })

  it.each([
    ['FINAL', 'HIGH_GENERAL', false],
    ['INTERIM', null, true],
  ])(
    'uses the in-progress review rather than current rating stage %s for cancellation',
    async (stage, interim, canCancel) => {
      csraService.getCurrentRating.mockResolvedValue({
        ratingStage: stage,
        inProgress: { reviewId: 'review-123', type: 'CSRA_REVIEW' },
      })
      csraService.getReviewForEditing.mockResolvedValue({ reviewId: 'review-123', interimResult: interim })
      const res = response()
      res.locals.canAccess = jest.fn().mockReturnValue(true)

      await controller().index(request(), res, jest.fn())

      expect(csraService.getReviewForEditing).toHaveBeenCalledWith('user1', 'A1234BC', 'review-123')
      expect(res.render).toHaveBeenCalledWith(
        'pages/prisonerCsra',
        expect.objectContaining({ canCancelReview: canCancel }),
      )
    },
  )

  it('does not fetch review details when the user cannot edit reviews', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      inProgress: { reviewId: 'review-123', type: 'CSRA_REVIEW' },
    })
    const res = response()
    res.locals.canAccess = jest.fn().mockReturnValue(false)

    await controller().index(request(), res, jest.fn())

    expect(csraService.getReviewForEditing).not.toHaveBeenCalled()
    expect(res.render).toHaveBeenCalledWith('pages/prisonerCsra', expect.objectContaining({ canCancelReview: false }))
  })

  it('consumes a success flash and passes it to the notification banner', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    const success = { title: 'CSRA rating confirmed', content: 'Rating confirmed.' }
    const req = request()
    req.flash = jest.fn().mockReturnValue([success])
    const res = response()

    await controller().index(req, res, jest.fn())

    expect(req.flash).toHaveBeenCalledWith('success')
    expect(res.render).toHaveBeenCalledWith('pages/prisonerCsra', expect.objectContaining({ banner: { success } }))
  })

  it('does not display a success banner when there is no flash message', async () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    const res = response()

    await controller().index(request(), res, jest.fn())

    expect(res.locals.banner).toBeUndefined()
  })
})
