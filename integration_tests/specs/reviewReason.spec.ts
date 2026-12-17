import { expect, test, type Page } from '@playwright/test'
import type { CsraDetailedRating } from '../../server/data/csraApiTypes'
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
  cellLocation: 'A-1-001',
}
const overviewUrl = `/prisoner/${prisoner.prisonerNumber}`
const reviewUrl = `${overviewUrl}/review`
const reviewApiUrl = `/csra-api/csra-review/prisoner/${prisoner.prisonerNumber}/review`

const reasons = [
  {
    value: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
    text: 'Scheduled long term high risk review',
    hint: 'A routine review for high risk prisoners, carried out at least once a year as part of offender management.',
    destination: 'evidence',
  },
  {
    value: 'SHORT_TERM_HIGH_RISK_REVIEW',
    text: 'Short term high risk review',
    hint: 'The person was given a high risk rating due to temporary circumstances, for example due to drug or alcohol withdrawal.',
    destination: 'evidence',
  },
  {
    value: 'NEW_OR_ADDITIONAL_INFORMATION',
    text: 'New or additional information',
    hint: 'New information has been identified (for example, PNC, warrant or case notes) that may affect the prisoner’s risk rating.',
    destination: 'multidisciplinary-team-review',
  },
  {
    value: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
    text: 'Recent change in behaviour or thinking',
    hint: 'You or others have observed changes that may affect the prisoner’s risk rating (for example, talking to themselves or expressing violent thoughts).',
    destination: 'multidisciplinary-team-review',
  },
]

async function setup(page: Page, rating: Partial<CsraDetailedRating>, roles = ['ROLE_CSRA__REVIEW_EDIT']) {
  await login(page, {
    roles,
    activeCaseLoad: { caseLoadId: prisoner.prisonId, description: prisoner.prisonName },
  })
  await Promise.all([
    csraApi.stubGetInfo(['MDI']),
    prisonerSearchApi.stubGetPrisoner(prisoner),
    prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber),
    manageUsersApi.stubGetUserCaseloads(['MDI']),
    csraApi.stubGetCurrentRating(prisoner.prisonerNumber, rating),
  ])
  await page.goto(overviewUrl)
}

async function assertNoReviewSaved() {
  const creation = await getMatchingRequests({ method: 'POST', url: reviewApiUrl })
  const updates = await getMatchingRequests({ method: 'PUT', urlPathPattern: `${reviewApiUrl}/.*` })
  expect(creation.body.requests).toHaveLength(0)
  expect(updates.body.requests).toHaveLength(0)
}

