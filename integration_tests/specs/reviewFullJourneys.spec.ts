import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import type { CsraReviewAnswers, CsraReviewReason } from '../../server/data/csraApiTypes'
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
const api = '/csra-api/csra-review/prisoner/A1234BC'
const reviewApi = `${api}/review/review-123`

const [type3, type4] = [
  {
    type: 3,
    reason: 'NEW_OR_ADDITIONAL_INFORMATION' as CsraReviewReason,
    reasonText: 'New or additional information',
    questions: [
      ['murder-and-assisting-suicide', 'offenceMurderManslaughter', 'offenceAssistingSuicide'],
      ['sexual-assault', 'offenceSexualAssault'],
      ['repeated-violence', 'offenceRepeatedViolence'],
      ['prejudice', 'offencePrejudiceMotivated'],
      ['healthcare-3', 'healthcareIncreasedRisk'],
      ['special-hospital-or-secure-unit', 'secureHospitalInpatient'],
      ['personality-disorder', 'personalityDisorder'],
      ['other-indicators-3', 'otherHighRiskIndicators'],
    ],
  },
  {
    type: 4,
    reason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING' as CsraReviewReason,
    reasonText: 'Recent change in behaviour or thinking',
    questions: [
      ['serious-harm', 'wantsToHarmOrKill'],
      ['strange-or-unusual-behaviour', 'strangeOrUnusualBehaviour'],
      ['paranoid-behaviour', 'clinicalParanoidBehaviour'],
      ['increased-risk-and-vulnerability', 'likelyToHarmCellmate', 'significantlyVulnerable'],
      ['violence-towards-staff-or-prisoners', 'offenceRepeatedViolence'],
      ['requests-to-change-cell', 'frequentCellChangeRequests'],
      ['other-indicators-3', 'otherHighRiskIndicators'],
    ],
  },
]

