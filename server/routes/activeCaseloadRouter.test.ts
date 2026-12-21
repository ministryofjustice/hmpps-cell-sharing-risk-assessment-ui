import request from 'supertest'
import { appWithAllRoutes, flashProvider, user } from './testutils/appSetup'
import { Role } from '../utils/roles'
import { reviewSteps } from '../lib/transactionFlow/reviewConfig'
import type { Prisoner } from '../data/prisonerSearchApiTypes'

const overview = '/prisoner/A1234BC'
const prisoner: Prisoner = { prisonerNumber: 'A1234BC', firstName: 'JOHN', lastName: 'SMITH', prisonId: 'LEI' }
const editRoles = [Role.CSRA__ASSESSMENT_EDIT, Role.CSRA__REVIEW_EDIT]

describe('active caseload access to CSRA journeys', () => {
  const csraService = {
    getCurrentRating: jest.fn(),
    getDetailedRating: jest.fn(),
    getCsraAssessment: jest.fn(),
    startCsraAssessment: jest.fn(),
    updateCsraAssessment: jest.fn(),
    cancelCsraAssessment: jest.fn(),
    submitProvisionalRating: jest.fn(),
    submitFinalRating: jest.fn(),
    getReviewForEditing: jest.fn(),
    startCsraReview: jest.fn(),
    updateReviewAnswers: jest.fn(),
    cancelCsraReview: jest.fn(),
    submitInterimReviewRating: jest.fn(),
    submitFinalReview: jest.fn(),
  }
  const services = {
    csraService,
    prisonerSearchService: { getPrisoner: jest.fn() },
    manageUsersService: {
      getUserCaseloads: jest.fn(),
      getUserDetails: jest.fn().mockResolvedValue({ name: 'FIRST LAST' }),
    },
    activeAgenciesService: { isPrisonActive: jest.fn().mockResolvedValue(true) },
  }
  const app = (activeCaseloadId: string | (() => string | undefined) | undefined, roles: string[] = editRoles) =>
    appWithAllRoutes({
      services: services as never,
      userSupplier: () => ({ ...user, userRoles: roles }),
      activeCaseloadId,
    })

  beforeEach(() => {
    jest.clearAllMocks()
    services.prisonerSearchService.getPrisoner.mockResolvedValue(prisoner)
    services.manageUsersService.getUserCaseloads.mockResolvedValue({ caseloads: [{ id: 'LEI' }, { id: 'MDI' }] })
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: prisoner.prisonerNumber,
      finalRating: 'HIGH_GENERAL',
      riskTo: [],
      vulnerabilities: [],
    })
    csraService.getDetailedRating.mockResolvedValue({
      prisonerNumber: prisoner.prisonerNumber,
      status: 'COMPLETE',
      finalRating: 'HIGH_GENERAL',
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    csraService.getReviewForEditing.mockResolvedValue({ reviewId: '123', interimResult: null })
    flashProvider.mockReturnValue([])
  })

  it.each([
    [undefined, 'Start assessment', 'Start review'],
    ['CSRA_INITIAL_ASSESSMENT', 'Continue assessment', undefined],
    ['CSRA_REVIEW', 'Continue review', 'Cancel review'],
  ])('hides actions for an inactive caseload with in-progress type %s', async (type, firstAction, secondAction) => {
    if (type) {
      csraService.getCurrentRating.mockResolvedValue({
        prisonerNumber: prisoner.prisonerNumber,
        finalRating: 'HIGH_GENERAL',
        riskTo: [],
        vulnerabilities: [],
        inProgress: { type, reviewId: '123', startedBy: 'USER1' },
      })
    }

    const active = await request(app('LEI')).get(overview).expect(200)
    expect(active.text).toContain(firstAction)
    if (secondAction) expect(active.text).toContain(secondAction)
    if (type === 'CSRA_REVIEW') {
      expect(csraService.getReviewForEditing).toHaveBeenCalledWith(user.username, prisoner.prisonerNumber, '123')
    }

    const inactive = await request(app('MDI')).get(overview).expect(200)
    for (const action of [
      'Start assessment',
      'Continue assessment',
      'Start review',
      'Continue review',
      'Cancel review',
    ]) {
      expect(inactive.text).not.toContain(action)
    }
    expect(inactive.text).toContain('View complete CSRA history')
  })

  it.each([
    [[Role.CSRA__ASSESSMENT_EDIT], 'Start assessment', 'Start review'],
    [[Role.CSRA__REVIEW_EDIT], 'Start review', 'Start assessment'],
  ])('retains the role-based actions for %j', async (roles, shown, hidden) => {
    const page = await request(app('LEI', roles)).get(overview).expect(200)
    expect(page.text).toContain(shown)
    expect(page.text).not.toContain(hidden)
    const inactive = await request(app('MDI', roles)).get(overview).expect(200)
    expect(inactive.text).not.toContain(shown)
  })

  it('does not show actions without a CSRA role or active caseload', async () => {
    for (const instance of [app('LEI', []), app(undefined)]) {
      // eslint-disable-next-line no-await-in-loop
      const page = await request(instance).get(overview).expect(200)
      expect(page.text).not.toContain('Start assessment')
      expect(page.text).not.toContain('Start review')
    }
  })

  const assessmentPaths = [
    '/csra/start',
    '/csra/123',
    '/csra/123/warrants',
    '/csra/123/warrants/doc/file',
    '/csra/123/check-answers',
    '/csra/123/review-provisional',
    '/csra/123/select-rating',
    '/csra/123/confirm-rating/STANDARD',
    '/csra/123/cancel',
    '/csra/123/cancelled',
    '/csra/123/section/evidenceAndOffences/0',
  ]
  const reviewPaths = [
    '/review/123',
    '/review/reason',
    '/review/evidence',
    '/review/multidisciplinary-team-review',
    '/review/mdt-review-unavailable',
    '/review/interim-rating',
    '/review/confirm-interim-rating',
    '/review/interim-rating-confirmed',
    '/review/123/multidisciplinary-team-review',
    '/review/123/interim-rating',
    '/review/123/confirm-interim-rating',
    '/review/123/interim-rating-confirmed',
    '/review/123/select-rating',
    '/review/123/confirm-rating/STANDARD',
    '/review/123/check-answers',
    '/review/123/confirm-cancellation',
    '/review/cancelled',
    ...reviewSteps.map(step => `/review/123/${step.path}`),
  ]

  it.each([...assessmentPaths, ...reviewPaths])(
    'redirects GET and POST %s before accessing the journey',
    async path => {
      const instance = app('MDI')
      await request(instance)
        .get(`${overview}${path}?referrer=all-prisoners`)
        .expect(302)
        .expect('Location', `${overview}?referrer=all-prisoners`)
      await request(instance).post(`${overview}${path}`).send({}).expect(302).expect('Location', overview)
      for (const mock of Object.values(csraService)) expect(mock).not.toHaveBeenCalled()
    },
  )

  it('redirects the rating confirmation page outside the active caseload', async () => {
    await request(app('MDI')).get(`${overview}/rating-confirmed`).expect(302).expect('Location', overview)
  })

  it('keeps completed assessments readable from another caseload', async () => {
    await request(app('MDI')).get(`${overview}/csra/123/view`).expect(200)
    expect(csraService.getDetailedRating).toHaveBeenCalledWith(user.username, '123')
  })

  it('returns not found when the prisoner is not in any caseload', async () => {
    services.manageUsersService.getUserCaseloads.mockResolvedValue({ caseloads: [{ id: 'MDI' }] })
    await request(app('MDI')).get(overview).expect(404)
    await request(app('MDI')).get(`${overview}/csra/start`).expect(404)
  })

  it('does not allow GLOBAL_SEARCH or INACTIVE_BOOKINGS to bypass the active caseload', async () => {
    services.manageUsersService.getUserCaseloads.mockResolvedValue({ caseloads: [{ id: 'MDI' }] })
    const globalApp = app('MDI', [...editRoles, Role.GLOBAL_SEARCH])
    const page = await request(globalApp).get(overview).expect(200)
    expect(page.text).not.toContain('Start assessment')
    expect(page.text).not.toContain('Start review')
    await request(globalApp).get(`${overview}/csra/start`).expect(302).expect('Location', overview)

    services.prisonerSearchService.getPrisoner.mockResolvedValue({ ...prisoner, prisonId: 'OUT' })
    const inactiveApp = app('OUT', [...editRoles, Role.INACTIVE_BOOKINGS])
    await request(inactiveApp).get(`${overview}/review/reason`).expect(302).expect('Location', overview)
  })

  it('uses the sending prison as the active caseload for prisoners in transit', async () => {
    services.prisonerSearchService.getPrisoner.mockResolvedValue({ ...prisoner, prisonId: 'TRN', lastPrisonId: 'LEI' })
    csraService.getCurrentRating.mockResolvedValue({
      finalRating: 'HIGH_GENERAL',
      inProgress: { type: 'CSRA_REVIEW', reviewId: '123', startedBy: 'USER1' },
    })
    const sending = await request(app('LEI')).get(overview).expect(200)
    expect(sending.text).toContain('Continue review')
    const other = await request(app('MDI')).get(overview).expect(200)
    expect(other.text).not.toContain('Continue review')
    await request(app('MDI')).post(`${overview}/review/123/evidence`).expect(302).expect('Location', overview)
    expect(csraService.updateReviewAnswers).not.toHaveBeenCalled()
  })
})
