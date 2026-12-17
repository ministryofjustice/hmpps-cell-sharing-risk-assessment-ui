import type { Express } from 'express'
import request from 'supertest'
import { appWithAllRoutes, flashProvider, user } from './testutils/appSetup'
import AuditService from '../services/auditService'
import CsraService from '../services/csraService'
import PrisonerSearchService from '../services/prisonerSearchService'
import ManageUsersService from '../services/manageUsersService'
import PrisonApiService from '../services/prisonApiService'
import ActiveAgenciesService from '../services/activeAgenciesService'
import type { CsraDetailedRating, CsraReview, CsraReviewHistory, CsraReviewSummary } from '../data/csraApiTypes'
import type { Prisoner } from '../data/prisonerSearchApiTypes'
import { Role } from '../utils/roles'
import {
  CASELOAD_CONDITION,
  NomisPrisonOnDpsError,
  NomisScreenNotSetUpError,
  NomisSwitchNotSetUpError,
  NomisSwitchSetNationallyError,
} from '../utils/nomisSplash'
import type { SplashScreenCondition } from '../data/prisonApiTypes'
import WarrantsService, { type Warrant } from '../services/warrantsService'
import config from '../config'

jest.mock('../services/auditService')
jest.mock('../services/csraService')
jest.mock('../services/prisonerSearchService')
jest.mock('../services/manageUsersService')
jest.mock('../services/prisonApiService')
jest.mock('../services/activeAgenciesService')
jest.mock('../services/warrantsService')

const auditService = new AuditService(null) as jest.Mocked<AuditService>
const csraService = new CsraService(null) as jest.Mocked<CsraService>
const prisonerSearchService = new PrisonerSearchService(null) as jest.Mocked<PrisonerSearchService>
const manageUsersService = new ManageUsersService(null) as jest.Mocked<ManageUsersService>
const prisonApiService = new PrisonApiService(null, null, null) as jest.Mocked<PrisonApiService>
const activeAgenciesService = new ActiveAgenciesService(null) as jest.Mocked<ActiveAgenciesService>

const adminUser = { ...user, userRoles: [Role.CSRA__ADMIN] }

let app: Express

beforeEach(() => {
  // The prisoner fixtures below sit in LEI, which is in the user's caseloads, so the access guard
  // (checkPrisonerAccess) lets these requests through. Access rules are covered in
  // checkPrisonerAccess.test.ts.
  manageUsersService.getUserCaseloads.mockResolvedValue({
    username: 'user1',
    active: true,
    accountType: 'GENERAL',
    activeCaseload: { id: 'LEI', name: 'Leeds (HMP)' },
    caseloads: [{ id: 'LEI', name: 'Leeds (HMP)' }],
  })
  csraService.getRatingSummary.mockResolvedValue({
    prisonId: 'LEI',
    total: 1015,
    noRating: 0,
    highRisk: 217,
    standardRisk: 795,
  })
  app = appWithAllRoutes({
    services: {
      auditService,
      csraService,
      prisonerSearchService,
      manageUsersService,
      prisonApiService,
      activeAgenciesService,
    },
    userSupplier: () => user,
  })
})

/** The same app but signed in as a rollout admin, for the admin console tests. */
const adminApp = () =>
  appWithAllRoutes({
    services: {
      auditService,
      csraService,
      prisonerSearchService,
      manageUsersService,
      prisonApiService,
      activeAgenciesService,
    },
    userSupplier: () => adminUser,
  })

afterEach(() => {
  jest.resetAllMocks()
})

describe.each(['/prisoner/A1234BC/warrants', '/prisoner/A1234BC/csra/assessment-123/warrants'])(
  'GET %s',
  warrantsPath => {
    const warrantsService = new WarrantsService(null, null) as jest.Mocked<WarrantsService>
    const warrants: Warrant[] = Array.from({ length: 45 }, (_, i) => ({
      documentId: `doc-${i + 1}`,
      documentType: 'REMAND_WARRANT',
      courtName: 'Leeds Crown Court',
      hearingType: 'Remand',
      hearingDate: '2026-11-15T12:00:00',
      ingestionAt: '2026-11-16T12:00:00',
    }))
    const originallyEnabled = config.warrants.enabled

    beforeEach(() => {
      config.warrants.enabled = true
      activeAgenciesService.isPrisonActive.mockResolvedValue(true)
      prisonerSearchService.getPrisoner.mockResolvedValue({
        prisonerNumber: 'A1234BC',
        firstName: 'JOHN',
        lastName: 'SMITH',
        prisonId: 'LEI',
      })
      app = appWithAllRoutes({
        services: {
          auditService,
          csraService,
          prisonerSearchService,
          manageUsersService,
          prisonApiService,
          activeAgenciesService,
          warrantsService,
        },
        userSupplier: () => ({ ...user, userRoles: [Role.CSRA__ASSESSMENT_EDIT] }),
        activeCaseloadId: 'LEI',
      })
    })

    afterEach(() => {
      config.warrants.enabled = originallyEnabled
    })

    it('serves the warrant PDF without the admin role', async () => {
      const body = Buffer.from('%PDF-1.4 test warrant')
      warrantsService.getWarrantFile.mockResolvedValue({ body, contentType: 'application/pdf' })

      const response = await request(app).get(`${warrantsPath}/doc-1/file`).expect(200)

      expect(response.headers['content-disposition']).toBe('inline')
      expect(response.body).toEqual(body)
      expect(warrantsService.getWarrantFile).toHaveBeenCalledWith(user.username, 'A1234BC', 'doc-1')
    })

    it.each(['', '/doc-1/file'])('still rejects out-of-caseload access to %s', async suffix => {
      prisonerSearchService.getPrisoner.mockResolvedValue({
        prisonerNumber: 'A1234BC',
        firstName: 'JOHN',
        lastName: 'SMITH',
        prisonId: 'MDI',
      })

      await request(app).get(`${warrantsPath}${suffix}`).expect(404)

      expect(warrantsService.getWarrants).not.toHaveBeenCalled()
      expect(warrantsService.getWarrantFile).not.toHaveBeenCalled()
    })

    it('displays the hearing date rather than the date added', async () => {
      warrantsService.getWarrants.mockResolvedValue(warrants.slice(0, 1))

      const response = await request(app).get(warrantsPath).expect(200)

      expect(response.text).toContain('>Hearing date</dt>')
      expect(response.text).toContain('data-qa="warrant-hearing-date">15 November 2026</dd>')
      expect(response.text).not.toContain('Date added')
      expect(response.text).not.toContain('16 November 2026')
    })

    it('redirects to the parent page when there are no warrants', async () => {
      warrantsService.getWarrants.mockResolvedValue([])

      await request(app)
        .get(warrantsPath)
        .expect(302)
        .expect('Location', warrantsPath.replace(/\/warrants$/, ''))
    })

    it.each([1, 20, 21])('shows pagination only above twenty results (%i warrants)', async count => {
      warrantsService.getWarrants.mockResolvedValue(warrants.slice(0, count))

      const response = await request(app).get(warrantsPath).expect(200)
      const html = response.text.replace(/\s+/g, ' ')

      expect(html.match(/data-qa="warrant"/g) ?? []).toHaveLength(Math.min(count, 20))
      expect(html.match(/class="govuk-pagination"/g) ?? []).toHaveLength(count > 20 ? 2 : 0)
      expect(html).toContain(
        `Showing <strong>1</strong> to <strong>${Math.min(count, 20)}</strong> of <strong>${count}</strong> warrant${count === 1 ? '' : 's'}`,
      )
    })

    it('places controls around the list and preserves sorting when navigating', async () => {
      warrantsService.getWarrants.mockResolvedValue(warrants)

      const response = await request(app).get(`${warrantsPath}?sort=earliest&page=2`).expect(200)
      const html = response.text.replace(/\s+/g, ' ')

      expect(html.match(/data-qa="warrant"/g)).toHaveLength(20)
      expect(html).toContain('Showing <strong>21</strong> to <strong>40</strong> of <strong>45</strong> warrants')
      expect(html).toContain(`href="${warrantsPath}/doc-21/file"`)
      expect(html).toContain(`href="${warrantsPath}/doc-40/file"`)
      expect(html).not.toContain(`href="${warrantsPath}/doc-41/file"`)
      expect(html.match(/aria-current="page"/g)).toHaveLength(2)
      expect(html).toContain(`href="${warrantsPath}?sort=recent"`)
      expect(html.indexOf('data-qa="warrants-count"')).toBeLessThan(html.indexOf('class="govuk-pagination"'))
      expect(html.indexOf('class="govuk-pagination"')).toBeLessThan(html.indexOf('class="csra-warrants"'))
      expect(html.lastIndexOf('data-qa="warrant"')).toBeLessThan(html.lastIndexOf('class="govuk-pagination"'))

      const nextHref = html.match(/href="([^"]+)" rel="next"/)?.[1].replace(/&amp;/g, '&')
      expect(nextHref).toBe('?sort=earliest&page=3')
      const last = await request(app).get(`${warrantsPath}${nextHref}`).expect(200)
      expect(last.text.match(/data-qa="warrant"/g)).toHaveLength(5)
      expect(last.text.replace(/\s+/g, ' ')).toContain(
        'Showing <strong>41</strong> to <strong>45</strong> of <strong>45</strong> warrants',
      )
      expect(last.text).not.toContain('rel="next"')
      const previousHref = last.text.match(/href="([^"]+)" rel="prev"/)?.[1].replace(/&amp;/g, '&')
      expect(previousHref).toBe('?sort=earliest&page=2')
      const previous = await request(app).get(`${warrantsPath}${previousHref}`).expect(200)
      expect(previous.text).toBe(response.text)
      expect(warrantsService.getWarrants).toHaveBeenLastCalledWith('user1', 'A1234BC', 'earliest')
    })
  },
)