async function setup(page: Page, journey: typeof type3, route: 'straight-to-final' | 'interim-then-final') {
  const interim = route === 'interim-then-final'
  await login(page, {
    roles: ['ROLE_CSRA__REVIEW_EDIT', 'ROLE_CSRA__ASSESSMENT_EDIT'],
    activeCaseLoad: { caseLoadId: 'MDI', description: prisoner.prisonName },
  })
  await Promise.all([
    csraApi.stubGetInfo(['MDI']),
    prisonerSearchApi.stubGetPrisoner(prisoner),
    prisonApi.stubGetPrisonerImage(prisoner.prisonerNumber),
    manageUsersApi.stubGetUserCaseloads(['MDI']),
  ])
  const scenarioName = `Full review ${randomUUID()}`
  const rating = journey.type === 3 ? 'HIGH_GENERAL' : 'STANDARD'
  const interimAnswers: CsraReviewAnswers = { reviewReason: journey.reason, evidenceSources: [], mdtReviewed: false }
  const initialAnswers: CsraReviewAnswers = {
    reviewReason: journey.reason,
    evidenceSources: [{ source: 'PNC' }],
    mdtReviewed: true,
  }
  const operations = [
    ...(interim ? [['evidence']] : []),
    journey.questions[0],
    ['evidence'],
    journey.questions[0],
    ...journey.questions.slice(1),
  ]
  let answers: CsraReviewAnswers = interim ? interimAnswers : initialAnswers
  let version = 1
  const response = (jsonBody: object) => ({
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    jsonBody,
  })
  const current = {
    prisonerNumber: prisoner.prisonerNumber,
    status: 'COMPLETE',
    finalRating: 'HIGH_SPECIFIC',
    provisional: false,
    ratingStage: 'FINAL',
    assessmentType: 'ASSESSMENT',
    riskTo: [],
    vulnerabilities: [],
    stages: [],
  }
  const inProgress = { type: 'CSRA_REVIEW', reviewId: 'review-123' }
  const during = interim
    ? {
        ...current,
        status: 'PROVISIONAL',
        finalRating: null,
        provisionalRating: 'HIGH_GENERAL',
        provisional: true,
        ratingStage: 'INTERIM',
        assessmentType: 'REVIEW',
        nextReviewDate: '2099-04-01',
        inProgress,
      }
    : { ...current, inProgress }
  const completed = {
    ...current,
    finalRating: rating,
    assessmentType: 'REVIEW',
    reviewId: 'review-123',
    assessmentComment: 'Final review outcome',
    finalDate: '2026-12-11',
    prisonName: prisoner.prisonName,
    nextReviewDate: rating === 'STANDARD' ? null : '2099-05-17',
    inProgress: null,
  }

  await stubFor({
    scenarioName,
    requiredScenarioState: 'Started',
    request: { method: 'GET', url: `${api}/current-rating` },
    response: response(current),
  })
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Started',
    newScenarioState: interim ? 'Awaiting interim' : 'Saved 0',
    request: { method: 'POST', url: `${api}/review` },
    response: response({ reviewId: 'review-123' }),
  })
  if (interim) {
    await stubFor({
      scenarioName,
      requiredScenarioState: 'Awaiting interim',
      newScenarioState: 'Saved 0',
      request: { method: 'PUT', url: `${reviewApi}/interim` },
      response: response(during),
    })
  }

  /* eslint-disable no-await-in-loop -- WireMock scenario mappings are registered in journey order. */
  for (let index = 0; index <= operations.length; index += 1) {
    const state = `Saved ${index}`
    const savedReview = {
      reviewId: 'review-123',
      prisonerNumber: prisoner.prisonerNumber,
      prisonId: 'MDI',
      status: 'IN_PROGRESS',
      interimResult: interim ? 'HIGH_GENERAL' : null,
      finalResult: null,
      stages: [
        ...(interim ? [{ stage: 'INTERIM', version: 1, answers: interimAnswers }] : []),
        ...(!interim || index > 0 ? [{ stage: 'FINAL', version, answers }] : []),
      ],
    }
    await stubFor({
      scenarioName,
      requiredScenarioState: state,
      request: { method: 'GET', url: reviewApi },
      response: response(savedReview),
    })
    await stubFor({
      scenarioName,
      requiredScenarioState: state,
      request: { method: 'GET', url: `${api}/current-rating` },
      response: response(during),
    })
    if (index < operations.length) {
      await stubFor({
        scenarioName,
        requiredScenarioState: state,
        newScenarioState: `Saved ${index + 1}`,
        request: { method: 'PUT', url: `${reviewApi}/answers` },
        response: response(savedReview),
      })
      const [path, ...fields] = operations[index]
      answers = { ...answers, reviewReason: journey.reason, mdtReviewed: true }
      if (path === 'evidence') answers.evidenceSources = [{ source: 'PNC' }]
      for (const field of fields) {
        const yes = journey.type === 3 && field === 'offenceMurderManslaughter'
        answers[field] = yes
        if (yes) answers[`${field}Detail`] = 'Evidence of serious assault'
      }
      if (!interim || index > 0) version += 1
    }
  }
  /* eslint-enable no-await-in-loop */
  await stubFor({
    scenarioName,
    requiredScenarioState: `Saved ${operations.length}`,
    newScenarioState: 'Completed',
    request: { method: 'PUT', url: `${reviewApi}/final` },
    response: response(completed),
  })
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Completed',
    request: { method: 'GET', url: `${api}/current-rating` },
    response: response(completed),
  })
  await stubFor({
    scenarioName,
    requiredScenarioState: 'Completed',
    request: { method: 'GET', url: reviewApi },
    response: response({
      prisonerNumber: prisoner.prisonerNumber,
      status: 'COMPLETE',
      interimResult: interim ? 'HIGH_GENERAL' : null,
      finalResult: rating,
      stages: [{ stage: 'FINAL', version, answers, mdtChairName: 'Sue Carter' }],
    }),
  })
}

