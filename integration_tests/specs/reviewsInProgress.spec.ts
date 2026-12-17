import { expect, test } from '@playwright/test'
import csraApi from '../mockApis/csraApi'
import manageUsersApi from '../mockApis/manageUsersApi'
import { getMatchingRequests } from '../mockApis/wiremock'
import { login, resetStubs } from '../testUtils'

test.describe('Reviews in progress', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  test('renders reviews in progress and resolves staff display names from Manage Users', async ({ page }) => {
    await login(page, {
      activeCaseLoad: { caseLoadId: 'LEI', description: 'Leeds (HMP)' },
      roles: ['ROLE_CSRA__REVIEW_EDIT'],
    })
    await csraApi.stubGetInfo(['LEI'])
    await csraApi.stubGetReviewsInProgress('LEI')
    await manageUsersApi.stubGetUserDetails('SCARTER', 'Sue Carter')

    await page.goto('/reviews-in-progress')

    await expect(page.getByRole('heading', { level: 1, name: 'Reviews in progress' })).toBeVisible()
    await expect(page.getByText('Prisoners who have a cell sharing risk review in progress.')).toBeVisible()

    const table = page.locator('.csra-reviews-in-progress-table')
    await expect(table.locator('tbody tr')).toHaveCount(1)
    await expect(table).toContainText('Kettleby, Simon')
    await expect(table).toContainText('A9354JF')
    await expect(table).toContainText('Sue Carter on Friday 3 July 2026')
    await expect(table).toContainText('Continue review')
    await expect(table.getByRole('link', { name: 'Cancel review' })).toHaveAttribute(
      'href',
      '/prisoner/A9354JF/review/de91dfa7-821f-4552-a427-bf2f32eafeb0/confirm-cancellation?from=reviews-in-progress&referrer=reviews-in-progress',
    )
    const continueAction = table.getByRole('link', { name: 'Continue review' })
    const cancelAction = table.getByRole('link', { name: 'Cancel review' })
    await expect(continueAction).toHaveClass(/govuk-button/)
    await expect(cancelAction).toHaveClass(/govuk-link/)
    await expect(cancelAction).not.toHaveClass(/govuk-button/)
    const continueBox = await continueAction.boundingBox()
    const cancelBox = await cancelAction.boundingBox()
    expect(continueBox).not.toBeNull()
    expect(cancelBox).not.toBeNull()
    expect(
      Math.abs(continueBox!.y + continueBox!.height / 2 - (cancelBox!.y + cancelBox!.height / 2)),
    ).toBeLessThanOrEqual(1)
    expect(cancelBox!.x).toBeGreaterThan(continueBox!.x + continueBox!.width)
  })

  test('does not show a cancel action for reviews with an interim rating', async ({ page }) => {
    await login(page, {
      activeCaseLoad: { caseLoadId: 'LEI', description: 'Leeds (HMP)' },
      roles: ['ROLE_CSRA__REVIEW_EDIT'],
    })
    await csraApi.stubGetInfo(['LEI'])
    await csraApi.stubGetReviewsInProgress('LEI', {
      content: [
        {
          reviewId: 'regular-review',
          prisonerNumber: 'A9354JF',
          firstName: 'Simon',
          lastName: 'Kettleby',
          startedOn: '2026-07-03',
          startedBy: 'SCARTER',
          cancellable: true,
        },
        {
          reviewId: 'interim-review',
          prisonerNumber: 'A7647NR',
          firstName: 'Gareth',
          lastName: 'Winrow',
          startedOn: '2026-07-06',
          startedBy: 'SCARTER',
          cancellable: false,
        },
      ],
      totalResults: 2,
    })
    await manageUsersApi.stubGetUserDetails('SCARTER', 'Sue Carter')

    await page.goto('/reviews-in-progress')

    const rows = page.locator('.csra-reviews-in-progress-table tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).getByRole('link', { name: 'Cancel review' })).toBeVisible()
    await expect(rows.nth(1).getByRole('link', { name: 'Cancel review' })).toHaveCount(0)
    await expect(rows.nth(1).getByRole('link', { name: 'Continue review' })).toBeVisible()
    const { body } = await getMatchingRequests({
      method: 'GET',
      urlPathPattern: '/csra-api/csra-review/prisoner/.*/review/.*',
    })
    expect(body.requests).toHaveLength(0)
  })

  test('does not show continue/cancel review actions when user does not have the role', async ({ page }) => {
    await login(page, { activeCaseLoad: { caseLoadId: 'LEI', description: 'Leeds (HMP)' }, roles: [] })
    await csraApi.stubGetInfo(['LEI'])
    await csraApi.stubGetReviewsInProgress('LEI')
    await manageUsersApi.stubGetUserDetails('SCARTER', 'Sue Carter')

    await page.goto('/reviews-in-progress')

    const table = page.locator('.csra-reviews-in-progress-table')
    await expect(table).not.toContainText('Continue review')
    await expect(table).not.toContainText('Cancel review')
  })

  test('does not show continue/cancel review actions when the prison is not active', async ({ page }) => {
    await login(page, {
      activeCaseLoad: { caseLoadId: 'LEI', description: 'Leeds (HMP)' },
      roles: ['ROLE_CSRA__REVIEW_EDIT'],
    })
    await csraApi.stubGetInfo([])
    await csraApi.stubGetReviewsInProgress('LEI')
    await manageUsersApi.stubGetUserDetails('SCARTER', 'Sue Carter')

    await page.goto('/reviews-in-progress')

    const table = page.locator('.csra-reviews-in-progress-table')
    await expect(table).not.toContainText('Continue review')
    await expect(table).not.toContainText('Cancel review')
  })

  test('renders empty state when there are no reviews in progress', async ({ page }) => {
    await login(page, { activeCaseLoad: { caseLoadId: 'LEI', description: 'Leeds (HMP)' } })
    await csraApi.stubGetReviewsInProgress('LEI', { content: [], totalResults: 0 })

    await page.goto('/reviews-in-progress')

    await expect(page.getByRole('heading', { level: 1, name: 'Reviews in progress' })).toBeVisible()
    await expect(page.getByText('There are no prisoners with a review in progress.')).toBeVisible()
    await expect(page.getByText('Prisoners who have a cell sharing risk review in progress.')).not.toBeVisible()
  })
})