describe('GET /', () => {
  it('should render index page', () => {
    return request(app)
      .get('/')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Cell sharing risk assessment (CSRA)')
      })
  })
})

describe('GET /prisoner/:prisonerNumber', () => {
  const prisoner: Prisoner = {
    prisonerNumber: 'A1234BC',
    firstName: 'JOHN',
    lastName: 'SMITH',
    prisonId: 'LEI',
    prisonName: 'Moorland (HMP)',
    cellLocation: 'A-1-001',
  }

  beforeEach(() => {
    prisonerSearchService.getPrisoner.mockResolvedValue(prisoner)
  })

  it('renders the current CSRA for a prisoner and audits the page view', () => {
    const csra: CsraDetailedRating = {
      prisonerNumber: 'A1234BC',
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      provisional: false,
      reviewId: 'de91dfa7-821f-4552-a427-bf2f32eafeb0',
      riskTo: [{ category: 'DIFFERENT_ETHNICITY', details: 'Racist towards other ethnicities.' }],
      vulnerabilities: [{ category: 'NEURODIVERSITY', details: null }],
      finalDate: '2026-07-01',
      stages: [],
    }
    csraService.getCurrentRating.mockResolvedValue(csra)

    return request(app)
      .get('/prisoner/A1234BC')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('John Smith')
        expect(res.text).toContain('A1234BC')
        expect(res.text).toContain('High risk – specific')
        expect(res.text).toContain('Different ethnicity')
        expect(res.text).toContain('Neurodiversity')
        expect(res.text).toContain('1 July 2026')
        expect(prisonerSearchService.getPrisoner).toHaveBeenCalledWith(user.username, 'A1234BC')
        expect(csraService.getCurrentRating).toHaveBeenCalledWith(user.username, 'A1234BC')
      })
  })

  it.each([
    ['ASSESSMENT', 'Full assessment not completed due to prisoner transfer.'],
    ['REVIEW', 'Review not completed due to prisoner transfer.'],
  ] as const)(
    'explains an inherited %s provisional rating was not completed after transfer',
    (assessmentType, message) => {
      csraService.getCurrentRating.mockResolvedValue({
        prisonerNumber: 'A1234BC',
        status: 'COMPLETE',
        provisionalRating: 'HIGH_GENERAL',
        provisional: true,
        ratingStage: 'PROVISIONAL',
        inheritedAfterTransfer: true,
        assessmentType,
        riskTo: [],
        vulnerabilities: [],
        stages: [],
      })

      return request(app)
        .get('/prisoner/A1234BC')
        .expect(200)
        .expect(res => {
          expect(res.text.replace(/\s+/g, ' ')).toContain(message)
        })
    },
  )

  it('does not explain a provisional rating as not completed when it was not inherited after transfer', () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'COMPLETE',
      provisionalRating: 'HIGH_GENERAL',
      provisional: true,
      ratingStage: 'PROVISIONAL',
      inheritedAfterTransfer: false,
      assessmentType: 'ASSESSMENT',
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('not completed due to prisoner transfer')
      })
  })

  it.each([false, true])(
    'does not link to an interim review, inherited after transfer: %s',
    async inheritedAfterTransfer => {
      csraService.getCurrentRating.mockResolvedValue({
        prisonerNumber: 'A1234BC',
        status: 'PROVISIONAL',
        provisionalRating: 'HIGH_GENERAL',
        provisional: true,
        ratingStage: 'INTERIM',
        assessmentType: 'REVIEW',
        inheritedAfterTransfer,
        riskTo: [],
        vulnerabilities: [],
        stages: [],
      })
      const { text } = await request(app).get('/prisoner/A1234BC').expect(200)
      expect(text).not.toContain('View full review')
    },
  )

  it('renders the provisional high-specific confirmation with the next steps', () => {
    app = appWithAllRoutes({
      services: {
        auditService,
        csraService,
        prisonerSearchService,
        manageUsersService,
        prisonApiService,
        activeAgenciesService,
      },
      userSupplier: () => user,
      activeCaseloadId: 'LEI',
    })
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'PROVISIONAL',
      provisionalRating: 'HIGH_SPECIFIC',
      provisional: true,
      ratingStage: 'PROVISIONAL',
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })

    return request(app)
      .get('/prisoner/A1234BC/rating-confirmed')
      .expect(200)
      .expect(res => {
        const text = res.text.replace(/\s+/g, ' ')
        expect(text).toContain('Provisional CSRA rating confirmed')
        expect(text).toContain('John is rated High risk – specific (provisional)')
        expect(text).toContain('What must happen next')
        expect(csraService.getCurrentRating).toHaveBeenCalledWith(user.username, 'A1234BC')
      })
  })

  it('shows a no-CSRA message when the prisoner has no current rating', () => {
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'NO_RATING',
      provisional: false,
      finalRating: null,
      provisionalRating: null,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('No rating')
        expect(res.text).toContain('This person requires an assessment.')
      })
  })
})

