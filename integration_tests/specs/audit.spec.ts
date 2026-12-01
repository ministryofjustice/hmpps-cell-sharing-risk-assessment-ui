import { expect, test } from '@playwright/test'
import csraApi from '../mockApis/csraApi'
import manageUsersApi from '../mockApis/manageUsersApi'
import prisonApi from '../mockApis/prisonApi'
import prisonerSearchApi from '../mockApis/prisonerSearchApi'
import AdminPrisonsPage from '../pages/adminPrisonsPage'
import PrisonerCsraPage from '../pages/prisonerCsraPage'
import { getSentAuditEvents, login, resetStubs } from '../testUtils'

/** Every page view goes to HMPPS Audit, from the auditPageView middleware */
test.describe('Page views sent to HMPPS Audit', () => {
  const service = 'hmpps-cell-sharing-risk-assessment-ui'

  test.afterEach(async () => {
    await resetStubs()
  })

  test('records an attempt and a successful view of a prisoner page, but not the prisoner photo', async ({ page }) => {
    await login(page, {
      roles: ['ROLE_CSRA__ASSESSMENT_EDIT'],
      activeCaseLoad: { caseLoadId: 'MDI', description: 'Moorland (HMP)' },
    })
    await csraApi.stubGetInfo(['MDI'])
    await prisonerSearchApi.stubGetPrisoner({
      prisonerNumber: 'A1234BC',
      firstName: 'JOHN',
      lastName: 'SMITH',
      dateOfBirth: '1972-02-03',
      prisonId: 'MDI',
      prisonName: 'Moorland (HMP)',
      cellLocation: 'A-1-001',
    })
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC')

    await page.goto('/prisoner/A1234BC')
    await PrisonerCsraPage.verifyOnPage(page, 'John Smith')
    await page.waitForLoadState('networkidle')

    const pageView = {
      who: 'USER1',
      service,
      subjectType: 'PRISONER_ID',
      subjectId: 'A1234BC',
      details: { pageUrl: '/prisoner/A1234BC' },
    }
    expect(await getSentAuditEvents('/prisoner/A1234BC', 2)).toEqual([
      { ...pageView, what: 'VIEW_CSRA_PAGE_ATTEMPT' },
      { ...pageView, what: 'VIEW_CSRA_PAGE_SUCCESS' },
    ])
    // the banner loads the photo on every prisoner page, so auditing it would count each page twice
    expect(await getSentAuditEvents('/prisoner/A1234BC/image')).toEqual([])
  })

  test('records a search term as the subject', async ({ page }) => {
    await login(page, { roles: ['ROLE_CSRA__ADMIN'] })
    await csraApi.stubGetAllAgencies([{ agencyId: 'LEI', name: 'Leeds (HMP)', active: false }])
    await prisonApi.stubGetSplashScreen([])
    await prisonApi.stubGetAgencySwitches({ csra: [] })

    await page.goto('/admin/prisons?q=leeds')
    await AdminPrisonsPage.verifyOnPage(page)

    const pageView = {
      who: 'USER1',
      service,
      subjectType: 'SEARCH_TERM',
      subjectId: 'leeds',
      details: { pageUrl: '/admin/prisons?q=leeds' },
    }
    expect(await getSentAuditEvents('/admin/prisons?q=leeds', 2)).toEqual([
      { ...pageView, what: 'VIEW_CSRA_PAGE_ATTEMPT' },
      { ...pageView, what: 'VIEW_CSRA_PAGE_SUCCESS' },
    ])
  })

  test('records only an attempt when the user is refused the page', async ({ page }) => {
    await login(page)

    await page.goto('/admin/prisons')
    await expect(page.getByRole('heading', { name: 'Authorisation Error' })).toBeVisible()

    expect(await getSentAuditEvents('/admin/prisons', 1)).toEqual([
      {
        what: 'VIEW_CSRA_PAGE_ATTEMPT',
        who: 'USER1',
        service,
        subjectType: 'NOT_APPLICABLE',
        details: { pageUrl: '/admin/prisons' },
      },
    ])
  })
})
