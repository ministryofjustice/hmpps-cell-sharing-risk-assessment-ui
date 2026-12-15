import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import type { CsraReview, CsraReviewReason, CsraReviewStageRequest } from '../../server/data/csraApiTypes'
import { csraRatingLabel } from '../../server/utils/utils'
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
const base = `${overview}/review/review-123`
const apiBase = '/csra-api/csra-review/prisoner/A1234BC'
const finalUrl = `${apiBase}/review/review-123/final`

async function setup(
  page: Page,
  rating: CsraReviewStageRequest['rating'],
  reviewReason: CsraReviewReason = 'SHORT_TERM_HIGH_RISK_REVIEW',
) {
  await login(page, {
    roles: ['ROLE_CSRA__REVIEW_EDIT', 'ROLE_CSRA__ASSESSMENT_EDIT'],
    activeCaseLoad: { caseLoadId: 'MDI', description: prisoner.prisonName },
  })
  await Promise.all([
    csraApi.stubGetInfo(['MDI']),
    prisonerSearchApi.stubGetPrisoner(prisoner),
    prisonApi.stubGetPrisonerImage('A1234BC'),
    manageUsersApi.stubGetUserCaseloads(['MDI']),
  ])
  const review: CsraReview = {
    reviewId: 'review-123',
    prisonerNumber: 'A1234BC',
    prisonId: 'MDI',
    status: 'IN_PROGRESS',
    interimResult: null,
    finalResult: null,
    stages: [
      {
        stage: 'FINAL',
        version: 3,
        answers: {
          reviewReason,
          evidenceSources: [{ source: 'PNC' }],
          ...(reviewReason === 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW'
            ? {
                offenceMurderManslaughter: false,
                offenceAssistingSuicide: false,
                offenceSexualAssault: false,
                offenceRepeatedViolence: false,
                offencePrejudiceMotivated: false,
                offenceArson: false,
                offenceKidnapHostage: false,
                likelyToHarmCellmate: false,
                significantlyVulnerable: false,
                healthcareIncreasedRisk: false,
                otherHighRiskIndicators: false,
              }
            : {}),
        },
      },
    ],
  }
  const current = {
    prisonerNumber: 'A1234BC',
    status: 'COMPLETE',
    finalRating: 'HIGH_GENERAL',
    provisional: false,
    assessmentType: 'ASSESSMENT',
    ratingStage: 'FINAL',
    reviewId: 'previous-review',
    riskTo: [],
    vulnerabilities: [],
    stages: [],
    inProgress: { type: 'CSRA_REVIEW', reviewId: review.reviewId },
  }
  const completedRating = {
    ...current,
    finalRating: rating,
    assessmentType: 'REVIEW',
    reviewId: review.reviewId,
    assessmentComment: 'Review outcome',
    prisonName: prisoner.prisonName,
    finalDate: '2026-12-02',
    provisionalDate: '2026-11-01',
    nextReviewDate: rating === 'STANDARD' ? null : '2099-05-17',
    inProgress: null,
  }
  const scenarioName = `Confirm review ${randomUUID()}`
  /* eslint-disable no-await-in-loop -- Scenario mappings must be registered sequentially. */
  for (const [state, savedReview, savedRating] of [
    ['Started', review, current],
    ['Confirmed', { ...review, status: 'COMPLETE', finalResult: rating }, completedRating],
  ] as const) {
    await stubFor({
      scenarioName,
      requiredScenarioState: state,
      request: { method: 'GET', url: `${apiBase}/review/review-123` },
      response: { status: 200, headers: { 'Content-Type': 'application/json' }, jsonBody: savedReview },
    })
    await stubFor({
      scenarioName,
      requiredScenarioState: state,
      request: { method: 'GET', url: `${apiBase}/current-rating` },
      response: { status: 200, headers: { 'Content-Type': 'application/json' }, jsonBody: savedRating },
    })
  }
  /* eslint-enable no-await-in-loop */
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Started',
    newScenarioState: 'Confirmed',
    request: { method: 'PUT', url: finalUrl },
    response: {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      jsonBody: completedRating,
      fixedDelayMilliseconds: 200,
    },
  })
  await stubFor({
    request: { method: 'PUT', url: `${apiBase}/review/review-123/answers` },
    response: { status: 200, headers: { 'Content-Type': 'application/json' }, jsonBody: review },
  })
  await page.goto(`${base}/select-rating`)
  await page.locator(`input[name="selectedRating"][value="${rating}"]`).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page).toHaveURL(`${base}/confirm-rating/${rating}`)
}

async function submissions() {
  const { body } = await getMatchingRequests({ method: 'PUT', url: finalUrl })
  return (body.requests as { body: string }[]).map(request => JSON.parse(request.body))
}

test.afterEach(resetStubs)