describe('GET /prisoner/:prisonerNumber/history', () => {
  const prisoner: Prisoner = {
    prisonerNumber: 'A1234BC',
    firstName: 'DANIEL',
    lastName: 'HAVERS',
    dateOfBirth: '1972-02-03',
    prisonId: 'LEI',
    pncNumber: '15/17564AG',
  }

  const history: CsraReviewHistory = {
    summary: {
      totalCsras: 13,
      highCount: 2,
      standardCount: 11,
      firstAssessmentDate: '2011-06-15',
      lastAssessmentDate: '2025-10-11',
      lastHighDate: '2013-07-14',
      ratings: ['HIGH', 'HIGH_SPECIFIC', 'STANDARD'],
      establishments: [],
    },
    content: [
      {
        id: 'de91dfa7-821f-4552-a427-bf2f32eafeb0',
        type: 'CSRA_REVIEW',
        assessmentType: 'REVIEW',
        rating: 'HIGH_SPECIFIC',
        reviewComment: 'Cannot share with specific groups.',
        recordedDate: '2024-07-23',
        finalRating: 'HIGH_SPECIFIC',
        finalReviewComment: 'Cannot share with specific groups.',
        finalRecordedDate: '2024-07-23',
        finalPrisonId: 'LEI',
        finalPrisonName: null,
        provisionalRating: null,
        provisionalRecordedDate: null,
        provisionalPrisonId: null,
        provisionalPrisonName: null,
        interimReviewer: null,
        closureReason: null,
        riskTo: [],
        vulnerabilities: [],
        prisonId: 'LEI',
        prisonName: null,
      },
    ],
    page: 0,
    size: 10,
    totalElements: 13,
    totalPages: 2,
  }

  const entry = (overrides: Partial<CsraReviewSummary> = {}): CsraReviewSummary => ({
    id: 'de91dfa7-821f-4552-a427-bf2f32eafeb0',
    type: 'CSRA_INITIAL_ASSESSMENT',
    assessmentType: 'ASSESSMENT',
    rating: 'STANDARD',
    reviewComment: 'Final assessment notes.',
    recordedDate: '2025-10-11',
    finalRating: 'STANDARD',
    finalReviewComment: 'Final assessment notes.',
    finalRecordedDate: '2025-10-11',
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
    ...overrides,
  })

  const showEntry = (review: CsraReviewSummary) => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      content: [review],
      totalElements: 1,
      totalPages: 1,
    })
    return request(app).get('/prisoner/A1234BC/history').expect(200)
  }

  const visibleText = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

  beforeEach(() => {
    prisonerSearchService.getPrisoner.mockResolvedValue(prisoner)
  })

  it('renders the history list, summary and banner, and audits the page view', () => {
    csraService.getHistory.mockResolvedValue(history)

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('CSRA history')
        expect(res.text).toContain('Daniel Havers')
        expect(res.text).toContain('15/17564AG') // PNC in the banner
        expect(res.text).toContain('3 February 1972') // DOB in the banner
        expect(res.text).toContain('HIGH RISK')
        expect(res.text).toContain('SPECIFIC')
        expect(res.text).toContain('Cannot share with specific groups.')
        expect(res.text).toContain('Reviewed at LEI')
        expect(res.text).toContain('June 2011') // summary date range
        expect(res.text).toContain('Last high 14 July 2013')
        expect(res.text).toContain('13 CSRAs</strong>')
        expect(csraService.getHistory).toHaveBeenCalledWith(user.username, 'A1234BC', {
          page: '0',
          size: '10',
          ratings: undefined,
          establishments: undefined,
          fromDate: undefined,
          toDate: undefined,
        })
        expect(csraService.getHistory).toHaveBeenCalledTimes(1)
      })
  })

  it('passes whitelisted rating/establishment/date filters and the zero-based page to the service', () => {
    csraService.getHistory.mockResolvedValue(history)

    return request(app)
      .get('/prisoner/A1234BC/history?ratings=HIGH&ratings=BOGUS&establishments=lei&fromDate=1/1/2020&page=2')
      .expect(200)
      .expect(() => {
        expect(csraService.getHistory).toHaveBeenCalledWith(user.username, 'A1234BC', {
          page: '1',
          size: '10',
          ratings: ['HIGH'],
          establishments: ['LEI'],
          fromDate: '2020-01-01',
          toDate: undefined,
        })
      })
  })

  it('renders establishment checkboxes and resolves prison names when the summary supplies them', () => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      summary: {
        ...history.summary,
        establishments: [
          { prisonId: 'HLI', prisonName: 'Hull (HMP)' },
          { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
        ],
      },
    })

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect(200)
      .expect(res => {
        // Establishment filter checkboxes
        expect(res.text).toContain('Hull (HMP)')
        expect(res.text).toContain('value="LEI"')
        // The provenance resolves the prison name instead of the raw id
        expect(res.text).toContain('Reviewed at Leeds (HMP)')
        expect(res.text).not.toContain('Reviewed at LEI')
      })
  })

  it('shows an empty message when the prisoner has no history', () => {
    csraService.getHistory.mockResolvedValue({
      summary: { ...history.summary, totalCsras: 0, highCount: 0, standardCount: 0 },
      content: [],
      page: 0,
      size: 10,
      totalElements: 0,
      totalPages: 0,
    })

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There are no CSRA assessments or reviews for this prisoner.')
      })
  })

  it('returns 404 for an invalid prisoner number', () => {
    return request(app).get('/prisoner/not-a-number/history').expect(404)
  })

  it('keeps the originating worklist on the filter form, the links and the pagination', () => {
    csraService.getHistory.mockResolvedValue(history)

    return request(app)
      .get('/prisoner/A1234BC/history?from=due-for-review&ratings=HIGH&page=2')
      .expect(200)
      .expect(res => {
        // A GET form rebuilds the query string, so the origin has to be a field.
        expect(res.text).toContain('name="referrer" value="due-for-review"')
        expect(res.text).toContain('href="/prisoner/A1234BC/history?referrer=due-for-review"') // clear filters
        expect(res.text).toContain(
          'href="/prisoner/A1234BC/csra/de91dfa7-821f-4552-a427-bf2f32eafeb0/view?referrer=due-for-review&amp;referrer=history"',
        )
        // Pagination links come from the controller's base query params.
        expect(res.text).toContain('referrer=due-for-review&amp;ratings=HIGH&amp;page=')
      })
  })

  it('shows the breadcrumb, selected tab, identity banner, tiles, filter panel and both pagination controls to a user without CSRA roles', async () => {
    csraService.getHistory.mockResolvedValue(history)
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'NO_RATING',
      provisional: false,
      finalRating: null,
      provisionalRating: null,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
    const current = await request(app).get('/prisoner/A1234BC').expect(200)
    const response = await request(app).get('/prisoner/A1234BC/history').expect(200)
    const text = visibleText(response.text)
    expect(text).toContain('Digital Prison Services')
    expect(text).toContain('CSRA history')
    expect(response.text).toMatch(/<h1[^>]*>CSRA history<\/h1>/)
    expect(response.text).toMatch(/aria-current="page"[^>]*>CSRA history<\/a>/)
    expect(response.text.match(/class="csra-summary__card"/g)).toHaveLength(3)
    expect(response.text).toContain('data-qa="csra-filter-panel"')
    expect(response.text).toContain('data-qa="csra-history-entry"')
    expect(response.text.match(/data-qa="pagination"/g)).toHaveLength(2)
    expect(text).toContain('Showing 1 to 10 of 13 CSRAs')
    expect(response.text.match(/data-qa="prisoner-banner"[\s\S]*?<\/dl>/)?.[0]).toBe(
      current.text.match(/data-qa="prisoner-banner"[\s\S]*?<\/dl>/)?.[0],
    )
  })

  it('shows a single-month range, zero counts without a last-high hint, and hides pagination for one entry', async () => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      summary: {
        ...history.summary,
        totalCsras: 1,
        highCount: 0,
        standardCount: 0,
        firstAssessmentDate: '2025-10-11',
        lastAssessmentDate: '2025-10-11',
        lastHighDate: null,
      },
      content: [entry()],
      totalElements: 1,
      totalPages: 1,
    })
    const response = await request(app).get('/prisoner/A1234BC/history').expect(200)
    const text = visibleText(response.text)
    expect(text).toContain('Total CSRAs 1 October 2025')
    expect(text).toContain('High ratings 0')
    expect(text).toContain('Standard ratings 0')
    expect(text).not.toContain('Last high')
    expect(response.text).not.toContain('data-qa="pagination"')
    expect(text).not.toContain('Showing 1 to')
  })

  it('keeps full-history tiles and options when filters return no results', async () => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      content: [],
      totalElements: 0,
      totalPages: 0,
    })
    const response = await request(app).get('/prisoner/A1234BC/history?ratings=HIGH').expect(200)
    const text = visibleText(response.text)
    expect(text).toContain('Total CSRAs 13 June 2011 – October 2025')
    expect(text).toContain('High ratings 2 Last high 14 July 2013')
    expect(text).toContain('No history has been found for the selected filters.')
    for (const suggestion of [
      'different CSRA rating types',
      'different establishments',
      'different dates',
      'clear filters',
    ]) {
      expect(text).toContain(suggestion)
    }
    expect(response.text).toContain('data-qa="csra-filter-panel"')
    expect(response.text).not.toContain('data-qa="csra-history-entry"')
    expect(csraService.getHistory).toHaveBeenCalledTimes(1)
  })

  it('hides the summary, filters and results when there is no history', async () => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      summary: { ...history.summary, totalCsras: 0, highCount: 0, standardCount: 0 },
      content: [],
      totalElements: 0,
      totalPages: 0,
    })
    const response = await request(app).get('/prisoner/A1234BC/history').expect(200)
    expect(response.text).toContain('There are no CSRA assessments or reviews for this prisoner.')
    for (const qa of ['csra-summary', 'csra-filters', 'csra-history-entry', 'pagination', 'no-results']) {
      expect(response.text).not.toContain(`data-qa="${qa}"`)
    }
  })

  it('renders final assessments with and without a separately dated provisional comment', async () => {
    const final = await showEntry(entry())
    expect(visibleText(final.text)).toContain(
      'Assessment STANDARD RISK View full assessment Assessment comment: Final assessment notes. Assessed at Leeds (HMP) 11 October 2025',
    )
    expect(final.text).not.toContain('Provisional assessment comment:')
    const staged = await showEntry(
      entry({
        provisionalRating: 'HIGH_GENERAL',
        provisionalReviewComment: 'Initial notes.',
        provisionalRecordedDate: '2025-10-09',
        provisionalPrisonId: 'MDI',
        provisionalPrisonName: 'Moorland (HMP & YOI)',
      }),
    )
    const text = visibleText(staged.text)
    expect(text).toContain('Assessment comment: Final assessment notes. Assessed at Leeds (HMP) 11 October 2025')
    expect(text).toContain(
      'Provisional assessment comment: Initial notes. Assessed at Moorland (HMP &amp; YOI) 9 October 2025',
    )
  })

  it('uses the stage-specific fields instead of deprecated rating, comment and date fields', async () => {
    const response = await showEntry(
      entry({
        rating: 'HIGH',
        reviewComment: 'Outdated comment',
        recordedDate: '2020-01-01',
        finalRating: 'STANDARD',
        finalReviewComment: 'Current comment',
        finalRecordedDate: '2025-10-11',
      }),
    )
    const text = visibleText(response.text)
    expect(text).toContain('STANDARD RISK')
    expect(text).toContain('Current comment')
    expect(text).toContain('11 October 2025')
    expect(text).not.toContain('Outdated comment')
    expect(text).not.toContain('1 January 2020')
  })

  it('renders a provisional high-specific assessment with risk lists and its only comment', async () => {
    const response = await showEntry(
      entry({
        finalRating: null,
        finalRecordedDate: null,
        finalReviewComment: null,
        provisionalRating: 'HIGH_SPECIFIC',
        provisionalReviewComment: 'Initial notes.',
        provisionalRecordedDate: '2025-10-11',
        provisionalPrisonId: 'LEI',
        provisionalPrisonName: 'Leeds (HMP)',
        riskTo: [{ category: 'DIFFERENT_ETHNICITY', details: 'Threats' }],
        vulnerabilities: [{ category: 'NEURODIVERSITY' }],
      }),
    )
    const text = visibleText(response.text)
    expect(text).toContain('Provisional assessment HIGH RISK SPECIFIC (PROVISIONAL) View full provisional assessment')
    expect(text).toContain('Risk to: Different ethnicity — Threats')
    expect(text).toContain('Vulnerable due to: Neurodiversity')
    expect(text).toContain('Provisional assessment comment: Initial notes. Assessed at Leeds (HMP) 11 October 2025')
    expect(text).not.toContain('Assessment comment:')
  })

  it('renders reviews and interim reviews with the original comment labels and provenance', async () => {
    const review = await showEntry(
      entry({
        type: 'CSRA_REVIEW',
        assessmentType: 'REVIEW',
        finalReviewComment: 'Reviewed notes.',
      }),
    )
    expect(visibleText(review.text)).toContain(
      'Review STANDARD RISK View full review Review comment: Reviewed notes. Reviewed at Leeds (HMP) 11 October 2025',
    )
    manageUsersService.getUserDetails.mockResolvedValue({
      username: 'NQP56Y',
      name: 'Neil Reviewer',
      active: true,
      authSource: 'nomis',
      userId: '12345',
    })
    const interim = await showEntry(
      entry({
        type: 'CSRA_REVIEW',
        assessmentType: 'REVIEW',
        finalRating: null,
        finalRecordedDate: null,
        provisionalRating: 'HIGH_GENERAL',
        provisionalReviewComment: 'Urgent review.',
        provisionalRecordedDate: '2025-10-11',
        provisionalPrisonId: 'MDI',
        provisionalPrisonName: 'Moorland (HMP & YOI)',
        interimReviewer: 'NQP56Y',
      }),
    )
    expect(visibleText(interim.text)).toContain(
      'Review HIGH RISK GENERAL (INTERIM) Interim rating reason: Urgent review. Reviewed at Moorland (HMP &amp; YOI) by Neil Reviewer 11 October 2025',
    )
    expect(manageUsersService.getUserDetails).toHaveBeenCalledWith(user.username, 'NQP56Y')
    expect(interim.text).not.toContain('data-qa="view-full-link"')
  })

  it('shows risk and vulnerability details above the comment for a high-specific review', async () => {
    const response = await showEntry(
      entry({
        type: 'CSRA_REVIEW',
        assessmentType: 'REVIEW',
        finalRating: 'HIGH_SPECIFIC',
        finalReviewComment: 'Specific review notes.',
        riskTo: [{ category: 'GANG_MEMBERS', details: 'Named group' }],
        vulnerabilities: [{ category: 'MENTAL_HEALTH', details: 'Needs support' }],
      }),
    )
    const text = visibleText(response.text)
    expect(text).toContain('Risk to: Gang members — Named group')
    expect(text).toContain('Vulnerable due to: Mental health — Needs support')
    expect(text.indexOf('Risk to:')).toBeLessThan(text.indexOf('Review comment:'))
    expect(text.indexOf('Vulnerable due to:')).toBeLessThan(text.indexOf('Review comment:'))
  })

  it.each([
    ['ASSESSMENT', 'NOT_COMPLETED_PRISONER_TRANSFER', 'Full assessment not completed due to prisoner transfer.'],
    ['ASSESSMENT', 'NOT_COMPLETED_PRISONER_RELEASE', 'Full assessment not completed due to prisoner release.'],
    ['REVIEW', 'NOT_COMPLETED_PRISONER_TRANSFER', 'Review not completed due to prisoner transfer.'],
    ['REVIEW', 'NOT_COMPLETED_PRISONER_RELEASE', 'Review not completed due to prisoner release.'],
  ] as const)(
    'shows the closure reason above comments for %s on %s',
    async (assessmentType, closureReason, message) => {
      const response = await showEntry(
        entry({
          type: assessmentType === 'REVIEW' ? 'CSRA_REVIEW' : 'CSRA_INITIAL_ASSESSMENT',
          assessmentType,
          closureReason,
          rating: 'HIGH_GENERAL',
          reviewComment: 'Unfinished rating.',
          finalRating: null,
          finalRecordedDate: null,
          provisionalRating: 'HIGH_GENERAL',
          provisionalReviewComment: 'Unfinished rating.',
          provisionalRecordedDate: '2025-10-11',
        }),
      )
      const text = visibleText(response.text)
      expect(text).toContain(message)
      expect(text.indexOf(message)).toBeLessThan(
        text.indexOf(assessmentType === 'REVIEW' ? 'Interim rating reason:' : 'Provisional assessment comment:'),
      )
    },
  )

  it.each([
    ['HI', 'APPROVED', 'HIGH RISK', 'Approved'],
    ['STANDARD', 'APPROVED', 'STANDARD RISK', 'Approved'],
    ['LOW', 'NOT_APPROVED', 'Low risk', 'Not approved'],
    ['MED', 'APPROVED', 'Medium risk', 'Level changed at approval'],
  ] as const)('renders NOMIS %s with %s status', async (level, approvalStatus, ratingText, tagText) => {
    const response = await showEntry(
      entry({
        type: 'NOMIS_REVIEW',
        assessmentType: 'REVIEW',
        prisonId: null,
        prisonName: null,
        legacy: {
          level,
          approvalStatus,
          calculatedLevel: level === 'MED' ? 'LOW' : level,
          assessmentDate: '2011-06-15',
          approvalDate: '2011-06-17',
        },
      }),
    )
    const text = visibleText(response.text)
    expect(text).toContain(ratingText)
    expect(text).toContain(tagText)
    expect(text).toContain('View details')
    expect(text).toContain('No approval comment entered.')
    expect(text).toContain('No assessment comment entered.')
    expect(text).not.toContain('Recorded at')
    expect(text).toContain('17 June 2011')
    expect(text).toContain('15 June 2011')
    if (level === 'LOW' || level === 'MED') {
      expect(response.text).toMatch(/<strong class="govuk-heading-m">(?:Low|Medium) risk<\/strong>/)
    } else {
      expect(response.text).toContain('risk-badge')
    }
    const tagColor = approvalStatus === 'NOT_APPROVED' ? 'orange' : 'green'
    expect(response.text).toContain(`govuk-tag--${level === 'MED' ? 'blue' : tagColor}`)
  })

  it('does not invent an approval state or approval date for a NOMIS row with no approval', async () => {
    const response = await showEntry(
      entry({
        type: 'NOMIS_REVIEW',
        assessmentType: 'REVIEW',
        legacy: { level: 'HI', calculatedLevel: null, assessmentDate: '2011-06-15' },
      }),
    )
    expect(visibleText(response.text)).not.toContain('Approval comment:')
    expect(visibleText(response.text)).toContain('at Leeds (HMP) 15 June 2011')
    expect(response.text).not.toContain('data-qa="approval-state"')
    expect(visibleText(response.text)).not.toContain('Approved at')
  })

  it('does not badge a legacy assessment as provisional or show level changed without approval', async () => {
    const response = await showEntry(
      entry({
        type: 'FULL',
        assessmentType: 'ASSESSMENT',
        finalRating: null,
        finalRecordedDate: null,
        provisionalRating: 'HIGH_GENERAL',
        provisionalRecordedDate: '2011-06-15',
        legacy: {
          level: 'HI',
          calculatedLevel: 'LOW',
          approvalStatus: 'NOT_APPROVED',
          assessmentDate: '2011-06-15',
        },
      }),
    )
    const text = visibleText(response.text)
    expect(text).toContain('HIGH RISK')
    expect(text).toContain('Not approved')
    expect(text).not.toContain('(PROVISIONAL)')
    expect(text).not.toContain('Level changed at approval')
    expect(text).toContain('View details')
  })

  it('lists assessments, reviews and NOMIS entries together in API order, with a ten-result page and matching pagination windows', async () => {
    const entryTypes = ['CSRA_INITIAL_ASSESSMENT', 'CSRA_REVIEW', 'NOMIS_REVIEW'] as const
    csraService.getHistory.mockResolvedValue({
      ...history,
      content: Array.from({ length: 10 }, (_, index) =>
        entry({
          id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
          finalReviewComment: `History item ${index + 1}`,
          type: entryTypes[index] ?? entryTypes[0],
          assessmentType: index === 1 || index === 2 ? 'REVIEW' : 'ASSESSMENT',
          legacy:
            index === 2
              ? {
                  level: 'HI',
                  calculatedLevel: null,
                  assessmentDate: '2025-10-09',
                  assessmentComment: 'History item 3',
                }
              : undefined,
        }),
      ),
    })
    const first = await request(app).get('/prisoner/A1234BC/history').expect(200)
    expect(first.text.match(/data-qa="csra-history-entry"/g)).toHaveLength(10)
    expect(first.text.match(/data-qa="pagination"/g)).toHaveLength(2)
    expect(visibleText(first.text)).toContain('Showing 1 to 10 of 13 CSRAs')
    expect(first.text.indexOf('History item 1')).toBeLessThan(first.text.indexOf('History item 2'))
    expect(first.text.indexOf('History item 2')).toBeLessThan(first.text.indexOf('History item 3'))

    csraService.getHistory.mockResolvedValue({
      ...history,
      page: 1,
      content: [entry({ finalReviewComment: 'Page two result' })],
      totalElements: 13,
    })
    const second = await request(app).get('/prisoner/A1234BC/history?page=2').expect(200)
    expect(visibleText(second.text)).toContain('Showing 11 to 13 of 13 CSRAs')
    expect(second.text.match(/data-qa="pagination"/g)).toHaveLength(2)
    expect(csraService.getHistory).toHaveBeenLastCalledWith(
      user.username,
      'A1234BC',
      expect.objectContaining({ page: '1', size: '10' }),
    )
  })

  it('does not show pagination or a count for exactly ten entries', async () => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      content: Array.from({ length: 10 }, (_, index) => entry({ id: `assessment-${index}` })),
      totalElements: 10,
      totalPages: 1,
    })
    const response = await request(app).get('/prisoner/A1234BC/history').expect(200)
    expect(response.text.match(/data-qa="csra-history-entry"/g)).toHaveLength(10)
    expect(response.text).not.toContain('data-qa="pagination"')
    expect(visibleText(response.text)).not.toContain('Showing 1 to')
  })

  it('offers only rating types and establishments present in the full history, with multi-selects and MoJ date pickers', async () => {
    csraService.getHistory.mockResolvedValue({
      ...history,
      summary: {
        ...history.summary,
        ratings: [
          'STANDARD',
          'HIGH_GENERAL',
          'HIGH_SPECIFIC',
          'HIGH_GENERAL_PROVISIONAL',
          'HIGH_SPECIFIC_PROVISIONAL',
          'HIGH_GENERAL_INTERIM',
          'HIGH',
          'STANDARD_LEGACY',
          'LOW',
          'MED',
          'PEND',
        ],
        establishments: [
          { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
          { prisonId: 'HLI', prisonName: 'Hull (HMP)' },
        ],
      },
    })
    const response = await request(app)
      .get('/prisoner/A1234BC/history?ratings=HIGH&ratings=LOW&establishments=LEI&establishments=HLI')
      .expect(200)
    const text = visibleText(response.text)
    for (const label of [
      'Standard risk',
      'High risk – general',
      'High risk – specific',
      'High risk – general (provisional)',
      'High risk – specific (provisional)',
      'High risk – general (interim)',
      'High risk',
      'Standard risk (legacy)',
      'Low',
      'Medium',
      'Pending',
      'Leeds (HMP)',
      'Hull (HMP)',
    ]) {
      expect(text).toContain(label)
    }
    expect(response.text).toMatch(/name="ratings"[^>]*value="HIGH" checked/)
    expect(response.text).toMatch(/name="ratings"[^>]*value="LOW" checked/)
    expect(response.text).toMatch(/name="establishments"[^>]*value="LEI" checked/)
    expect(response.text).toMatch(/name="establishments"[^>]*value="HLI" checked/)
    expect(response.text).toContain('data-module="moj-date-picker"')
    expect(response.text).toContain('name="fromDate"')
    expect(response.text).toContain('name="toDate"')
    expect(response.text).toContain('Apply')
    expect(response.text).toContain('Clear filters')
  })

  it.each([
    ['fromDate=1/1/2020', '2020-01-01', undefined],
    ['toDate=31/12/2024', undefined, '2024-12-31'],
    ['', undefined, undefined],
  ])('accepts an open-ended or empty date filter (%s)', async (query, fromDate, toDate) => {
    csraService.getHistory.mockResolvedValue(history)
    await request(app)
      .get(`/prisoner/A1234BC/history${query ? `?${query}` : ''}`)
      .expect(200)
    expect(csraService.getHistory).toHaveBeenLastCalledWith(
      user.username,
      'A1234BC',
      expect.objectContaining({ fromDate, toDate }),
    )
  })

  it('reports reversed dates, retains the entered values and does not apply the invalid filter', async () => {
    csraService.getHistory.mockResolvedValue(history)
    const response = await request(app)
      .get('/prisoner/A1234BC/history?ratings=HIGH&fromDate=2/1/2025&toDate=1/1/2025')
      .expect(200)
    expect(visibleText(response.text)).toContain('&#39;Date from&#39; must be on or before &#39;Date to&#39;')
    expect(response.text).toContain('value="2/1/2025"')
    expect(response.text).toContain('value="1/1/2025"')
    expect(csraService.getHistory).toHaveBeenLastCalledWith(user.username, 'A1234BC', {
      establishments: undefined,
      fromDate: undefined,
      page: '0',
      ratings: ['HIGH'],
      size: '10',
      toDate: '2025-01-01',
    })
  })
})

