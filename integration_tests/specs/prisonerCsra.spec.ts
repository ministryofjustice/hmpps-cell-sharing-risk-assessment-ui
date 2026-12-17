import { expect, test, type Page } from '@playwright/test'
import csraApi from '../mockApis/csraApi'
import prisonerSearchApi from '../mockApis/prisonerSearchApi'
import prisonApi from '../mockApis/prisonApi'
import manageUsersApi from '../mockApis/manageUsersApi'
import { login, resetStubs } from '../testUtils'
import PrisonerCsraPage from '../pages/prisonerCsraPage'
import type { CsraAssessmentStageAnswers, CsraReview } from '../../server/data/csraApiTypes'
import { getMatchingRequests } from '../mockApis/wiremock'

const prisoner = {
  prisonerNumber: 'A1234BC',
  firstName: 'JOHN',
  lastName: 'SMITH',
  dateOfBirth: '1972-02-03',
  pncNumber: '15/17564AG',
  prisonId: 'MDI',
  prisonName: 'Moorland (HMP)',
  cellLocation: 'A-1-001',
}

const stubPrisonerPage = async (
  page: Page,
  currentRating: Parameters<typeof csraApi.stubGetCurrentRating>[1],
  interimResult: CsraReview['interimResult'] = null,
) => {
  await login(page, {
    roles: ['ROLE_CSRA__ASSESSMENT_EDIT', 'ROLE_CSRA__REVIEW_EDIT'],
    activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
  })
  await csraApi.stubGetInfo(['MDI'])
  await prisonerSearchApi.stubGetPrisoner(prisoner)
  await prisonApi.stubGetPrisonerImage('A1234BC')
  await manageUsersApi.stubGetUserCaseloads(['MDI'])
  await csraApi.stubGetCurrentRating('A1234BC', currentRating)
  if (currentRating?.inProgress?.type === 'CSRA_REVIEW') {
    await csraApi.stubGetReviewForEditing('A1234BC', currentRating.inProgress.reviewId, { interimResult })
  }
  await page.goto('/prisoner/A1234BC')
  return PrisonerCsraPage.verifyOnPage(page, 'John Smith')
}

const completeAssessmentAnswers = (
  overrides: Partial<CsraAssessmentStageAnswers> = {},
): CsraAssessmentStageAnswers => ({
  stage: 'PROVISIONAL',
  prisonId: prisoner.prisonId,
  dpsChecked: true,
  perChecked: true,
  warrantChecked: true,
  pncChecked: true,
  offenceMurderManslaughter: false,
  offenceAssistingSuicide: false,
  offenceSexualAssault: false,
  offenceRepeatedViolence: false,
  offencePrejudiceMotivated: false,
  offenceArson: false,
  offenceKidnapHostage: false,
  offenceEvidence: [],
  officerSpokeToPrisoner: true,
  likelyToHarmCellmate: false,
  significantlyVulnerable: false,
  causeForConcernSharing: false,
  otherHighRiskIndicators: false,
  seenByHealthcare: true,
  healthcareIncreasedRisk: false,
  riskTo: [],
  vulnerabilities: [],
  version: 0,
  ...overrides,
})

const stubRatingSelectionAssessment = async (page: Page, answers: CsraAssessmentStageAnswers) => {
  await login(page, {
    roles: ['ROLE_CSRA__ASSESSMENT_EDIT'],
    activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
  })
  await csraApi.stubGetInfo(['MDI'])
  await prisonerSearchApi.stubGetPrisoner(prisoner)
  await prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber)
  await manageUsersApi.stubGetUserCaseloads(['MDI'])
  await csraApi.stubGetCurrentRating(prisoner.prisonerNumber, {
    status: 'NO_RATING',
    finalRating: null,
    provisionalRating: null,
  })
  await csraApi.stubGetAssessment(prisoner.prisonerNumber, 'assessment-123', {
    status: 'IN_PROGRESS',
    stages: [answers],
  })
}