async function startReview(page: Page, reason: string, mdtReviewed: 'Yes' | 'No') {
  await page.goto(overview)
  await page.getByRole('link', { name: 'Start review', exact: true }).click()
  await page.getByRole('radio', { name: reason, exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('radio', { name: mdtReviewed, exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
}

async function confirmInterimRating(page: Page) {
  await page.getByRole('button', { name: 'Continue with interim rating' }).click()
  await page.getByLabel('Interim rating reason').fill('Immediate concern')
  await page.getByLabel('Review date').fill('1/4/2099')
  await page.getByRole('button', { name: 'Confirm interim rating' }).click()
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page.getByText('High risk – general (interim)', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cancel review', exact: true })).toHaveCount(0)
}

async function answerQuestion(page: Page, path: string, answers: Record<string, 'YES' | 'NO'>) {
  await expect(page).toHaveURL(`${base}/${path}`)
  for (const [field, answer] of Object.entries(answers)) {
    // eslint-disable-next-line no-await-in-loop
    await page.locator(`input[name="${field}"][value="${answer}"]`).check()
    if (answer === 'YES') {
      // eslint-disable-next-line no-await-in-loop
      await page.locator(`#${field}Detail`).fill('Evidence of serious assault')
    }
  }
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
}

async function answerType3FirstPage(page: Page) {
  await answerQuestion(page, 'murder-and-assisting-suicide', {
    offenceMurderManslaughter: 'YES',
    offenceAssistingSuicide: 'NO',
  })
}

async function expectFinalSubmission(expected: Record<string, unknown>) {
  const creation = await getMatchingRequests({ method: 'POST', url: `${api}/review` })
  expect(creation.body.requests).toHaveLength(1)
  const final = await getMatchingRequests({ method: 'PUT', url: `${reviewApi}/final` })
  expect(final.body.requests).toHaveLength(1)
  const answers = JSON.parse(final.body.requests[0].body)
  expect(answers).toMatchObject({ mdtReviewed: true, evidenceSources: [{ source: 'PNC' }], ...expected })
  return answers
}

async function expectOnlyFinalReviewInHistory(page: Page, rating: 'HIGH_GENERAL' | 'STANDARD') {
  await csraApi.stubGetDetailedRating(prisoner.prisonerNumber, 'review-123', {
    assessmentType: 'REVIEW',
    finalRating: rating,
    provisionalRating: 'HIGH_GENERAL',
    assessmentComment: 'Final review outcome',
    provisionalAssessmentComment: 'Immediate concern',
    stages: [
      { stage: 'FINAL', prisonId: 'MDI', version: 1, offenceEvidence: [], riskTo: [], vulnerabilities: [] },
      { stage: 'PROVISIONAL', prisonId: 'MDI', version: 1, offenceEvidence: [], riskTo: [], vulnerabilities: [] },
    ],
  })
  await page.getByRole('link', { name: 'View full review', exact: true }).click()
  await expect(page.getByText('Immediate concern')).toHaveCount(0)
  await expect(page.getByRole('tab', { name: 'Provisional assessment' })).toHaveCount(0)
  await csraApi.stubGetCsraHistory(prisoner.prisonerNumber, {
    summary: {
      totalCsras: 1,
      highCount: rating === 'HIGH_GENERAL' ? 1 : 0,
      standardCount: rating === 'STANDARD' ? 1 : 0,
      firstAssessmentDate: '2026-12-11',
      lastAssessmentDate: '2026-12-11',
      lastHighDate: rating === 'HIGH_GENERAL' ? '2026-12-11' : null,
      ratings: [rating],
      establishments: [{ prisonId: 'MDI', prisonName: prisoner.prisonName }],
    },
    content: [
      {
        id: 'review-123',
        type: 'CSRA_REVIEW',
        assessmentType: 'REVIEW',
        rating,
        reviewComment: 'Final review outcome',
        recordedDate: '2026-12-11',
        finalRating: rating,
        finalReviewComment: 'Final review outcome',
        finalRecordedDate: '2026-12-11',
        finalPrisonId: 'MDI',
        finalPrisonName: prisoner.prisonName,
        provisionalRating: 'HIGH_GENERAL',
        provisionalReviewComment: 'Immediate concern',
        provisionalRecordedDate: '2026-12-10',
        provisionalPrisonId: 'MDI',
        provisionalPrisonName: prisoner.prisonName,
        interimReviewer: null,
        closureReason: null,
        riskTo: [],
        vulnerabilities: [],
        prisonId: 'MDI',
        prisonName: prisoner.prisonName,
      },
    ],
    totalElements: 1,
    totalPages: 1,
  })
  await page.goto(`${overview}/history`)
  await expect(page.getByTestId('csra-history-entry')).toHaveCount(1)
  await expect(page.getByTestId('csra-history-entry')).toContainText('Final review outcome')
  await expect(page.getByTestId('csra-history-entry')).not.toContainText('Immediate concern')
  await expect(page.getByTestId('csra-history-entry')).not.toContainText('interim')
}

const type3FinalAnswers = {
  reviewReason: 'NEW_OR_ADDITIONAL_INFORMATION',
  rating: 'HIGH_GENERAL',
  nextReviewDate: '2099-05-17',
  offenceMurderManslaughter: true,
  offenceMurderManslaughterDetail: 'Evidence of serious assault',
  offenceAssistingSuicide: false,
  offenceSexualAssault: false,
  offenceRepeatedViolence: false,
  offencePrejudiceMotivated: false,
  healthcareIncreasedRisk: false,
  secureHospitalInpatient: false,
  personalityDisorder: false,
  otherHighRiskIndicators: false,
}

const type4FinalAnswers = {
  reviewReason: 'RECENT_CHANGE_IN_BEHAVIOUR_OR_THINKING',
  rating: 'STANDARD',
  wantsToHarmOrKill: false,
  strangeOrUnusualBehaviour: false,
  clinicalParanoidBehaviour: false,
  likelyToHarmCellmate: false,
  significantlyVulnerable: false,
  offenceRepeatedViolence: false,
  frequentCellChangeRequests: false,
  otherHighRiskIndicators: false,
}

test.afterEach(resetStubs)

test('type 3: complete a review straight to a final rating', async ({ page }) => {
  await setup(page, type3, 'straight-to-final')
  await startReview(page, 'New or additional information', 'Yes')

  await expect(page).toHaveURL(`${overview}/review/evidence`)
  await page.getByRole('checkbox', { name: 'PNC', exact: true }).check()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await answerType3FirstPage(page)

  await page.getByRole('link', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await expect(page.locator('input[name="offenceMurderManslaughter"][value="YES"]')).toBeChecked()

  await answerType3FirstPage(page)
  await answerQuestion(page, 'sexual-assault', { offenceSexualAssault: 'NO' })
  await answerQuestion(page, 'repeated-violence', { offenceRepeatedViolence: 'NO' })
  await answerQuestion(page, 'prejudice', { offencePrejudiceMotivated: 'NO' })
  await answerQuestion(page, 'healthcare-3', { healthcareIncreasedRisk: 'NO' })
  await answerQuestion(page, 'special-hospital-or-secure-unit', { secureHospitalInpatient: 'NO' })
  await answerQuestion(page, 'personality-disorder', { personalityDisorder: 'NO' })
  await answerQuestion(page, 'other-indicators-3', { otherHighRiskIndicators: 'NO' })

  await expect(page).toHaveURL(`${base}/check-answers`)
  await expect(page.getByTestId('review-questions').locator('.govuk-summary-list__row')).toHaveCount(9)
  await expect(page.getByTestId('review-questions')).toContainText('Evidence of serious assault')
  await page.getByRole('button', { name: 'Continue to rating' }).click()
  await expect(page.getByText('The rating must be high risk – general', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Continue with high risk – general' }).click()
  await page.getByLabel('Review comment', { exact: true }).fill('Final review outcome')
  await page.getByLabel('Name of multidisciplinary meeting chair').fill('Sue Carter')
  await page.getByLabel('Review date', { exact: true }).fill('17/5/2099')
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()

  await expect(page).toHaveURL(overview)
  await expect(page.locator('.govuk-notification-banner--success')).toContainText('CSRA rating confirmed')
  await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
  await expect(page.locator('#csra-review-due-date-section')).toContainText('17 May 2099')
  await expectFinalSubmission(type3FinalAnswers)
})

test('type 3: continue an interim review to a final rating', async ({ page }) => {
  await setup(page, type3, 'interim-then-final')
  await startReview(page, 'New or additional information', 'No')
  await confirmInterimRating(page)

  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await page.getByRole('checkbox', { name: 'PNC', exact: true }).check()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await answerType3FirstPage(page)

  await page.getByRole('link', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await expect(page.getByText('High risk – general (interim)', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cancel review', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await expect(page.locator('input[name="offenceMurderManslaughter"][value="YES"]')).toBeChecked()

  await answerType3FirstPage(page)
  await answerQuestion(page, 'sexual-assault', { offenceSexualAssault: 'NO' })
  await answerQuestion(page, 'repeated-violence', { offenceRepeatedViolence: 'NO' })
  await answerQuestion(page, 'prejudice', { offencePrejudiceMotivated: 'NO' })
  await answerQuestion(page, 'healthcare-3', { healthcareIncreasedRisk: 'NO' })
  await answerQuestion(page, 'special-hospital-or-secure-unit', { secureHospitalInpatient: 'NO' })
  await answerQuestion(page, 'personality-disorder', { personalityDisorder: 'NO' })
  await answerQuestion(page, 'other-indicators-3', { otherHighRiskIndicators: 'NO' })

  await expect(page).toHaveURL(`${base}/check-answers`)
  await expect(page.getByTestId('review-questions').locator('.govuk-summary-list__row')).toHaveCount(9)
  await expect(page.getByTestId('review-questions')).toContainText('Evidence of serious assault')
  await page.getByRole('button', { name: 'Continue to rating' }).click()
  await expect(page.getByText('The rating must be high risk – general', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Continue with high risk – general' }).click()
  await page.getByLabel('Review comment', { exact: true }).fill('Final review outcome')
  await page.getByLabel('Name of multidisciplinary meeting chair').fill('Sue Carter')
  await page.getByLabel('Review date', { exact: true }).fill('17/5/2099')
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()

  await expect(page).toHaveURL(overview)
  await expect(page.locator('.govuk-notification-banner--success')).toContainText('CSRA rating confirmed')
  await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
  await expect(page.locator('#csra-review-due-date-section')).toContainText('17 May 2099')
  await expectFinalSubmission(type3FinalAnswers)
  await expectOnlyFinalReviewInHistory(page, 'HIGH_GENERAL')
})

test('type 4: complete a review straight to a final rating', async ({ page }) => {
  await setup(page, type4, 'straight-to-final')
  await startReview(page, 'Recent change in behaviour or thinking', 'Yes')

  await expect(page).toHaveURL(`${overview}/review/evidence`)
  await page.getByRole('checkbox', { name: 'PNC', exact: true }).check()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await answerQuestion(page, 'serious-harm', { wantsToHarmOrKill: 'NO' })

  await page.getByRole('link', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await expect(page.locator('input[name="wantsToHarmOrKill"][value="NO"]')).toBeChecked()

  await answerQuestion(page, 'serious-harm', { wantsToHarmOrKill: 'NO' })
  await answerQuestion(page, 'strange-or-unusual-behaviour', { strangeOrUnusualBehaviour: 'NO' })
  await answerQuestion(page, 'paranoid-behaviour', { clinicalParanoidBehaviour: 'NO' })
  await answerQuestion(page, 'increased-risk-and-vulnerability', {
    likelyToHarmCellmate: 'NO',
    significantlyVulnerable: 'NO',
  })
  await answerQuestion(page, 'violence-towards-staff-or-prisoners', { offenceRepeatedViolence: 'NO' })
  await answerQuestion(page, 'requests-to-change-cell', { frequentCellChangeRequests: 'NO' })
  await answerQuestion(page, 'other-indicators-3', { otherHighRiskIndicators: 'NO' })

  await expect(page).toHaveURL(`${base}/check-answers`)
  await expect(page.getByTestId('review-questions').locator('.govuk-summary-list__row')).toHaveCount(8)
  await page.getByRole('button', { name: 'Continue to rating' }).click()
  await page.getByRole('radio', { name: 'Standard risk', exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByLabel('Review comment', { exact: true }).fill('Final review outcome')
  await page.getByLabel('Name of multidisciplinary meeting chair').fill('Sue Carter')
  await expect(page.getByLabel('Review date', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()

  await expect(page).toHaveURL(overview)
  await expect(page.locator('.govuk-notification-banner--success')).toContainText('CSRA rating confirmed')
  await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
  await expect(page.locator('#csra-review-due-date-section')).toHaveCount(0)
  const answers = await expectFinalSubmission(type4FinalAnswers)
  expect(answers).not.toHaveProperty('nextReviewDate')
})

test('type 4: continue an interim review to a final rating', async ({ page }) => {
  await setup(page, type4, 'interim-then-final')
  await startReview(page, 'Recent change in behaviour or thinking', 'No')
  await confirmInterimRating(page)

  await csraApi.stubGetReviewsInProgress('MDI', {
    content: [
      {
        reviewId: 'review-123',
        prisonerNumber: prisoner.prisonerNumber,
        firstName: 'John',
        lastName: 'Smith',
        startedOn: '2026-12-11',
        startedBy: 'SCARTER',
        cancellable: false,
      },
    ],
    totalResults: 1,
  })
  await manageUsersApi.stubGetUserDetails('SCARTER', 'Sue Carter')
  await page.goto('/reviews-in-progress')
  await expect(page.getByRole('link', { name: 'Cancel review', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence?referrer=reviews-in-progress`)
  await page.goto(overview)
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await page.getByRole('checkbox', { name: 'PNC', exact: true }).check()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await answerQuestion(page, 'serious-harm', { wantsToHarmOrKill: 'NO' })

  await page.getByRole('link', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(overview)
  await expect(page.getByText('High risk – general (interim)', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cancel review', exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Continue review', exact: true }).click()
  await expect(page).toHaveURL(`${base}/evidence`)
  await expect(page.getByRole('checkbox', { name: 'PNC', exact: true })).toBeChecked()
  await page.getByRole('button', { name: 'Save and continue', exact: true }).click()
  await expect(page.locator('input[name="wantsToHarmOrKill"][value="NO"]')).toBeChecked()

  await answerQuestion(page, 'serious-harm', { wantsToHarmOrKill: 'NO' })
  await answerQuestion(page, 'strange-or-unusual-behaviour', { strangeOrUnusualBehaviour: 'NO' })
  await answerQuestion(page, 'paranoid-behaviour', { clinicalParanoidBehaviour: 'NO' })
  await answerQuestion(page, 'increased-risk-and-vulnerability', {
    likelyToHarmCellmate: 'NO',
    significantlyVulnerable: 'NO',
  })
  await answerQuestion(page, 'violence-towards-staff-or-prisoners', { offenceRepeatedViolence: 'NO' })
  await answerQuestion(page, 'requests-to-change-cell', { frequentCellChangeRequests: 'NO' })
  await answerQuestion(page, 'other-indicators-3', { otherHighRiskIndicators: 'NO' })

  await expect(page).toHaveURL(`${base}/check-answers`)
  await expect(page.getByTestId('review-questions').locator('.govuk-summary-list__row')).toHaveCount(8)
  await page.getByRole('button', { name: 'Continue to rating' }).click()
  await page.getByRole('radio', { name: 'Standard risk', exact: true }).check()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByLabel('Review comment', { exact: true }).fill('Final review outcome')
  await page.getByLabel('Name of multidisciplinary meeting chair').fill('Sue Carter')
  await expect(page.getByLabel('Review date', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Confirm rating', exact: true }).click()

  await expect(page).toHaveURL(overview)
  await expect(page.locator('.govuk-notification-banner--success')).toContainText('CSRA rating confirmed')
  await expect(page.getByRole('link', { name: 'Continue review', exact: true })).toHaveCount(0)
  await expect(page.locator('#csra-review-due-date-section')).toHaveCount(0)
  const answers = await expectFinalSubmission(type4FinalAnswers)
  expect(answers).not.toHaveProperty('nextReviewDate')
  await expectOnlyFinalReviewInHistory(page, 'STANDARD')
})