describe('breadcrumbs', () => {
  const prisoner: Prisoner = {
    prisonerNumber: 'A1234BC',
    firstName: 'DANIEL',
    lastName: 'HAVERS',
    prisonId: 'LEI',
  }

  /** The breadcrumb nav only, so assertions cannot be satisfied by links elsewhere on the page. */
  const trail = (html: string) => html.match(/<nav class="govuk-breadcrumbs.*?<\/nav>/s)?.[0] ?? ''

  beforeEach(() => {
    prisonerSearchService.getPrisoner.mockResolvedValue(prisoner)
    csraService.getCurrentRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'NO_RATING',
      provisional: false,
      finalRating: null,
      provisionalRating: null,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    })
  })

  it('ends at the prisoner on the current rating page, with no worklist', () => {
    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(trail(res.text)).toContain('Digital Prison Services')
        expect(trail(res.text)).toContain('CSRA')
        expect(trail(res.text)).toContain('Daniel Havers')
        expect(trail(res.text)).not.toContain('due-for-review')
      })
  })

  it('includes the worklist the prisoner was reached from', () => {
    return request(app)
      .get('/prisoner/A1234BC?from=due-for-review')
      .expect(200)
      .expect(res => {
        expect(trail(res.text)).toContain('href="/due-for-review"')
        expect(trail(res.text)).toContain('High risk prisoners due for review')
      })
  })

  it('links the prisoner crumb back to the current rating from the history page, keeping the worklist', () => {
    csraService.getHistory.mockResolvedValue({
      summary: {
        totalCsras: 0,
        highCount: 0,
        standardCount: 0,
        firstAssessmentDate: null,
        lastAssessmentDate: null,
        lastHighDate: null,
        ratings: [],
        establishments: [],
      },
      content: [],
      page: 0,
      size: 10,
      totalElements: 0,
      totalPages: 0,
    })

    return request(app)
      .get('/prisoner/A1234BC/history?from=due-for-review')
      .expect(200)
      .expect(res => {
        expect(trail(res.text)).toContain('High risk prisoners due for review')
        expect(trail(res.text)).toContain('aria-current="page">Daniel Havers')
      })
  })

  it('never renders an unrecognised origin', () => {
    return request(app)
      .get('/prisoner/A1234BC?from=https://evil.example/phish')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('evil.example')
      })
  })
})

