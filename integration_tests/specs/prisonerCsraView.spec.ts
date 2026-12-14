import { expect, type Page, test } from '@playwright/test'
import csraApi from '../mockApis/csraApi'
import prisonerSearchApi from '../mockApis/prisonerSearchApi'
import prisonApi from '../mockApis/prisonApi'
import manageUsersApi from '../mockApis/manageUsersApi'
import { login, resetStubs } from '../testUtils'
import PrisonerCsraViewPage from '../pages/prisonerCsraViewPage'
import PrisonerCsraHistoryPage from '../pages/prisonerCsraHistoryPage'
import type { CsraDetailedRating } from '../../server/data/csraApiTypes'

const prisoner = {
  prisonerNumber: 'A5197BD',
  firstName: 'DANIEL',
  lastName: 'HAVERS',
  dateOfBirth: '1972-02-03',
  pncNumber: '15/17564AG',
  prisonId: 'LEI',
  prisonName: 'Leeds (HMP)',
  cellLocation: 'A-1-001',
}

const assessmentId = 'de91dfa7-821f-4552-a427-bf2f32eafeb0'

const stubViewPage = async (page: Page, detailedRating: Partial<CsraDetailedRating> = {}) => {
  await login(page, {
    roles: ['ROLE_CSRA__ASSESSMENT_EDIT'],
    activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
  })
  await csraApi.stubGetInfo(['LEI'])
  await prisonerSearchApi.stubGetPrisoner(prisoner)
  await prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber)
  await manageUsersApi.stubGetUserCaseloads(['LEI'])
  await csraApi.stubGetDetailedRating(assessmentId, {
    prisonerNumber: prisoner.prisonerNumber,
    status: 'COMPLETE',
    finalRating: 'HIGH_SPECIFIC',
    provisional: false,
    stages: [
      {
        stage: 'FINAL',
        prisonId: 'LEI',
        version: 1,
        offenceEvidence: [],
        riskTo: [],
        vulnerabilities: [],
      },
    ],
    ...detailedRating,
  })
}

test.describe('Prisoner CSRA view', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  test('shows the rating and links back to the CSRA overview', async ({ page }) => {
    await stubViewPage(page)

    await page.goto(`/prisoner/${prisoner.prisonerNumber}/csra/${assessmentId}/view`)

    const viewPage = await PrisonerCsraViewPage.verifyOnPage(page)
    await expect(page.locator('.risk-badge')).toContainText('HIGH RISK SPECIFIC')
    await expect(page.locator('.risk-badge')).toHaveClass(/risk-badge--high/)
    await expect(viewPage.returnButton).toHaveText('Return to CSRA overview')
    await viewPage.returnButton.click()
    await expect(page).toHaveURL(`/prisoner/${prisoner.prisonerNumber}`)
  })

  test('shows a provisional rating badge on one line', async ({ page }) => {
    await stubViewPage(page, {
      provisional: true,
      provisionalRating: 'HIGH_GENERAL',
      stages: [
        {
          stage: 'PROVISIONAL',
          prisonId: 'LEI',
          version: 1,
          offenceEvidence: [],
          riskTo: [],
          vulnerabilities: [],
        },
      ],
    })

    await page.goto(`/prisoner/${prisoner.prisonerNumber}/csra/${assessmentId}/view`)

    const ratingBadge = page.locator('.risk-badge')
    await expect(ratingBadge).toContainText('HIGH RISK GENERAL (PROVISIONAL)')
    await expect(ratingBadge.locator('br')).toHaveCount(0)
  })

  test('badges the legacy approved result but leaves the calculated result as text', async ({ page }) => {
    await stubViewPage(page, {
      stages: [],
      legacy: {
        level: 'HI',
        approvalStatus: 'APPROVED',
        calculatedResult: 'STANDARD',
        overrideResult: null,
        approvedResult: 'HI',
        assessmentComment: null,
        approvalCommitteeComment: null,
        approvalComment: null,
        approvalDate: null,
        assessmentCommittee: null,
        approvalCommittee: null,
        nextReviewDate: null,
        questions: [],
      },
    })

    await page.goto(`/prisoner/${prisoner.prisonerNumber}/csra/${assessmentId}/view`)

    const approvedResult = page.locator('.govuk-summary-list__row').filter({ hasText: 'Approved result' })
    const calculatedResult = page.locator('.govuk-summary-list__row').filter({ hasText: 'Calculated result' })
    await expect(approvedResult.locator('.risk-badge')).toContainText('HIGH RISK')
    await expect(approvedResult.locator('.risk-badge')).toHaveClass(/risk-badge--very-high/)
    await expect(calculatedResult).toContainText('Standard')
    await expect(calculatedResult.locator('.risk-badge')).toHaveCount(0)
  })

  test('returns to CSRA history when reached from the history page', async ({ page }) => {
    await stubViewPage(page)
    await csraApi.stubGetCsraHistory(prisoner.prisonerNumber, {
      summary: {
        totalCsras: 1,
        highCount: 1,
        standardCount: 0,
        firstAssessmentDate: '2024-07-23',
        lastAssessmentDate: '2024-07-23',
        lastHighDate: '2024-07-23',
        ratings: ['HIGH_SPECIFIC'],
        establishments: [{ prisonId: 'LEI', prisonName: 'Leeds (HMP)' }],
      },
      content: [
        {
          id: assessmentId,
          type: 'CSRA_REVIEW',
          assessmentType: 'REVIEW',
          rating: 'HIGH_SPECIFIC',
          reviewComment: 'Cannot share with specific groups.',
          recordedDate: '2024-07-23',
          finalRating: 'HIGH_SPECIFIC',
          finalReviewComment: 'Cannot share with specific groups.',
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
      totalElements: 1,
      totalPages: 1,
    })

    await page.goto(`/prisoner/${prisoner.prisonerNumber}/history`)
    await PrisonerCsraHistoryPage.verifyOnPage(page)
    await page.getByTestId('view-full-link').first().click()

    await expect(page).toHaveURL(`/prisoner/${prisoner.prisonerNumber}/csra/${assessmentId}/view?referrer=history`)
    const viewPage = await PrisonerCsraViewPage.verifyOnPage(page)
    await expect(viewPage.returnButton).toHaveText('Return to CSRA history')
    await viewPage.returnButton.click()
    await expect(page).toHaveURL(`/prisoner/${prisoner.prisonerNumber}/history`)
  })

  test('does not show a rating that belongs to another prisoner', async ({ page }) => {
    await stubViewPage(page, { prisonerNumber: 'A9354JF' })

    const response = await page.goto(`/prisoner/${prisoner.prisonerNumber}/csra/${assessmentId}/view`)

    expect(response?.status()).toBe(404)
  })
})