test.describe('Prisoner CSRA', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  test('shows the current CSRA rating and supporting detail for a prisoner', async ({ page }) => {
    await login(page, { activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName } })
    await prisonerSearchApi.stubGetPrisoner(prisoner)
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      provisional: false,
      assessmentComment: 'PNC checked. No issues found.',
      riskTo: [{ category: 'DIFFERENT_ETHNICITY', details: 'Racist towards other ethnicities.' }],
      vulnerabilities: [{ category: 'NEURODIVERSITY', details: null }],
      finalDate: '2026-07-01',
      nextReviewDate: '2027-05-06',
    })

    await page.goto('/prisoner/A1234BC')

    const prisonerCsraPage = await PrisonerCsraPage.verifyOnPage(page, 'John Smith')
    await expect(prisonerCsraPage.prisonerBanner).toContainText('A1234BC')
    await expect(prisonerCsraPage.prisonerBanner).toContainText('3 February 1972')
    await expect(prisonerCsraPage.prisonerBanner).toContainText('15/17564AG')
    await expect(prisonerCsraPage.rating).toHaveText('High risk – specific')
    await expect(prisonerCsraPage.summary).toContainText('PNC checked. No issues found.')
    await expect(prisonerCsraPage.summary).toContainText('1 July 2026')
    await expect(prisonerCsraPage.reviewDueDateSection).toContainText('6 May 2027')
    await expect(prisonerCsraPage.riskTo).toContainText('Different ethnicity')
    await expect(prisonerCsraPage.vulnerabilities).toContainText('Neurodiversity')
  })

  test('shows a no-CSRA message when the prisoner has no current rating', async ({ page }) => {
    await login(page, { activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName } })
    await prisonerSearchApi.stubGetPrisoner(prisoner)
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
    })

    await page.goto('/prisoner/A1234BC')

    const prisonerCsraPage = await PrisonerCsraPage.verifyOnPage(page, 'John Smith')
    await expect(prisonerCsraPage.noCsra).toContainText('No rating')
    await expect(prisonerCsraPage.noCsra).toContainText('This person requires an assessment.')
  })

  test('shows the assessment section when there is no rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
    })

    await expect(prisonerCsraPage.assessmentSection).toBeVisible()
    await expect(prisonerCsraPage.reviewSection).toBeHidden()
    await expect(prisonerCsraPage.noCsra).toBeVisible()
    await expect(page.getByTestId('cancel-review')).toHaveCount(0)
  })

  test('shows an assessment in progress when an unrated assessment has started', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
      inProgress: {
        reviewId: 'assessment-123',
        type: 'CSRA_INITIAL_ASSESSMENT',
        startedBy: 'AUSER_GEN',
        startedAt: '2026-08-06T09:15:00',
      },
    })

    await expect(prisonerCsraPage.assessmentSection).toContainText('Assessment in progress')
    await expect(prisonerCsraPage.assessmentSection.getByRole('link', { name: 'Continue assessment' })).toBeVisible()
    await expect(prisonerCsraPage.reviewSection).toBeHidden()
  })

  test('shows an assessment in progress for a provisional high general rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'PROVISIONAL',
      finalRating: null,
      provisionalRating: 'HIGH_GENERAL',
      provisional: true,
      ratingStage: 'PROVISIONAL',
      inProgress: { reviewId: 'assessment-123', type: 'CSRA_INITIAL_ASSESSMENT' },
    })

    await expect(prisonerCsraPage.assessmentSection).toContainText('A provisional rating has been entered')
    await expect(prisonerCsraPage.assessmentSection.getByRole('link', { name: 'Continue assessment' })).toBeVisible()
    await expect(prisonerCsraPage.reviewSection).toBeHidden()
    await expect(prisonerCsraPage.reviewDueDateSection).toBeHidden()
  })

  test('shows an assessment in progress for a provisional high specific rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'PROVISIONAL',
      finalRating: null,
      provisionalRating: 'HIGH_SPECIFIC',
      provisional: true,
      ratingStage: 'PROVISIONAL',
      inProgress: { reviewId: 'assessment-123', type: 'CSRA_INITIAL_ASSESSMENT' },
    })

    await expect(prisonerCsraPage.assessmentSection.getByRole('link', { name: 'Continue assessment' })).toBeVisible()
    await expect(prisonerCsraPage.reviewSection).toBeHidden()
  })

  test('does not show a review due date for a standard rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, { status: 'COMPLETE', finalRating: 'STANDARD' })

    await expect(prisonerCsraPage.assessmentSection).toBeVisible()
    await expect(prisonerCsraPage.reviewSection).toBeVisible()
    await expect(prisonerCsraPage.reviewDueDateSection).toBeHidden()
    await expect(page.getByTestId('cancel-review')).toHaveCount(0)
  })

  test('shows the review due date for a high specific rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      nextReviewDate: '2027-05-06',
    })

    await expect(prisonerCsraPage.reviewDueDateSection).toContainText('6 May 2027')
    await expect(prisonerCsraPage.overdueMessage).toBeHidden()
  })

  test('shows an overdue message for a high general rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'COMPLETE',
      finalRating: 'HIGH_GENERAL',
      nextReviewDate: '2026-09-01',
    })

    await expect(prisonerCsraPage.reviewDueDateSection).toBeVisible()
    await expect(prisonerCsraPage.overdueMessage).toBeVisible()
  })

  test('shows the transfer message and hides the review due date for an inherited provisional rating', async ({
    page,
  }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'PROVISIONAL',
      finalRating: null,
      provisionalRating: 'HIGH_GENERAL',
      provisional: true,
      ratingStage: 'PROVISIONAL',
      inheritedAfterTransfer: true,
      assessmentType: 'REVIEW',
      nextReviewDate: '2027-05-06',
    })

    await expect(prisonerCsraPage.transferMessage).toContainText('Review not completed due to prisoner transfer')
    await expect(prisonerCsraPage.reviewDueDateSection).toBeHidden()
  })

  test('hides assessment and review sections when the user does not have the required roles', async ({ page }) => {
    await login(page, {
      roles: [],
      activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
    })
    await prisonerSearchApi.stubGetPrisoner(prisoner)
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      nextReviewDate: '2027-05-06',
      inProgress: {
        reviewId: 'review-123',
        type: 'CSRA_REVIEW',
        startedBy: 'AUSER_GEN',
        startedAt: '2026-08-06T09:15:00',
      },
    })

    await page.goto('/prisoner/A1234BC')

    const prisonerCsraPage = await PrisonerCsraPage.verifyOnPage(page, 'John Smith')
    await expect(prisonerCsraPage.assessmentSection).toBeHidden()
    await expect(prisonerCsraPage.reviewSection).toBeHidden()
    await expect(prisonerCsraPage.reviewDueDateSection).toBeVisible()
    await expect(page.getByTestId('cancel-review')).toHaveCount(0)
  })

  test('hides assessment and review sections when the prison is disabled', async ({ page }) => {
    await login(page, {
      roles: ['ROLE_CSRA__ASSESSMENT_EDIT', 'ROLE_CSRA__REVIEW_EDIT'],
      activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
    })
    await csraApi.stubGetInfo([])
    await prisonerSearchApi.stubGetPrisoner(prisoner)
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      nextReviewDate: '2027-05-06',
      inProgress: {
        reviewId: 'review-123',
        type: 'CSRA_REVIEW',
        startedBy: 'AUSER_GEN',
        startedAt: '2026-08-06T09:15:00',
      },
    })

    await page.goto('/prisoner/A1234BC')

    const prisonerCsraPage = await PrisonerCsraPage.verifyOnPage(page, 'John Smith')
    await expect(prisonerCsraPage.assessmentSection).toBeHidden()
    await expect(prisonerCsraPage.reviewSection).toBeHidden()
    await expect(prisonerCsraPage.reviewDueDateSection).toBeVisible()
    await expect(page.getByTestId('cancel-review')).toHaveCount(0)
  })

  test('shows a review in progress for a standard rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'COMPLETE',
      finalRating: 'STANDARD',
      inProgress: {
        reviewId: 'review-123',
        type: 'CSRA_REVIEW',
        startedBy: 'AUSER_GEN',
        startedAt: '2026-08-06T09:15:00',
      },
    })

    await expect(prisonerCsraPage.reviewSection).toContainText('Review in progress')
    await expect(prisonerCsraPage.reviewSection.getByRole('link', { name: 'Continue review' })).toHaveAttribute(
      'href',
      '/prisoner/A1234BC/review/review-123/evidence',
    )
    await expect(prisonerCsraPage.assessmentSection).toBeHidden()
    await expect(page.getByTestId('cancel-review')).toHaveAttribute(
      'href',
      '/prisoner/A1234BC/review/review-123/confirm-cancellation',
    )
  })

  test('shows a review in progress for an interim high general rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(
      page,
      {
        status: 'PROVISIONAL',
        finalRating: null,
        provisionalRating: 'HIGH_GENERAL',
        provisional: true,
        ratingStage: 'INTERIM',
        inProgress: { reviewId: 'review-123', type: 'CSRA_REVIEW' },
        nextReviewDate: '2027-05-06',
      },
      'HIGH_GENERAL',
    )

    await expect(prisonerCsraPage.reviewSection).toContainText('An interim rating has been entered')
    await expect(prisonerCsraPage.reviewSection.getByRole('link', { name: 'Continue review' })).toHaveAttribute(
      'href',
      '/prisoner/A1234BC/review/review-123/evidence',
    )
    await expect(prisonerCsraPage.reviewDueDateSection).toBeVisible()
    await expect(page.getByTestId('cancel-review')).toHaveCount(0)
  })

  test('shows an existing review comment for a standard rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'COMPLETE',
      finalRating: 'STANDARD',
      assessmentComment: 'Review comment recorded.',
    })

    await expect(prisonerCsraPage.assessmentComment).toContainText('Review comment recorded.')
  })

  test('shows an existing review comment for a high specific rating', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'COMPLETE',
      finalRating: 'HIGH_SPECIFIC',
      assessmentComment: 'Review comment recorded.',
    })

    await expect(prisonerCsraPage.assessmentComment).toBeVisible()
  })

  test('shows an overdue message and existing review comment together', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'COMPLETE',
      finalRating: 'HIGH_GENERAL',
      nextReviewDate: '2026-09-01',
      assessmentComment: 'Review comment recorded.',
    })

    await expect(prisonerCsraPage.overdueMessage).toBeVisible()
    await expect(prisonerCsraPage.assessmentComment).toBeVisible()
  })

  test('shows an inherited interim rating and existing review comment', async ({ page }) => {
    const prisonerCsraPage = await stubPrisonerPage(page, {
      status: 'PROVISIONAL',
      finalRating: null,
      provisionalRating: 'HIGH_GENERAL',
      provisional: true,
      ratingStage: 'INTERIM',
      inheritedAfterTransfer: true,
      assessmentComment: 'Review comment recorded.',
    })

    await expect(prisonerCsraPage.transferMessage).toBeVisible()
    await expect(prisonerCsraPage.assessmentComment).toBeVisible()
  })

  test('starts a new assessment and lands on the task list', async ({ page }) => {
    await login(page, {
      roles: ['ROLE_CSRA__ASSESSMENT_EDIT'],
      activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
    })
    await csraApi.stubGetInfo(['MDI'])
    await prisonerSearchApi.stubGetPrisoner(prisoner)
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
    })
    await csraApi.stubStartAssessment('A1234BC', 'assessment-123')
    await csraApi.stubGetAssessment('A1234BC', 'assessment-123', {
      status: 'IN_PROGRESS',
      stages: [
        {
          stage: 'PROVISIONAL',
          prisonId: 'MDI',
          dpsChecked: true,
          perChecked: false,
          warrantChecked: false,
          pncChecked: true,
          offenceEvidence: [],
          riskTo: [],
          vulnerabilities: [],
          version: 0,
        },
      ],
    })

    await page.goto('/prisoner/A1234BC')
    await page.getByRole('link', { name: 'Start assessment' }).click()

    await expect(page).toHaveURL(/\/prisoner\/A1234BC\/csra\/assessment-123$/)
    await expect(page.getByRole('heading', { name: 'CSRA for John Smith' })).toBeVisible()
    await expect(page.getByText('Evidence sources and offences')).toBeVisible()
    await expect(page.getByText('Check answers and confirm rating')).toBeVisible()
  })

  for (const { caseloads, activeCaseload } of [
    { caseloads: ['MDI'], activeCaseload: 'MDI' },
    { caseloads: ['MDI', 'LEI'], activeCaseload: 'LEI' },
  ]) {
    test(`opens BaSM for active caseload ${activeCaseload} with ${caseloads.length} caseloads without leaving the assessment`, async ({
      page,
      context,
    }) => {
      await csraApi.stubGetInfo(caseloads)
      await login(page, {
        roles: ['ROLE_CSRA__ASSESSMENT_EDIT'],
        activeCaseLoad: { caseLoadId: activeCaseload, description: activeCaseload },
      })
      await prisonerSearchApi.stubGetPrisoner({
        ...prisoner,
        prisonId: activeCaseload,
        ...(activeCaseload === 'LEI' ? { prisonName: 'Leeds (HMP)' } : {}),
      })
      await prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber)
      await manageUsersApi.stubGetUserCaseloads(caseloads)
      await csraApi.stubGetAssessment(prisoner.prisonerNumber, 'assessment-123')
      await page.goto('/prisoner/A1234BC/csra/assessment-123')

      const basmLink = page.getByRole('link', { name: 'View Book a secure move (opens in a new tab)' })
      await expect(basmLink).toHaveAttribute('href', new RegExp(`/csra\\?agency=${activeCaseload}$`))
      const basmUrl = await basmLink.evaluate((link: HTMLAnchorElement) => link.href)
      const assessmentUrl = page.url()
      // Intercept the new tab at the service boundary; BaSM owns authentication and the redirect.
      await context.route('**/csra?agency=*', route =>
        route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Book a secure move</h1>' }),
      )

      const popupPromise = page.waitForEvent('popup')
      await basmLink.click()
      const popup = await popupPromise

      await expect(popup).toHaveURL(basmUrl)
      await expect(page).toHaveURL(assessmentUrl)
      await expect(page.getByRole('heading', { name: 'CSRA for John Smith' })).toBeVisible()
    })
  }

  test('can reach the check answers page for a provisional rating', async ({ page }) => {
    await csraApi.stubGetInfo(['MDI'])
    await login(page, {
      roles: ['ROLE_CSRA__ASSESSMENT_EDIT'],
      activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
    })
    await prisonerSearchApi.stubGetPrisoner(prisoner)
    await prisonApi.stubGetPrisonerImage('A1234BC')
    await manageUsersApi.stubGetUserCaseloads(['MDI'])
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'NO_RATING',
      finalRating: null,
      provisionalRating: null,
    })
    await csraApi.stubGetAssessment('A1234BC', 'assessment-123', {
      status: 'IN_PROGRESS',
      stages: [
        {
          stage: 'PROVISIONAL',
          prisonId: 'MDI',
          dpsChecked: true,
          perChecked: true,
          warrantChecked: false,
          pncChecked: true,
          officerSpokeToPrisoner: true,
          likelyToHarmCellmate: true,
          likelyToHarmCellmateDetail: 'Threatened to assault a cellmate.',
          significantlyVulnerable: false,
          causeForConcernSharing: false,
          otherHighRiskIndicators: false,
          seenByHealthcare: true,
          healthcareIncreasedRisk: true,
          healthcareIncreasedRiskDetail: 'Healthcare flagged an increased risk.',
          offenceMurderManslaughter: false,
          offenceAssistingSuicide: false,
          offenceSexualAssault: false,
          offenceRepeatedViolence: false,
          offencePrejudiceMotivated: false,
          offenceArson: false,
          offenceKidnapHostage: false,
          offenceEvidence: [],
          riskTo: [],
          vulnerabilities: [],
          version: 0,
        },
      ],
    })

    await page.goto('/prisoner/A1234BC/csra/assessment-123')
    await page.getByRole('link', { name: 'Check answers and confirm rating' }).click()

    await expect(page.getByRole('heading', { name: 'Check answers before you confirm a CSRA rating' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Continue to provisional rating' })).toBeVisible()
    await expect(page.getByText('Warrant', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Remaining tasks to complete' })).toBeVisible()
    await expect(page.getByText('check remaining evidence sources (Warrant)')).toBeVisible()
  })

  test('selects a rating with an accessible validation error and preserves the choice', async ({ page }) => {
    await stubRatingSelectionAssessment(page, completeAssessmentAnswers())

    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating')

    await expect(page.getByRole('heading', { name: 'Select a CSRA rating' })).toBeVisible()
    await expect(page.getByText('This prisoner does not have a current CSRA rating.')).toBeVisible()
    await expect(page.getByRole('radio', { name: /High risk – general/ })).toBeVisible()
    await expect(page.getByRole('radio', { name: /High risk – specific/ })).toBeVisible()
    await expect(page.getByRole('radio', { name: /Standard risk/ })).toBeVisible()

    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('alert')).toContainText('Select a CSRA rating')

    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating?selectedRating=HIGH_SPECIFIC')
    await expect(page.getByRole('radio', { name: /High risk – specific/ })).toBeChecked()
  })

  test('offers the local or remand exception for an incomplete assessment without a clear high-risk offence', async ({
    page,
  }) => {
    await stubRatingSelectionAssessment(page, completeAssessmentAnswers({ seenByHealthcare: false }))

    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating')

    await expect(page.getByRole('heading', { name: 'Provisional CSRA rating' })).toBeVisible()
    await expect(page.getByText('This is because the assessment is incomplete.')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Exception for local or remand prisons' })).toBeVisible()
    await expect(page.getByText(/manager to approve who the prisoner shares a cell with/)).toBeVisible()

    const exceptionButton = page.getByRole('button', {
      name: 'Continue with high risk – specific (provisional)',
    })
    await expect(exceptionButton).toBeVisible()
    await exceptionButton.click()
    await expect(page).toHaveURL(/\/confirm-rating\/HIGH_SPECIFIC$/)
    await expect(page.getByRole('heading', { name: 'Confirm provisional CSRA rating' })).toBeVisible()
    await expect(page.locator('.moj-ticket-panel')).toContainText('High risk – specific (provisional)')
    await expect(page.getByLabel('Review date')).toHaveCount(0)

    await csraApi.stubSubmitProvisionalRating(prisoner.prisonerNumber, 'assessment-123')
    await page
      .getByRole('group', { name: 'Who is this person a risk to?' })
      .getByRole('checkbox', { name: 'No identified risk to any of these groups' })
      .check()
    await page
      .getByRole('group', { name: 'Is this person part of a vulnerable or at risk group?' })
      .getByRole('checkbox', { name: 'No identified vulnerabilities' })
      .check()
    await page.getByLabel('Assessment comment').fill('All available sources checked. Manager approved sharing.')
    await csraApi.stubGetCurrentRating('A1234BC', {
      status: 'PROVISIONAL',
      finalRating: null,
      provisionalRating: 'HIGH_SPECIFIC',
      provisional: true,
      ratingStage: 'PROVISIONAL',
    })
    await page.getByRole('button', { name: 'Confirm rating' }).click()
    await expect(page).toHaveURL('/prisoner/A1234BC/rating-confirmed')
    await expect(page.getByText('Provisional CSRA rating confirmed')).toBeVisible()
    await expect(page.locator('.govuk-panel')).toContainText(/John is rated High risk – specific \(provisional\)/)
    await expect(page.getByRole('alert')).toHaveCount(0)
    const submissions = await getMatchingRequests({
      method: 'PUT',
      urlPath: '/csra-api/csra-review/prisoner/A1234BC/assessment/assessment-123/provisional',
    })
    expect(submissions.body.requests).toHaveLength(1)
    expect(JSON.parse(submissions.body.requests[0].body)).toMatchObject({
      rating: 'HIGH_SPECIFIC',
      assessmentComment: 'All available sources checked. Manager approved sharing.',
    })
  })

  test('does not offer the local or remand exception when a clear high-risk offence requires high-general provisional', async ({
    page,
  }) => {
    await stubRatingSelectionAssessment(
      page,
      completeAssessmentAnswers({
        offenceMurderManslaughter: true,
        offenceEvidence: [{ offence: 'MURDER_MANSLAUGHTER', sources: ['PNC'], details: 'Evidence details' }],
        seenByHealthcare: false,
      }),
    )

    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating')

    await expect(page.getByRole('heading', { name: 'Provisional CSRA rating' })).toBeVisible()
    await expect(page.getByRole('button')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Continue with high risk – general (provisional)' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Exception for local or remand prisons' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Continue with high risk – general (provisional)' }).click()
    await expect(page).toHaveURL(/\/confirm-rating\/HIGH_GENERAL$/)
    await expect(page.getByRole('heading', { name: 'Confirm provisional CSRA rating' })).toBeVisible()
    await expect(page.locator('.moj-ticket-panel')).toContainText('High risk – general (provisional)')
    await expect(page.getByLabel('Review date')).toHaveCount(0)

    await csraApi.stubSubmitProvisionalRating(prisoner.prisonerNumber, 'assessment-123')
    await page.getByLabel('Assessment comment').fill('High-risk evidence found. Awaiting healthcare assessment.')
    await page.getByRole('button', { name: 'Confirm rating' }).click()
    await expect(page).toHaveURL('/prisoner/A1234BC')
    await expect(page.getByRole('alert')).toContainText(
      'John’s CSRA rating has been confirmed as high risk – general (provisional).',
    )
    const submissions = await getMatchingRequests({
      method: 'PUT',
      urlPath: '/csra-api/csra-review/prisoner/A1234BC/assessment/assessment-123/provisional',
    })
    expect(submissions.body.requests).toHaveLength(1)
    expect(JSON.parse(submissions.body.requests[0].body)).toMatchObject({
      rating: 'HIGH_GENERAL',
      assessmentComment: 'High-risk evidence found. Awaiting healthcare assessment.',
    })
    expect(JSON.parse(submissions.body.requests[0].body)).not.toHaveProperty('nextReviewDate')
  })

  test('shows the fixed high-general rating when a clear high-risk offence is recorded', async ({ page }) => {
    await stubRatingSelectionAssessment(
      page,
      completeAssessmentAnswers({
        offenceMurderManslaughter: true,
        offenceEvidence: [{ offence: 'MURDER_MANSLAUGHTER', sources: ['PNC'], details: 'Evidence details' }],
      }),
    )

    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating')

    await expect(page.getByRole('heading', { name: 'CSRA rating' })).toBeVisible()
    await expect(
      page.getByText('The rating must be high risk – general and the prisoner must not share a cell.'),
    ).toBeVisible()
    await expect(page.getByText('murder, manslaughter or life-threatening assault in custody')).toBeVisible()
    await expect(page.getByRole('radio')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Continue with high risk – general' })).toBeVisible()

    await page.getByRole('button', { name: 'Continue with high risk – general' }).click()
    await expect(page.getByRole('heading', { name: 'Confirm CSRA rating', exact: true })).toBeVisible()
    await expect(page.getByLabel('Review date')).toBeVisible()

    await page.getByRole('button', { name: 'Confirm rating' }).click()
    await expect(page.getByRole('alert')).toContainText('Enter an assessment comment')
    await expect(page.getByRole('alert')).toContainText('Enter or select a date')

    await page.getByLabel('Assessment comment').fill('Clear evidence requires the prisoner not to share a cell.')
    await page.getByLabel('Review date').fill('31/2/2099')
    await page.getByRole('button', { name: 'Confirm rating' }).click()
    await expect(page.getByRole('alert')).toContainText('Enter a real date')
    await expect(page.getByLabel('Assessment comment')).toHaveValue(
      'Clear evidence requires the prisoner not to share a cell.',
    )

    await csraApi.stubSubmitFinalRating(prisoner.prisonerNumber, 'assessment-123')
    await page.getByLabel('Review date').fill('17/5/2099')
    await page.getByRole('button', { name: 'Confirm rating' }).click()
    await expect(page).toHaveURL('/prisoner/A1234BC')
    await expect(page.getByRole('alert')).toContainText('John’s CSRA rating has been confirmed as high risk – general.')
    const submissions = await getMatchingRequests({
      method: 'PUT',
      urlPath: '/csra-api/csra-review/prisoner/A1234BC/assessment/assessment-123/final',
    })
    expect(submissions.body.requests).toHaveLength(1)
    expect(JSON.parse(submissions.body.requests[0].body)).toMatchObject({
      rating: 'HIGH_GENERAL',
      assessmentComment: 'Clear evidence requires the prisoner not to share a cell.',
      nextReviewDate: '2099-05-17',
    })
  })

  test('confirms a high-specific rating with risk and vulnerability details', async ({ page }) => {
    await stubRatingSelectionAssessment(page, completeAssessmentAnswers())
    await csraApi.stubSubmitFinalRating(prisoner.prisonerNumber, 'assessment-123')
    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating')
    await page.getByRole('radio', { name: /High risk – specific/ }).check()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page).toHaveURL(/\/confirm-rating\/HIGH_SPECIFIC$/)

    await expect(page.getByRole('checkbox', { name: 'Different ethnicity' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'No identified risk to any of these groups' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'Mental health' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'No identified vulnerabilities' })).toBeVisible()

    await page.getByRole('button', { name: 'Confirm rating' }).click()
    const initialErrorSummary = page.getByRole('alert')
    await expect(initialErrorSummary).toContainText('Select who this person is a risk to')
    await expect(initialErrorSummary).toContainText(
      'Select whether this person is part of a vulnerable or at risk group',
    )
    await expect(initialErrorSummary).toContainText('Enter an assessment comment')
    await expect(initialErrorSummary).toContainText('Enter or select a date')

    await page
      .getByRole('group', { name: 'Who is this person a risk to?' })
      .getByRole('checkbox', { name: 'Other', exact: true })
      .check()
    await page
      .getByRole('group', { name: 'Is this person part of a vulnerable or at risk group?' })
      .getByRole('checkbox', { name: 'Mental health', exact: true })
      .check()
    await page.getByRole('button', { name: 'Confirm rating' }).click()

    const detailErrorLinks = await page.getByRole('alert').getByRole('link').allTextContents()
    expect(detailErrorLinks).toEqual([
      'Other: Enter details of who this person is a risk to',
      'Mental health: Enter details of why this person is vulnerable or at risk',
      'Enter an assessment comment',
      'Enter or select a date',
    ])

    await page.locator('#RISK_TO_OTHER_DETAILS').fill('Threats made against named prisoners.')
    await page.locator('#VULNERABILITIES_MENTAL_HEALTH_DETAILS').fill('Known mental health needs.')
    await page.getByLabel('Assessment comment').fill('Specific risks and vulnerabilities considered.')
    await page.getByLabel('Review date').fill('17/5/2099')
    await page.getByRole('button', { name: 'Confirm rating' }).click()

    await expect(page).toHaveURL('/prisoner/A1234BC')
    await expect(page.getByRole('alert')).toContainText(
      'John’s CSRA rating has been confirmed as high risk – specific.',
    )
    const submissions = await getMatchingRequests({
      method: 'PUT',
      urlPath: '/csra-api/csra-review/prisoner/A1234BC/assessment/assessment-123/final',
    })
    expect(submissions.body.requests).toHaveLength(1)
    expect(JSON.parse(submissions.body.requests[0].body)).toMatchObject({
      rating: 'HIGH_SPECIFIC',
      assessmentComment: 'Specific risks and vulnerabilities considered.',
      riskTo: [{ category: 'OTHER', details: 'Threats made against named prisoners.' }],
      vulnerabilities: [{ category: 'MENTAL_HEALTH', details: 'Known mental health needs.' }],
      nextReviewDate: '2099-05-17',
    })
  })

  test('confirms a standard final rating without a review date and can return to change the selection', async ({
    page,
  }) => {
    await stubRatingSelectionAssessment(page, completeAssessmentAnswers())
    await csraApi.stubSubmitFinalRating(prisoner.prisonerNumber, 'assessment-123')
    await page.goto('/prisoner/A1234BC/csra/assessment-123/select-rating')
    await page.getByRole('radio', { name: 'Standard risk', exact: true }).check()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page).toHaveURL(/\/confirm-rating\/STANDARD$/)
    await expect(page.getByLabel('Review date')).toHaveCount(0)
    await page.getByRole('link', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Standard risk', exact: true })).toBeChecked()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByLabel('Assessment comment').fill('No increased risks identified.')
    await page.getByRole('button', { name: 'Confirm rating' }).click()
    await expect(page).toHaveURL('/prisoner/A1234BC')
    await expect(page.getByRole('alert')).toContainText('John’s CSRA rating has been confirmed as standard.')
    const submissions = await getMatchingRequests({
      method: 'PUT',
      urlPath: '/csra-api/csra-review/prisoner/A1234BC/assessment/assessment-123/final',
    })
    expect(submissions.body.requests).toHaveLength(1)
    expect(JSON.parse(submissions.body.requests[0].body)).toMatchObject({ rating: 'STANDARD' })
    expect(JSON.parse(submissions.body.requests[0].body)).not.toHaveProperty('nextReviewDate')
  })

  for (const restoreMode of ['browser Back', 'persisted pageshow'] as const) {
    test(`rechecks confirm-rating after submission on ${restoreMode} without submitting again`, async ({ page }) => {
      await stubRatingSelectionAssessment(page, completeAssessmentAnswers())
      await csraApi.stubSubmitFinalRating(prisoner.prisonerNumber, 'assessment-123')
      const confirmUrl = '/prisoner/A1234BC/csra/assessment-123/confirm-rating/STANDARD'
      await page.goto(confirmUrl)
      await page.getByLabel('Assessment comment').fill('No increased risks identified.')
      await page.getByRole('button', { name: 'Confirm rating' }).click()
      await expect(page).toHaveURL('/prisoner/A1234BC')

      if (restoreMode === 'persisted pageshow') {
        // Keep the old form visible to deterministically exercise a bfcache restore.
        await page.goBack()
        await expect(page.getByRole('button', { name: 'Confirm rating' })).toBeVisible()
      }
      await csraApi.stubGetAssessment(prisoner.prisonerNumber, 'assessment-123', {
        status: 'COMPLETE',
        finalResult: 'STANDARD',
        stages: [completeAssessmentAnswers()],
      })
      const revalidation = page.waitForResponse(
        response => response.url().endsWith(confirmUrl) && response.request().isNavigationRequest(),
      )
      if (restoreMode === 'persisted pageshow') {
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      } else {
        await page.goBack()
      }
      expect((await revalidation).status()).toBe(403)
      await expect(page.getByRole('heading', { name: 'You cannot access this page' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Confirm rating' })).toHaveCount(0)

      const submissions = await getMatchingRequests({
        method: 'PUT',
        urlPath: '/csra-api/csra-review/prisoner/A1234BC/assessment/assessment-123/final',
      })
      expect(submissions.body.requests).toHaveLength(1)
    })
  }
})