describe('GET /prisoner/:prisonerNumber/csra/:assessmentId/view', () => {
  const assessmentId = 'de91dfa7-821f-4552-a427-bf2f32eafeb0'
  const changeSomeonesCellService = {
    getCellSharingHistory: jest.fn().mockResolvedValue({ cells: [] }),
  }

  beforeEach(() => {
    // The view route is available without an edit role.
    activeAgenciesService.isPrisonActive.mockResolvedValue(true)
    app = appWithAllRoutes({
      services: {
        changeSomeonesCellService: changeSomeonesCellService as never,
        csraService,
        prisonerSearchService,
        manageUsersService,
        prisonApiService,
        activeAgenciesService,
      },
      userSupplier: () => ({ ...user, userRoles: [Role.CSRA__ASSESSMENT_EDIT] }),
    })
    prisonerSearchService.getPrisoner.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      firstName: 'DANIEL',
      lastName: 'HAVERS',
      dateOfBirth: '1972-02-03',
      prisonId: 'LEI',
    })
    csraService.getDetailedRating.mockResolvedValue({
      prisonerNumber: 'A1234BC',
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    } as CsraDetailedRating)
  })

  it('backs out to the history page, keeping the origin, when reached from a history row', () => {
    return request(app)
      .get(`/prisoner/A1234BC/csra/${assessmentId}/view?referrer=due-for-review&referrer=history`)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('href="/prisoner/A1234BC/history?referrer=due-for-review"')
      })
  })

  it('backs out to the overview when there is no history referrer', () => {
    return request(app)
      .get(`/prisoner/A1234BC/csra/${assessmentId}/view`)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('href="/prisoner/A1234BC"')
        expect(res.text).toContain('Return to CSRA overview')
      })
  })

  it('is open to a read-only user with no CSRA assessment role', () => {
    app = appWithAllRoutes({
      services: {
        changeSomeonesCellService: changeSomeonesCellService as never,
        csraService,
        prisonerSearchService,
        manageUsersService,
        prisonApiService,
        activeAgenciesService,
      },
      userSupplier: () => ({ ...user, userRoles: [] }),
    })

    return request(app)
      .get(`/prisoner/A1234BC/csra/${assessmentId}/view`)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Return to CSRA overview')
      })
  })

  it('returns 404 when the rating belongs to a different prisoner', () => {
    csraService.getDetailedRating.mockResolvedValue({
      prisonerNumber: 'B9999ZZ',
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      provisional: false,
      riskTo: [],
      vulnerabilities: [],
      stages: [],
    } as CsraDetailedRating)

    return request(app)
      .get(`/prisoner/A1234BC/csra/${assessmentId}/view`)
      .expect(404)
      .expect(res => {
        expect(res.text).not.toContain('HIGH_SPECIFIC')
      })
  })

  describe('completed reviews', () => {
    const rating: CsraDetailedRating = {
      prisonerNumber: 'A1234BC',
      status: 'COMPLETE',
      assessmentType: 'REVIEW',
      finalRating: 'HIGH_SPECIFIC',
      provisionalRating: 'HIGH_GENERAL',
      provisional: false,
      prisonName: 'Leeds (HMP)',
      finalDate: '2026-07-01',
      finalTime: '11:20:00',
      finalCompletedBy: 'REVIEWER',
      assessmentComment: 'Final comment',
      provisionalAssessmentComment: 'Interim comment',
      nextReviewDate: '2027-07-07',
      riskTo: [{ category: 'NONE' }],
      vulnerabilities: [{ category: 'NONE' }],
      stages: [],
    }
    const review: CsraReview = {
      reviewId: assessmentId,
      prisonerNumber: 'A1234BC',
      prisonId: 'LEI',
      status: 'COMPLETE',
      interimResult: 'HIGH_GENERAL',
      finalResult: 'HIGH_SPECIFIC',
      stages: [
        {
          stage: 'FINAL',
          version: 1,
          mdtChairName: 'Sue Carter',
          answers: {
            reviewReason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
            evidenceSources: [{ source: 'PNC' }, { source: 'DPS' }, { source: 'OTHER', details: '<notes>' }],
            offenceMurderManslaughter: true,
            offenceMurderManslaughterDetail: '<evidence>',
            offenceAssistingSuicide: false,
          },
        },
      ],
    }

    beforeEach(() => {
      csraService.getDetailedRating.mockResolvedValue(rating)
      csraService.getReviewForEditing.mockResolvedValue(review)
      manageUsersService.getUserDetails.mockResolvedValue({
        username: 'REVIEWER',
        name: 'Jane Reviewer',
        active: true,
        authSource: 'nomis',
        userId: '12345',
      })
    })

    it('shows the final rating and answers with safe, ordered evidence and no interim details', async () => {
      const { text } = await request(app)
        .get(`/prisoner/A1234BC/csra/${assessmentId}/view?referrer=history`)
        .expect(200)
      expect(text).toContain('Cell sharing risk review - Daniel Havers')
      expect(text).toContain('Reviewed at Leeds (HMP) on 1 July 2026 at 11:20')
      expect(text).toContain('risk-badge--high')
      expect(text).toContain('No identified risk to any of these groups')
      expect(text).toContain('No identified vulnerabilities')
      expect(text).toContain('Wednesday 7 July 2027')
      expect(text).toContain('Sue Carter')
      expect(text).toContain('Jane Reviewer')
      expect(text).toContain('Scheduled long term high risk review')
      expect(text).toContain('DPS<br>PNC<br>Other – &lt;notes&gt;')
      expect(text).toContain('Yes – &lt;evidence&gt;')
      expect(text).not.toContain('Interim comment')
      expect(text).not.toContain('Change</a>')
      expect(text).toContain('href="/prisoner/A1234BC/history"')
    })

    it.each([
      ['SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW', 11, 'Is there evidence of arson or fire setting?'],
      ['SHORT_TERM_HIGH_RISK_REVIEW', 0, 'Short term high risk review'],
      [
        'NEW_OR_ADDITIONAL_INFORMATION',
        9,
        'Was the prisoner previously an in-patient at a special hospital or secure unit?',
      ],
      ['RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING', 8, 'Has any strange or unusual behaviour been observed?'],
    ] as const)('shows the questions for %s in journey order', async (reason, count, expected) => {
      csraService.getReviewForEditing.mockResolvedValue({
        ...review,
        interimResult: null,
        stages: [
          { ...review.stages[0], answers: { ...review.stages[0].answers, reviewReason: reason, mdtReviewed: true } },
        ],
      })
      const { text } = await request(app).get(`/prisoner/A1234BC/csra/${assessmentId}/view`).expect(200)
      expect(text).toContain(expected)
      expect((text.match(/govuk-summary-list__row/g) || []).length).toBe(9 + count)
      expect(text.includes('Review questions</h2>')).toBe(count > 0)
    })

    it.each(['STANDARD', 'HIGH_GENERAL'] as const)('hides specific risk rows for %s', async finalRating => {
      csraService.getDetailedRating.mockResolvedValue({ ...rating, finalRating })
      const { text } = await request(app).get(`/prisoner/A1234BC/csra/${assessmentId}/view`).expect(200)
      expect(text).not.toContain('No identified risk to any of these groups')
      expect(text).not.toContain('No identified vulnerabilities')
      expect(text.includes('Next review date')).toBe(finalRating === 'HIGH_GENERAL')
    })

    it('allows a user without a CSRA role to view a review', async () => {
      app = appWithAllRoutes({
        services: {
          changeSomeonesCellService: changeSomeonesCellService as never,
          csraService,
          prisonerSearchService,
          manageUsersService,
          prisonApiService,
          activeAgenciesService,
        },
        userSupplier: () => ({ ...user, userRoles: [] }),
      })
      await request(app).get(`/prisoner/A1234BC/csra/${assessmentId}/view`).expect(200)
    })

    it('rejects reviews without a final rating or with an incomplete or mismatched record', async () => {
      csraService.getDetailedRating.mockResolvedValue({ ...rating, finalRating: null })
      await request(app).get(`/prisoner/A1234BC/csra/${assessmentId}/view`).expect(404)
      expect(csraService.getReviewForEditing).not.toHaveBeenCalled()
      csraService.getDetailedRating.mockResolvedValue(rating)
      csraService.getReviewForEditing.mockResolvedValue({ ...review, status: 'IN_PROGRESS' })
      await request(app).get(`/prisoner/A1234BC/csra/${assessmentId}/view`).expect(404)
      csraService.getReviewForEditing.mockResolvedValue({ ...review, prisonerNumber: 'B9999ZZ' })
      await request(app).get(`/prisoner/A1234BC/csra/${assessmentId}/view`).expect(404)
    })
  })
})