test.describe('Review reason', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  const ratingCases: { description: string; rating: Partial<CsraDetailedRating>; expected: number[] }[] = [
    { description: 'standard', rating: { finalRating: 'STANDARD' }, expected: [2, 3] },
    { description: 'high general', rating: { finalRating: 'HIGH_GENERAL' }, expected: [0, 1] },
    { description: 'high specific', rating: { finalRating: 'HIGH_SPECIFIC' }, expected: [0, 1, 2, 3] },
    {
      description: 'inherited provisional',
      rating: {
        status: 'PROVISIONAL',
        provisionalRating: 'STANDARD',
        assessmentType: 'ASSESSMENT',
        ratingStage: 'PROVISIONAL',
        inheritedAfterTransfer: true,
      },
      expected: [0, 1, 2, 3],
    },
    {
      description: 'inherited interim',
      rating: {
        status: 'PROVISIONAL',
        provisionalRating: 'HIGH_GENERAL',
        assessmentType: 'REVIEW',
        ratingStage: 'INTERIM',
        inheritedAfterTransfer: true,
      },
      expected: [0, 1, 2, 3],
    },
    { description: 'legacy high (assumed)', rating: { type: 'FULL', finalRating: 'HIGH' }, expected: [0, 1, 2, 3] },
    { description: 'legacy standard (assumed)', rating: { type: 'FULL', finalRating: 'STANDARD' }, expected: [2, 3] },
  ]

  for (const { description, rating, expected } of ratingCases) {
    test(`shows the correct reasons and hints for ${description}`, async ({ page }) => {
      await setup(page, rating)
      await page.getByRole('link', { name: 'Start review', exact: true }).click()
      await expect(page).toHaveURL(`${reviewUrl}/reason`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('What is the reason for the review?')
      await expect(page.getByText('Choose the reason for reviewing the prisoner’s cell sharing risk.')).toBeVisible()
      await expect(page.locator('input[name="reviewReason"]')).toHaveCount(expected.length)
      const optionValues = await page
        .locator('input[name="reviewReason"]')
        .evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))
      expect(optionValues).toEqual(expected.map(index => reasons[index].value))
      await Promise.all(
        reasons.map(async (reason, index) => {
          const radio = page.getByRole('radio', { name: reason.text, exact: true })
          if (expected.includes(index)) {
            await expect(radio).toBeVisible()
            await expect(page.getByText(reason.hint, { exact: true })).toBeVisible()
          } else {
            await expect(radio).toHaveCount(0)
            await expect(page.getByText(reason.hint, { exact: true })).toHaveCount(0)
          }
        }),
      )
      await assertNoReviewSaved()
    })
  }

  test('denies access to a user without the reviewer role', async ({ page }) => {
    await setup(page, { finalRating: 'HIGH_SPECIFIC' }, ['ROLE_CSRA__ASSESSMENT_EDIT'])
    await expect(page.getByRole('link', { name: 'Start review', exact: true })).toHaveCount(0)
    await page.goto(`${reviewUrl}/reason`)
    await expect(page).toHaveURL(/\/auth\/sign-out/)
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
    await assertNoReviewSaved()
  })

  test('shows the validation error without creating a review', async ({ page }) => {
    await setup(page, { finalRating: 'HIGH_SPECIFIC' })
    await page.getByRole('link', { name: 'Start review', exact: true }).click()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page.locator('.govuk-error-summary')).toContainText('Select the reason for review')
    await expect(page.locator('#reviewReason-error')).toContainText('Select the reason for review')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What is the reason for the review?')
    await assertNoReviewSaved()
  })

  for (const reason of reasons) {
    test(`continues from ${reason.text} without saving a review`, async ({ page }) => {
      await setup(page, { finalRating: 'HIGH_SPECIFIC' })
      await page.getByRole('link', { name: 'Start review', exact: true }).click()
      await page.getByRole('radio', { name: reason.text, exact: true }).check()
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(page).toHaveURL(`${reviewUrl}/${reason.destination}`)
      if (reason.destination === 'evidence') {
        await expect(
          page.getByRole('heading', { name: 'Which evidence sources contain supporting information?' }),
        ).toBeVisible()
      } else if (reason.destination === 'multidisciplinary-team-review') {
        await expect(
          page.getByRole('heading', {
            name: "Has a multidisciplinary team reviewed the prisoner's cell sharing risk?",
          }),
        ).toBeVisible()
      } else {
        await expect(
          page.getByText('The questions for this review are not yet available.', { exact: false }),
        ).toBeVisible()
        await expect(page.getByText('No review has been started.', { exact: false })).toBeVisible()
      }
      await assertNoReviewSaved()
      await page.getByRole('link', { name: 'Cancel', exact: true }).click()
      await expect(page).toHaveURL(overviewUrl)
      await expect(page.getByRole('link', { name: 'Start review', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
      await assertNoReviewSaved()
    })
  }

  for (const reason of reasons.slice(2)) {
    test(`confirms an interim rating for ${reason.text} and leaves the review in progress`, async ({ page }) => {
      await setup(page, { finalRating: 'HIGH_SPECIFIC' })
      await page.getByRole('link', { name: 'Start review', exact: true }).click()
      await page.getByRole('radio', { name: reason.text, exact: true }).check()
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('radio', { name: 'No', exact: true }).check()
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(
        page.getByRole('heading', {
          name: 'Set an interim high general rating if the prisoner poses an immediate risk',
        }),
      ).toBeVisible()
      await page.getByRole('button', { name: 'Continue with interim rating', exact: true }).click()
      await expect(page).toHaveURL(`${reviewUrl}/confirm-interim-rating`)
      await assertNoReviewSaved()

      await page.getByRole('button', { name: 'Confirm interim rating', exact: true }).click()
      await expect(page.locator('.govuk-error-summary')).toContainText('Enter a reason for the interim rating')
      await expect(page.locator('.govuk-error-summary')).toContainText('Enter or select a date')
      await assertNoReviewSaved()

      const interimRatingReason = 'Urgent risk concern'
      const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
      const nextReviewDate = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/London',
        day: 'numeric',
        month: 'numeric',
        year: 'numeric',
      }).format(date)
      const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/London',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).formatToParts(date)
      const isoReviewDate = `${dateParts.find(part => part.type === 'year')?.value}-${dateParts.find(part => part.type === 'month')?.value}-${dateParts.find(part => part.type === 'day')?.value}`
      await page.getByRole('textbox', { name: 'Interim rating reason' }).fill(interimRatingReason)
      await page.getByRole('textbox', { name: 'Review date' }).fill(nextReviewDate)
      await Promise.all([
        csraApi.stubStartReview(prisoner.prisonerNumber, 'review-123'),
        csraApi.stubSubmitInterimReviewRating(prisoner.prisonerNumber, 'review-123'),
      ])
      await page.getByRole('button', { name: 'Confirm interim rating', exact: true }).click()
      await expect(page).toHaveURL(`${reviewUrl}/interim-rating-confirmed`)
      await expect(page.getByText('John is rated High risk – general (interim)')).toBeVisible()
      await expect(page.getByText('The interim rating will apply until the CSRA review is completed.')).toBeVisible()
      await expect(page.getByRole('heading', { name: 'What to do next' })).toBeVisible()

      const creation = await getMatchingRequests({ method: 'POST', url: reviewApiUrl })
      expect(creation.body.requests).toHaveLength(1)
      expect(JSON.parse(creation.body.requests[0].body)).toEqual({ prisonId: prisoner.prisonId })
      const submission = await getMatchingRequests({ method: 'PUT', url: `${reviewApiUrl}/review-123/interim` })
      expect(submission.body.requests).toHaveLength(1)
      expect(JSON.parse(submission.body.requests[0].body)).toEqual({
        rating: 'HIGH_GENERAL',
        prisonId: prisoner.prisonId,
        reviewComment: interimRatingReason,
        reviewReason: reason.value,
        mdtReviewed: false,
        nextReviewDate: isoReviewDate,
      })

      await stubFor({
        priority: 1,
        request: {
          method: 'GET',
          url: `/csra-api/csra-review/prisoner/${prisoner.prisonerNumber}/current-rating`,
        },
        response: {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
          jsonBody: {
            prisonerNumber: prisoner.prisonerNumber,
            status: 'PROVISIONAL',
            finalRating: null,
            provisionalRating: 'HIGH_GENERAL',
            provisional: true,
            ratingStage: 'INTERIM',
            nextReviewDate: isoReviewDate,
            assessmentType: 'REVIEW',
            riskTo: [],
            vulnerabilities: [],
            inProgress: { reviewId: 'review-123', type: 'CSRA_REVIEW' },
            stages: [],
          },
        },
      })
      await csraApi.stubGetReviewForEditing(prisoner.prisonerNumber, 'review-123', {
        prisonId: prisoner.prisonId,
        interimResult: 'HIGH_GENERAL',
      })
      await page.getByRole('button', { name: 'Finish', exact: true }).click()
      await expect(page).toHaveURL(overviewUrl)
      await expect(page.getByText('High risk – general (interim)', { exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Review due by' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Cancel review', exact: true })).toHaveCount(0)
    })
  }

  for (const link of ['Back', 'Cancel']) {
    test(`${link} from the reason page returns to the unchanged overview`, async ({ page }) => {
      await setup(page, { finalRating: 'HIGH_SPECIFIC' })
      await page.getByRole('link', { name: 'Start review', exact: true }).click()
      await page.getByRole('radio', { name: reasons[0].text, exact: true }).check()
      await page.getByRole('link', { name: link, exact: true }).click()
      await expect(page).toHaveURL(overviewUrl)
      await expect(page.getByRole('link', { name: 'Start review', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
      await assertNoReviewSaved()
    })
  }

  test('short-term review evidence and rating selection satisfy the UAT journey', async ({ page }) => {
    await setup(page, { finalRating: 'HIGH_GENERAL' })
    await page.getByRole('link', { name: 'Start review', exact: true }).click()
    await page.getByRole('radio', { name: 'Short term high risk review', exact: true }).check()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page).toHaveURL(`${reviewUrl}/evidence`)
    await expect(page.getByText('Select all that apply.', { exact: true })).toBeVisible()

    const labels = await page.locator('.govuk-checkboxes__label').allTextContents()
    const names = labels.map(label => label.trim())
    expect(names[names.length - 1]).toBe('Other')
    expect(names.slice(0, -1)).toEqual([...names.slice(0, -1)].sort((a, b) => a.localeCompare(b, 'en')))

    await page.getByRole('link', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Short term high risk review', exact: true })).toBeChecked()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
    await expect(page.locator('#evidenceSources-error')).toContainText('Select at least one evidence source')
    await assertNoReviewSaved()

    const other = page.getByRole('checkbox', { name: 'Other', exact: true })
    const detail = page.getByRole('textbox', { name: 'Name of evidence source', exact: true })
    await expect(detail).toBeHidden()
    await other.check()
    await expect(detail).toBeVisible()
    await page.getByRole('checkbox', { name: 'PNC', exact: true }).check()
    await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
    await expect(page.locator('#otherEvidenceDetail-error')).toContainText('Enter the name of the evidence source')
    await expect(other).toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
    await assertNoReviewSaved()
    await detail.fill('Do not save this source')
    await other.uncheck()
    await expect(detail).toBeHidden()

    const savedReview = {
      reviewId: 'review-123',
      prisonerNumber: prisoner.prisonerNumber,
      prisonId: prisoner.prisonId,
      status: 'IN_PROGRESS',
      interimResult: null,
      finalResult: null,
      stages: [
        {
          stage: 'FINAL',
          version: 1,
          answers: { reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW', evidenceSources: [{ source: 'PNC' }] },
        },
      ],
    }
    await Promise.all([
      stubFor({
        request: { method: 'POST', url: reviewApiUrl },
        response: {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
          jsonBody: { reviewId: 'review-123' },
        },
      }),
      stubFor({
        request: { method: 'GET', url: `${reviewApiUrl}/review-123` },
        response: { status: 200, headers: { 'Content-Type': 'application/json' }, jsonBody: savedReview },
      }),
    ])
    await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
    await expect(page).toHaveURL(`${reviewUrl}/review-123/select-rating`)
    const creation = await getMatchingRequests({ method: 'POST', url: reviewApiUrl })
    expect(creation.body.requests).toHaveLength(1)
    expect(JSON.parse(creation.body.requests[0].body)).toEqual({
      prisonId: prisoner.prisonId,
      answers: { reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW', evidenceSources: [{ source: 'PNC' }] },
    })
    await csraApi.stubGetCurrentRating(prisoner.prisonerNumber, {
      finalRating: 'HIGH_GENERAL',
      inProgress: { reviewId: 'review-123', type: 'CSRA_REVIEW' },
    })
    await expect(page.locator('.govuk-inset-text strong')).toHaveText('High risk – general')
    await expect(page.getByRole('radio')).toHaveCount(3)
    await expect(page.getByText('Cannot share with anyone.', { exact: true })).toBeVisible()
    await expect(page.getByText('Can share with specific people.', { exact: true })).toBeVisible()
    await expect(
      page.getByText(
        "The prisoner's risk rating should only be reduced from high to standard with clear evidence and multidisciplinary team agreement.",
        { exact: true },
      ),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page.locator('#selectedRating-error')).toContainText('Select a CSRA rating')
    await page.getByRole('link', { name: 'Back', exact: true }).click()
    await expect(page).toHaveURL(`${reviewUrl}/review-123/evidence`)
    await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
    await expect(other).not.toBeChecked()
    await page.goto(`${reviewUrl}/review-123/select-rating`)
    await page.getByRole('radio', { name: 'Standard risk', exact: true }).check()
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await expect(page).toHaveURL(`${reviewUrl}/review-123/confirm-rating/STANDARD`)
    await expect(page.getByRole('heading', { name: 'Confirm CSRA rating', exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Back', exact: true }).click()
    await expect(page.getByRole('radio', { name: 'Standard risk', exact: true })).toBeChecked()
    await expect(page.locator('.govuk-inset-text strong')).toHaveText('High risk – general')
    await page.getByRole('link', { name: 'Cancel', exact: true }).click()
    await expect(page).toHaveURL(overviewUrl)
    await expect(page.getByRole('heading', { name: 'Review in progress', exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Continue review', exact: true }).click()
    await expect(page).toHaveURL(`${reviewUrl}/review-123/evidence`)
    await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
  })
})