for (const rating of ['HIGH_GENERAL', 'HIGH_SPECIFIC', 'STANDARD'] as const) {
  test(`confirms ${rating}, keeps invalid inputs and shows the completed review once`, async ({ page }) => {
    await setup(page, rating)
    await expect(page.getByRole('heading', { name: 'Confirm CSRA rating', exact: true })).toBeVisible()
    await expect(page.getByText('Prison number: A1234BC', { exact: false })).toBeVisible()
    await expect(page.getByText('Date of birth: 3 February 1972', { exact: false })).toBeVisible()
    await expect(page.getByText('John Smith', { exact: true })).toBeVisible()
    await expect(page.locator('.moj-ticket-panel')).toContainText(csraRatingLabel(rating))
    await expect(page.getByLabel('Review date', { exact: true })).toHaveCount(rating === 'STANDARD' ? 0 : 1)
    await expect(page.getByText('Who is this person a risk to?', { exact: true })).toHaveCount(
      rating === 'HIGH_SPECIFIC' ? 1 : 0,
    )
    await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()
    const expectedErrors = [
      ...(rating === 'HIGH_SPECIFIC'
        ? ['Select who this person is a risk to', 'Select whether this person is part of a vulnerable or at risk group']
        : []),
      'Enter a review comment',
      ...(rating !== 'STANDARD' ? ['Enter or select a date'] : []),
      'Enter the name of the multidisciplinary meeting chair',
    ]
    await expect(page.locator('.govuk-error-summary__list a')).toHaveText(expectedErrors)
    expect(await submissions()).toHaveLength(0)

    if (rating === 'HIGH_SPECIFIC') {
      await page.getByRole('checkbox', { name: 'Other', exact: true }).first().check()
      await page.locator('#RISK_TO_OTHER_DETAILS').fill('Specific risk')
      await page.getByRole('checkbox', { name: 'No identified vulnerabilities', exact: true }).check()
    }
    await page.getByLabel('Review comment', { exact: true }).fill('Review outcome')
    if (rating !== 'STANDARD') await page.getByLabel('Review date', { exact: true }).fill('17/5/2099')
    await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()
    await expect(page.locator('.govuk-error-summary__list a')).toHaveText([
      'Enter the name of the multidisciplinary meeting chair',
    ])
    await expect(page.getByLabel('Review comment', { exact: true })).toHaveValue('Review outcome')
    if (rating !== 'STANDARD') await expect(page.getByLabel('Review date', { exact: true })).toHaveValue('17/5/2099')
    if (rating === 'HIGH_SPECIFIC') {
      await expect(page.locator('#RISK_TO_OTHER_DETAILS')).toHaveValue('Specific risk')
      await expect(page.getByRole('checkbox', { name: 'No identified vulnerabilities', exact: true })).toBeChecked()
    }
    await page.getByLabel('Name of multidisciplinary meeting chair', { exact: true }).fill('Sue Carter')
    await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()
    await expect(page).toHaveURL(overview)
    const banner = page.locator('.govuk-notification-banner--success')
    await expect(banner).toContainText('CSRA rating confirmed')
    await expect(banner).toContainText(
      `John’s CSRA rating has been confirmed as ${csraRatingLabel(rating).toLowerCase()}.`,
    )
    const card = page.getByTestId('csra-rating-panel')
    await expect(card.locator('.govuk-caption-m')).toHaveText('Review')
    await expect(card).toContainText(csraRatingLabel(rating))
    await expect(card).toContainText('Review comment: Review outcome')
    await expect(card).toContainText('Reviewed at Moorland (HMP) on 2 December 2026')
    await expect(card).not.toContainText('1 November 2026')
    await expect(card.getByRole('link', { name: 'View full review', exact: true })).toHaveAttribute(
      'href',
      `${overview}/csra/review-123/view`,
    )
    await expect(page.getByRole('link', { name: 'Start assessment', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Start review', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
    if (rating !== 'STANDARD') await expect(page.locator('#csra-review-due-date-section')).toContainText('17 May 2099')
    else await expect(page.locator('#csra-review-due-date-section')).toHaveCount(0)
    expect(await submissions()).toEqual([
      {
        reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
        evidenceSources: [{ source: 'PNC' }],
        rating,
        prisonId: 'MDI',
        reviewComment: 'Review outcome',
        mdtChairName: 'Sue Carter',
        riskTo: rating === 'HIGH_SPECIFIC' ? [{ category: 'OTHER', details: 'Specific risk' }] : [],
        vulnerabilities: rating === 'HIGH_SPECIFIC' ? [{ category: 'NONE' }] : [],
        ...(rating !== 'STANDARD' ? { nextReviewDate: '2099-05-17' } : {}),
      },
    ])
    await page.reload()
    await expect(banner).toHaveCount(0)
    await page.goto(`${base}/confirm-rating/${rating}`)
    await expect(page).toHaveURL(overview)
    expect(await submissions()).toHaveLength(1)
  })
}

test('Back keeps the rating selected; Cancel leaves the review in progress and discards all confirmation fields', async ({
  page,
}) => {
  await setup(page, 'HIGH_GENERAL')
  await page.getByLabel('Review comment', { exact: true }).fill('Do not save')
  await page.getByLabel('Review date', { exact: true }).fill('17/5/2099')
  await page.getByLabel('Name of multidisciplinary meeting chair', { exact: true }).fill('Do not save')
  await page.getByRole('link', { name: 'Back', exact: true }).click()
  await expect(page.locator('input[name="selectedRating"][value="HIGH_GENERAL"]')).toBeChecked()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByLabel('Review comment', { exact: true })).toBeEmpty()
  await page.getByLabel('Review comment', { exact: true }).fill('Do not save')
  await page.getByRole('link', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await expect(page.getByTestId('csra-rating-panel').locator('.govuk-caption-m')).toHaveText('Assessment')
  await expect(page.getByRole('heading', { name: 'Review in progress', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await expect(page).toHaveURL(`${base}/select-rating`)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByLabel('Review comment', { exact: true })).toBeEmpty()
  expect(await submissions()).toHaveLength(0)
})

test('disables Confirm rating after the first click', async ({ page }) => {
  await setup(page, 'STANDARD')
  await page.getByLabel('Review comment', { exact: true }).fill('Review outcome')
  await page.getByLabel('Name of multidisciplinary meeting chair', { exact: true }).fill('Sue Carter')
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).dblclick()
  await expect(page).toHaveURL(overview)
  expect(await submissions()).toHaveLength(1)
  await expect(page.locator('.govuk-notification-banner--success')).toBeVisible()
  await page.reload()
  await expect(page.locator('.govuk-notification-banner--success')).toHaveCount(0)
})

for (const rating of ['HIGH_GENERAL', 'HIGH_SPECIFIC'] as const) {
  test(`${rating} date picker excludes today and past dates and allows tomorrow`, async ({ page }) => {
    await setup(page, rating)
    const dates = await page.evaluate(() =>
      [-1, 0, 1].map(offset => {
        const date = new Date()
        date.setDate(date.getDate() + offset)
        return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
      }),
    )
    await page.getByRole('button', { name: 'Choose date', exact: true }).click()
    const calendar = page.getByRole('dialog')
    await expect(calendar.locator(`button[data-testid="${dates[0]}"]`)).toBeDisabled()
    await expect(calendar.locator(`button[data-testid="${dates[1]}"]`)).toBeDisabled()
    await expect(calendar.locator(`button[data-testid="${dates[2]}"]`)).toBeEnabled()
    await calendar.locator(`button[data-testid="${dates[2]}"]`).click()
    await expect(page.getByLabel('Review date', { exact: true })).toHaveValue(dates[2])
  })
}

test('high-specific categories reveal mandatory details and the exclusive None options discard hidden details', async ({
  page,
}) => {
  await setup(page, 'HIGH_SPECIFIC')
  await page.locator('input[name="riskTo"][value="OTHER"]').check()
  await page.locator('input[name="vulnerabilities"][value="OTHER"]').check()
  await page.getByLabel('Review comment', { exact: true }).fill('Review outcome')
  await page.getByLabel('Review date', { exact: true }).fill('17/5/2099')
  await page.getByLabel('Name of multidisciplinary meeting chair', { exact: true }).fill('Sue Carter')
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()
  await expect(page.locator('.govuk-error-summary__list a')).toHaveText([
    'Other: Enter details of who this person is a risk to',
    'Other: Enter details of why this person is vulnerable or at risk',
  ])
  await expect(page.locator('#RISK_TO_OTHER_DETAILS')).toBeVisible()
  await expect(page.locator('#VULNERABILITIES_OTHER_DETAILS')).toBeVisible()
  await page.locator('#RISK_TO_OTHER_DETAILS').fill('Discard risk detail')
  await page.locator('#VULNERABILITIES_OTHER_DETAILS').fill('Discard vulnerability detail')
  await page.getByRole('checkbox', { name: 'No identified risk to any of these groups', exact: true }).check()
  await page.getByRole('checkbox', { name: 'No identified vulnerabilities', exact: true }).check()
  await expect(page.locator('input[name="riskTo"][value="OTHER"]')).not.toBeChecked()
  await expect(page.locator('input[name="vulnerabilities"][value="OTHER"]')).not.toBeChecked()
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()
  await expect(page).toHaveURL(overview)
  expect(await submissions()).toEqual([
    expect.objectContaining({ riskTo: [{ category: 'NONE' }], vulnerabilities: [{ category: 'NONE' }] }),
  ])
})

for (const reviewReason of [
  'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
  'NEW_OR_ADDITIONAL_INFORMATION',
  'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
] as const) {
  test(`${reviewReason} uses the same selection and confirmation pages`, async ({ page }) => {
    await setup(page, 'STANDARD', reviewReason)
    await expect(page.getByLabel('Review comment', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Name of multidisciplinary meeting chair', { exact: true })).toBeVisible()
    await page.getByLabel('Review comment', { exact: true }).fill('Review outcome')
    await page.getByLabel('Name of multidisciplinary meeting chair', { exact: true }).fill('Sue Carter')
    await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()
    await expect(page).toHaveURL(overview)
    expect(await submissions()).toEqual([expect.objectContaining({ reviewReason })])
  })
}
