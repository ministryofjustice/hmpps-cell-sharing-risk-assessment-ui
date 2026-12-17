import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import csraApi from '../mockApis/csraApi'
import prisonerSearchApi from '../mockApis/prisonerSearchApi'
import prisonApi from '../mockApis/prisonApi'
import manageUsersApi from '../mockApis/manageUsersApi'
import { getMatchingRequests, stubFor } from '../mockApis/wiremock'
import { login, resetStubs } from '../testUtils'

const prisoner = {
  prisonerNumber: 'A1234BC',
  firstName: 'JOHN',
  lastName: 'SMITH',
  dateOfBirth: '1972-02-03',
  prisonId: 'MDI',
  prisonName: 'Moorland (HMP)',
}
const overview = '/prisoner/A1234BC'
const confirmUrl = `${overview}/review/review-123/confirm-cancellation`
const apiBase = '/csra-api/csra-review/prisoner/A1234BC'
const cancelUrl = `${apiBase}/review/review-123/cancel`

test.afterEach(resetStubs)

test('returns to reviews in progress when Back is selected from its cancellation link', async ({ page }) => {
  await login(page, {
    roles: ['ROLE_CSRA__REVIEW_EDIT'],
    activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
  })
  await Promise.all([
    csraApi.stubGetInfo(['MDI']),
    csraApi.stubGetReviewsInProgress('MDI', {
      content: [
        {
          reviewId: 'review-123',
          prisonerNumber: prisoner.prisonerNumber,
          firstName: prisoner.firstName,
          lastName: prisoner.lastName,
          startedOn: '2026-07-03',
          startedBy: 'SCARTER',
          cancellable: true,
        },
      ],
      totalResults: 1,
    }),
    csraApi.stubGetReviewForEditing(prisoner.prisonerNumber, 'review-123', { prisonId: 'MDI' }),
    prisonerSearchApi.stubGetPrisoner(prisoner),
    prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber),
    manageUsersApi.stubGetUserCaseloads(['MDI']),
    manageUsersApi.stubGetUserDetails('SCARTER', 'Sue Carter'),
  ])

  await page.goto('/reviews-in-progress')
  await page.getByRole('link', { name: 'Cancel review', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Confirm cancellation', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Back', exact: true }).click()
  await expect(page).toHaveURL('/reviews-in-progress')
  await expect(page.getByRole('link', { name: 'Cancel review', exact: true })).toBeVisible()
  expect((await getMatchingRequests({ method: 'POST', url: cancelUrl })).body.requests).toHaveLength(0)
})

test('cancels a review from the prisoner overview and finishes with the existing rating unchanged', async ({
  page,
}) => {
  await login(page, {
    roles: ['ROLE_CSRA__REVIEW_EDIT'],
    activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
  })
  await Promise.all([
    csraApi.stubGetInfo(['MDI']),
    prisonerSearchApi.stubGetPrisoner(prisoner),
    prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber),
    manageUsersApi.stubGetUserCaseloads(['MDI']),
  ])
  const currentRating = {
    prisonerNumber: prisoner.prisonerNumber,
    status: 'COMPLETE',
    finalRating: 'HIGH_GENERAL',
    provisional: false,
    riskTo: [],
    vulnerabilities: [],
    stages: [],
  }
  const scenarioName = `Cancel review ${randomUUID()}`
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Started',
    request: { method: 'GET', url: `${apiBase}/current-rating` },
    response: {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: { ...currentRating, inProgress: { type: 'CSRA_REVIEW', reviewId: 'review-123' } },
    },
  })
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Cancelled',
    request: { method: 'GET', url: `${apiBase}/current-rating` },
    response: { status: 200, headers: { 'Content-Type': 'application/json' }, jsonBody: currentRating },
  })
  await stubFor({
    request: { method: 'GET', url: `${apiBase}/review/review-123` },
    response: {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: {
        reviewId: 'review-123',
        prisonerNumber: prisoner.prisonerNumber,
        prisonId: 'MDI',
        status: 'IN_PROGRESS',
        interimResult: null,
        finalResult: null,
        stages: [
          {
            stage: 'FINAL',
            version: 1,
            answers: {
              reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
              evidenceSources: [{ source: 'PNC' }],
            },
          },
        ],
      },
    },
  })
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Started',
    newScenarioState: 'Cancelled',
    request: { method: 'POST', url: cancelUrl },
    response: { status: 200, headers: { 'Content-Type': 'application/json' }, jsonBody: currentRating },
  })

  await page.goto(overview)
  await page.getByRole('link', { name: 'Cancel review', exact: true }).click()
  await expect(page).toHaveURL(confirmUrl)
  await expect(page.getByRole('heading', { name: 'Confirm cancellation', exact: true })).toBeVisible()
  await expect(page.getByText('Short term high risk review', { exact: true })).toBeVisible()
  await expect(page.getByText('PNC', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Change/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.locator('.govuk-error-summary')).toContainText('Select yes if you want to cancel this review')
  await page.getByRole('radio', { name: 'No', exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await expect(page.getByRole('heading', { name: 'Review in progress', exact: true })).toBeVisible()
  expect((await getMatchingRequests({ method: 'POST', url: cancelUrl })).body.requests).toHaveLength(0)

  await page.getByRole('link', { name: 'Cancel review', exact: true }).click()
  await page.getByRole('link', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(overview)
  expect((await getMatchingRequests({ method: 'POST', url: cancelUrl })).body.requests).toHaveLength(0)

  await page.getByRole('link', { name: 'Cancel review', exact: true }).click()
  await page.getByRole('radio', { name: 'Yes', exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page).toHaveURL(`${overview}/review/cancelled`)
  await expect(page.getByRole('heading', { name: 'Review cancelled', exact: true })).toBeVisible()
  await expect(page.getByText('You have cancelled a cell sharing risk review for John Smith')).toBeVisible()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await expect(page.getByTestId('csra-rating-panel')).toContainText('High risk – general')
  await expect(page.getByRole('link', { name: 'Start review', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('cancel-review')).toHaveCount(0)

  const { body } = await getMatchingRequests({ method: 'POST', url: cancelUrl })
  expect(body.requests).toHaveLength(1)
  expect(JSON.parse(body.requests[0].body)).toEqual({ prisonId: 'MDI' })
})