describe('Admin - manage enabled prisons', () => {
  const agencies = [
    { agencyId: 'LEI', name: 'Leeds (HMP)', active: false },
    { agencyId: 'MDI', name: 'Moorland (HMP)', active: true },
  ]

  const caseload = (conditionValue: string, blockAccess: boolean): SplashScreenCondition => ({
    conditionType: CASELOAD_CONDITION,
    conditionValue,
    blockAccess,
  })

  /** What prison-api returns: the conditions on each screen, and who each switch is on for. */
  const readings = (
    questionnaire: SplashScreenCondition[],
    approval: SplashScreenCondition[],
    switches: { csra: string[]; autoApproval: string[] } | null = { csra: [], autoApproval: [] },
  ) => ({
    screens: [
      { moduleName: 'OCDNOQUE', conditions: questionnaire },
      { moduleName: 'OIDCAPPR', conditions: approval },
    ],
    switches,
  })

  // Moorland is on DPS and blocked in NOMIS; Leeds is on NOMIS with nothing set.
  const consistent = () =>
    readings([caseload('MDI', true)], [caseload('MDI', true)], { csra: ['MDI'], autoApproval: [] })

  const blockChange = {
    screens: { OCDNOQUE: 'BLOCKED' as const, OIDCAPPR: 'BLOCKED' as const },
    switches: { CSRA: true },
  }

  beforeEach(() => {
    flashProvider.mockReturnValue([])
    csraService.getAllAgencies.mockResolvedValue(agencies)
    prisonApiService.getNomisReadings.mockResolvedValue(consistent())
    auditService.logAuditEvent.mockResolvedValue(null)
  })

  describe('GET /admin/prisons', () => {
    it('lists every prison with its DPS state and audits the page view', () => {
      return request(adminApp())
        .get('/admin/prisons')
        .expect('Content-Type', /html/)
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Manage enabled prisons')
          expect(res.text).toContain('CSRA is switched on for 1 of 2 prisons.')
          expect(res.text).toContain('Leeds (HMP)')
          expect(res.text).toContain('Moorland (HMP)')
        })
    })

    it('filters the list by the search term', () => {
      return request(adminApp())
        .get('/admin/prisons?q=leeds')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Leeds (HMP)')
          expect(res.text).not.toContain('Moorland (HMP)')
        })
    })

    it('tells the admin when no prison matches the search', () => {
      return request(adminApp())
        .get('/admin/prisons?q=nowhere')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('No prisons match your search.')
        })
    })

    it('offers one button per prison, the opposite of its state, when NOMIS matches', () => {
      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('data-qa="turn-on-LEI"')
          expect(res.text).not.toContain('data-qa="turn-off-LEI"')
          expect(res.text).toContain('data-qa="turn-off-MDI"')
          expect(res.text).not.toContain('data-qa="turn-on-MDI"')
          expect(res.text).not.toContain('NOMIS needs attention')
        })
    })

    it('flags a prison whose NOMIS set-up does not match DPS, offering both buttons so it can be put right', () => {
      // Moorland is on DPS but its approval screen is open.
      prisonApiService.getNomisReadings.mockResolvedValue(
        readings([caseload('MDI', true)], [], { csra: ['MDI'], autoApproval: [] }),
      )

      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('data-qa="nomis-attention-MDI"')
          expect(res.text).toContain('data-qa="turn-on-MDI"')
          expect(res.text).toContain('data-qa="turn-off-MDI"')
          expect(res.text).not.toContain('data-qa="nomis-attention-LEI"')
        })
    })

    it('offers to remove the approval step only for a prison still on NOMIS', () => {
      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('NOMIS approval step')
          expect(res.text).toContain('data-qa="nomis-approval-remove-LEI"')
          expect(res.text).not.toContain('data-qa="nomis-approval-remove-MDI"')
          expect(res.text).toContain('Not used')
        })
    })

    it('shows a prison with no approval step as matching, though its approval screen is blocked', () => {
      prisonApiService.getNomisReadings.mockResolvedValue(
        readings([caseload('MDI', true)], [caseload('MDI', true), caseload('LEI', true)], {
          csra: ['MDI'],
          autoApproval: ['LEI'],
        }),
      )

      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Not required')
          expect(res.text).not.toContain('NOMIS needs attention')
          expect(res.text).toContain('data-qa="nomis-approval-restore-LEI"')
        })
    })

    it('hides the approval controls and says why when the NOMIS switches cannot be read', () => {
      prisonApiService.getNomisReadings.mockResolvedValue(
        readings([caseload('MDI', true)], [caseload('MDI', true)], null),
      )

      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('The NOMIS CSRA switches (CSRA, CSRA_AUTO_APPROVAL) are currently unavailable')
          expect(res.text).not.toContain('data-qa="nomis-approval-remove-LEI"')
          expect(res.text).toContain('data-qa="turn-on-LEI"')
        })
    })

    it('hides the per-prison approval controls when the step has been removed for every prison', () => {
      prisonApiService.getNomisReadings.mockResolvedValue(
        readings([caseload('MDI', true)], [caseload('MDI', true), caseload('LEI', true)], {
          csra: ['MDI'],
          autoApproval: ['*ALL*'],
        }),
      )

      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('removed for every prison in NOMIS')
          expect(res.text).not.toContain('data-qa="nomis-approval-restore-LEI"')
        })
    })

    it('says NOMIS is unavailable and flags nothing when the screens cannot be read', () => {
      prisonApiService.getNomisReadings.mockResolvedValue(null)

      return request(adminApp())
        .get('/admin/prisons')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('status is currently unavailable')
          expect(res.text).not.toContain('NOMIS needs attention')
          expect(res.text).not.toContain('data-qa="nomis-approval-remove-LEI"')
        })
    })

    it('is forbidden for a user without the admin role', () => {
      return request(app)
        .get('/admin/prisons')
        .expect(403)
        .expect(res => {
          expect(res.text).toContain('Authorisation Error')
          expect(csraService.getAllAgencies).not.toHaveBeenCalled()
        })
    })
  })

  describe('POST /admin/prisons/:agencyId', () => {
    /** Runs the DPS change the controller hands over, as the real service does. */
    const runDpsChange = (change: object) =>
      prisonApiService.setPrisonOnDps.mockImplementation(async (_username, _agencyId, _active, changeDps) => {
        await changeDps()
        return change as never
      })

    it('turns a prison on in DPS and NOMIS, audits what was set and redirects with a success flash', () => {
      runDpsChange(blockChange)
      csraService.setAgencyActive.mockResolvedValue({ agencyId: 'LEI', name: 'Leeds (HMP)', active: true })

      return request(adminApp())
        .post('/admin/prisons/LEI')
        .send({ active: 'true', name: 'Leeds (HMP)' })
        .expect(302)
        .expect('Location', '/admin/prisons')
        .expect(() => {
          expect(prisonApiService.setPrisonOnDps).toHaveBeenCalledWith(
            adminUser.username,
            'LEI',
            true,
            expect.any(Function),
          )
          expect(csraService.setAgencyActive).toHaveBeenCalledWith(adminUser.username, 'LEI', true)
          expect(activeAgenciesService.applyAgencyChange).toHaveBeenCalledWith('LEI', true)
          expect(flashProvider).toHaveBeenCalledWith(
            'success',
            'CSRA is now switched on for Leeds (HMP). The NOMIS CSRA screens are blocked.',
          )
          expect(auditService.logAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
              what: 'SET_PRISON_ACTIVE',
              subjectId: 'LEI',
              details: { active: true, ...blockChange },
            }),
            { throwOnError: false, logOnError: true },
          )
        })
    })

    it('turns a prison off and keeps the admin on the same filtered view', () => {
      runDpsChange({ screens: { OCDNOQUE: 'NORMAL', OIDCAPPR: 'NORMAL' }, switches: { CSRA: false } })
      csraService.setAgencyActive.mockResolvedValue({ agencyId: 'MDI', name: 'Moorland (HMP)', active: false })

      return request(adminApp())
        .post('/admin/prisons/MDI')
        .send({ active: 'false', name: 'Moorland (HMP)', q: 'moor' })
        .expect(302)
        .expect('Location', '/admin/prisons?q=moor')
        .expect(() => {
          expect(csraService.setAgencyActive).toHaveBeenCalledWith(adminUser.username, 'MDI', false)
          expect(flashProvider).toHaveBeenCalledWith(
            'success',
            'CSRA is now switched off for Moorland (HMP). The NOMIS CSRA screens are open again.',
          )
        })
    })

    it('changes nothing and explains when the splash screen has not been set up in NOMIS', () => {
      prisonApiService.setPrisonOnDps.mockRejectedValue(new NomisScreenNotSetUpError(['OIDCAPPR']))

      return request(adminApp())
        .post('/admin/prisons/LEI')
        .send({ active: 'true', name: 'Leeds (HMP)' })
        .expect(302)
        .expect(() => {
          expect(csraService.setAgencyActive).not.toHaveBeenCalled()
          expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('OIDCAPPR'))
          expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('Nothing has been changed.'))
          expect(auditService.logAuditEvent).not.toHaveBeenCalled()
        })
    })

    it('changes nothing and explains when the CSRA switch is on for every prison', () => {
      prisonApiService.setPrisonOnDps.mockRejectedValue(new NomisSwitchSetNationallyError('CSRA'))

      return request(adminApp())
        .post('/admin/prisons/MDI')
        .send({ active: 'false', name: 'Moorland (HMP)' })
        .expect(302)
        .expect(() => {
          expect(flashProvider).toHaveBeenCalledWith(
            'error',
            'The NOMIS CSRA switch is on for every prison, so it cannot be turned off for Moorland (HMP) alone. ' +
              'Nothing has been changed.',
          )
          expect(auditService.logAuditEvent).not.toHaveBeenCalled()
        })
    })

    it('is forbidden for a user without the admin role', () => {
      return request(app)
        .post('/admin/prisons/LEI')
        .send({ active: 'true' })
        .expect(403)
        .expect(() => {
          expect(csraService.setAgencyActive).not.toHaveBeenCalled()
          expect(prisonApiService.setPrisonOnDps).not.toHaveBeenCalled()
        })
    })
  })

  describe('POST /admin/prisons/:agencyId/nomis-approval', () => {
    const change = { screens: { OIDCAPPR: 'BLOCKED' as const }, switches: { CSRA_AUTO_APPROVAL: true } }

    it('removes the approval step, audits what was set and redirects with a success flash', () => {
      prisonApiService.setApprovalStep.mockResolvedValue(change)

      return request(adminApp())
        .post('/admin/prisons/LEI/nomis-approval')
        .send({ approval: 'NOT_REQUIRED', name: 'Leeds (HMP)', q: 'lee' })
        .expect(302)
        .expect('Location', '/admin/prisons?q=lee')
        .expect(() => {
          expect(prisonApiService.setApprovalStep).toHaveBeenCalledWith(adminUser.username, 'LEI', 'NOT_REQUIRED')
          expect(flashProvider).toHaveBeenCalledWith(
            'success',
            'NOMIS CSRAs at Leeds (HMP) are now approved when they are saved, with no approval step.',
          )
          expect(auditService.logAuditEvent).toHaveBeenCalledWith(
            expect.objectContaining({
              what: 'SET_NOMIS_APPROVAL_STEP',
              subjectId: 'LEI',
              subjectType: 'PRISON_ID',
              details: { approval: 'NOT_REQUIRED', ...change },
            }),
            { throwOnError: false, logOnError: true },
          )
        })
    })

    it('restores the approval step', () => {
      prisonApiService.setApprovalStep.mockResolvedValue(change)

      return request(adminApp())
        .post('/admin/prisons/LEI/nomis-approval')
        .send({ approval: 'REQUIRED', name: 'Leeds (HMP)' })
        .expect(302)
        .expect(() => {
          expect(prisonApiService.setApprovalStep).toHaveBeenCalledWith(adminUser.username, 'LEI', 'REQUIRED')
          expect(flashProvider).toHaveBeenCalledWith('success', 'NOMIS CSRAs at Leeds (HMP) need approving again.')
        })
    })

    it('rejects an unrecognised value without calling prison-api', () => {
      return request(adminApp())
        .post('/admin/prisons/LEI/nomis-approval')
        .send({ approval: 'MAYBE', name: 'Leeds (HMP)' })
        .expect(302)
        .expect(() => {
          expect(prisonApiService.setApprovalStep).not.toHaveBeenCalled()
          expect(flashProvider).toHaveBeenCalledWith('error', 'Select whether the NOMIS approval step is required.')
        })
    })

    it.each([
      [new NomisSwitchNotSetUpError(['CSRA_AUTO_APPROVAL']), 'CSRA_AUTO_APPROVAL are not available'],
      [new NomisScreenNotSetUpError(['OIDCAPPR']), 'has not been set up yet for OIDCAPPR'],
      [new NomisPrisonOnDpsError('LEI'), 'Leeds (HMP) is blocked in NOMIS because it uses CSRA in DPS'],
      [new NomisSwitchSetNationallyError('CSRA_AUTO_APPROVAL'), 'cannot be turned off for Leeds (HMP) alone'],
    ])('explains %p without auditing', (error, message) => {
      prisonApiService.setApprovalStep.mockRejectedValue(error)

      return request(adminApp())
        .post('/admin/prisons/LEI/nomis-approval')
        .send({ approval: 'NOT_REQUIRED', name: 'Leeds (HMP)' })
        .expect(302)
        .expect(() => {
          expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining(message))
          expect(auditService.logAuditEvent).not.toHaveBeenCalled()
        })
    })

    it('is forbidden for a user without the admin role', () => {
      return request(app)
        .post('/admin/prisons/LEI/nomis-approval')
        .send({ approval: 'NOT_REQUIRED' })
        .expect(403)
        .expect(() => {
          expect(prisonApiService.setApprovalStep).not.toHaveBeenCalled()
        })
    })
  })

  describe('the admin tile on the landing page', () => {
    beforeEach(() => {
      csraService.getRatingSummary.mockResolvedValue({
        prisonId: 'LEI',
        total: 10,
        noRating: 1,
        highRisk: 2,
        standardRisk: 7,
      })
    })

    it('is shown to an admin', () => {
      return request(adminApp())
        .get('/')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Manage enabled prisons')
          expect(res.text).toContain('/admin/prisons')
        })
    })

    it('is hidden from a user without the admin role', () => {
      return request(app)
        .get('/')
        .expect(200)
        .expect(res => {
          expect(res.text).not.toContain('/admin/prisons')
        })
    })
  })
})
