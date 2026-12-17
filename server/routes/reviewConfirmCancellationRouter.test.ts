import request from 'supertest'
import { appWithAllRoutes, flashProvider, user } from './testutils/appSetup'
import { Role } from '../utils/roles'
import { CsraReview } from '../data/csraApiTypes'

const prisoner = { prisonerNumber: 'A1234BC', firstName: 'JOHN', lastName: 'SMITH', prisonId: 'LEI' }
const overview = '/prisoner/A1234BC'
const url = `${overview}/review/review-123/confirm-cancellation`
const review: CsraReview = {
  reviewId: 'review-123',
  prisonerNumber: prisoner.prisonerNumber,
  prisonId: 'LEI',
  status: 'IN_PROGRESS',
  interimResult: null,
  finalResult: null,
  stages: [
    {
      stage: 'FINAL',
      version: 1,
      answers: {
        reviewReason: 'SHORT_TERM_HIGH_RISK_REVIEW',
        evidenceSources: [{ source: 'OTHER', details: '<script>unsafe</script>' }],
      },
    },
  ],
}

describe('review cancellation', () => {
  const csraService = { getReviewForEditing: jest.fn(), cancelCsraReview: jest.fn() }
  const services = {
    csraService,
    prisonerSearchService: { getPrisoner: jest.fn().mockResolvedValue(prisoner) },
    manageUsersService: { getUserCaseloads: jest.fn().mockResolvedValue({ caseloads: [{ id: 'LEI' }] }) },
    activeAgenciesService: { isPrisonActive: jest.fn().mockResolvedValue(true) },
  }
  const app = (roles = [Role.CSRA__REVIEW_EDIT], activeCaseloadId: string = 'LEI') =>
    appWithAllRoutes({
      services: services as never,
      userSupplier: () => ({ ...user, userRoles: roles }),
      activeCaseloadId,
    })

  beforeEach(() => {
    jest.clearAllMocks()
    csraService.getReviewForEditing.mockResolvedValue(review)
    csraService.cancelCsraReview.mockResolvedValue({})
    flashProvider.mockReturnValue([])
  })

  it.each(['get', 'post'] as const)('does not allow %s cancellation after an interim rating', async method => {
    csraService.getReviewForEditing.mockResolvedValue({ ...review, interimResult: 'HIGH_GENERAL' })
    await request(app())[method](url).send({ confirmCancel: 'yes' }).expect(409)
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it('shows an incomplete review summary without Change links and a confirmation form', async () => {
    const page = await request(app()).get(`${url}?referrer=reviews-in-progress`).expect(200)
    expect(page.text).toContain('Confirm cancellation')
    expect(page.text).toContain('Short term high risk review')
    expect(page.text).toContain('&lt;script&gt;unsafe&lt;/script&gt;')
    expect(page.text).not.toContain('returnTo=check-answers')
    expect(page.text).toContain('Are you sure you want to cancel this review?')
    expect(page.text).toContain('name="_csrf"')
    expect(page.text).toContain(`href="${overview}?referrer=reviews-in-progress"`)
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it.each(['get', 'post'] as const)('returns Back to the reviews worklist from a direct link on %s', async method => {
    const page = await request(app())
      [method](`${url}?from=reviews-in-progress&referrer=reviews-in-progress`)
      .type('form')
      .send({})
      .expect(200)
    expect(page.text).toContain('href="/reviews-in-progress" class="govuk-back-link"')
    expect(page.text).toContain(`href="${overview}?referrer=reviews-in-progress"`)
  })

  it('keeps Back to the overview when reached from the overview with a worklist referrer', async () => {
    const page = await request(app()).get(`${url}?referrer=reviews-in-progress`).expect(200)
    expect(page.text).toContain(`href="${overview}?referrer=reviews-in-progress" class="govuk-back-link"`)
  })

  it('distinguishes unanswered questions from saved Yes and No answers in an incomplete scheduled review', async () => {
    csraService.getReviewForEditing.mockResolvedValue({
      ...review,
      stages: [
        {
          ...review.stages[0],
          answers: {
            ...review.stages[0].answers,
            reviewReason: 'SCHEDULED_LONG_TERM_HIGH_RISK_REVIEW',
            offenceMurderManslaughter: true,
            offenceMurderManslaughterDetail: 'Recorded evidence',
            offenceAssistingSuicide: false,
            offenceSexualAssault: null,
          },
        },
      ],
    })
    const page = await request(app()).get(url).expect(200)
    const questionRows = page.text.split('data-qa="review-questions"')[1].split('</dl>')[0]
    const values = [...questionRows.matchAll(/<dd class="govuk-summary-list__value">\s*([^<]+?)\s*<\/dd>/g)].map(
      match => match[1].trim(),
    )
    expect(values).toEqual(['Yes – Recorded evidence', 'No', ...Array(9).fill('Not answered')])
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it.each([undefined, 'invalid', ['yes', 'no']])('rejects an invalid confirmation %s', async confirmCancel => {
    const page = await request(app()).post(url).type('form').send({ confirmCancel }).expect(200)
    expect(page.text).toContain('govuk-error-summary')
    expect(page.text).toContain('Select yes if you want to cancel this review')
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it('returns to the overview without cancelling when No is selected', async () => {
    await request(app())
      .post(`${url}?referrer=reviews-in-progress`)
      .type('form')
      .send({ confirmCancel: 'no' })
      .expect(302)
      .expect('Location', `${overview}?referrer=reviews-in-progress`)
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it('cancels the review at the active caseload and opens the cancelled page without a review ID', async () => {
    await request(app())
      .post(`${url}?referrer=reviews-in-progress`)
      .type('form')
      .send({ confirmCancel: 'yes' })
      .expect(302)
      .expect('Location', `${overview}/review/cancelled?referrer=reviews-in-progress`)
    expect(csraService.cancelCsraReview).toHaveBeenCalledWith(
      user.username,
      prisoner.prisonerNumber,
      review.reviewId,
      'LEI',
    )
  })

  it('shows the cancelled page and Finish link without loading review data', async () => {
    csraService.getReviewForEditing.mockRejectedValue(new Error('Review data is unavailable'))
    const page = await request(app()).get(`${overview}/review/cancelled?referrer=reviews-in-progress`).expect(200)
    expect(page.text).toContain('Review cancelled')
    expect(page.text).toContain('You have cancelled a cell sharing risk review for John Smith')
    expect(page.text).toContain('You can start a new review for this prisoner if required.')
    expect(page.text).toMatch(/href="\/prisoner\/A1234BC\?referrer=reviews-in-progress"[^>]*data-qa="finish-button"/)
    expect(csraService.getReviewForEditing).not.toHaveBeenCalled()
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it('rejects cancellation without an active caseload', async () => {
    await request(app([Role.CSRA__REVIEW_EDIT], ''))
      .post(url)
      .type('form')
      .send({ confirmCancel: 'yes' })
      .expect(302)
      .expect('Location', overview)
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it('requires review permission on the cancelled page', async () => {
    await request(app([])).get(`${overview}/review/cancelled`).expect(302).expect('Location', '/sign-out')
  })

  it.each(['get', 'post'] as const)('requires review permission on %s', async method => {
    await request(app([]))[method](url).expect(302).expect('Location', '/sign-out')
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it.each([
    [null, 404],
    [{ ...review, prisonerNumber: 'B1234CD' }, 404],
    [{ ...review, status: 'CLOSED' }, 409],
    [{ ...review, finalResult: 'STANDARD' }, 409],
  ])('does not cancel an unavailable review %#', async (saved, status) => {
    csraService.getReviewForEditing.mockResolvedValue(saved)
    await request(app()).post(url).type('form').send({ confirmCancel: 'yes' }).expect(status)
    expect(csraService.cancelCsraReview).not.toHaveBeenCalled()
  })

  it.each([404, 409, 500])('surfaces cancellation API errors: %s', async status => {
    csraService.cancelCsraReview.mockRejectedValueOnce({ responseStatus: status, data: { errorCode: 'REVIEW_CLOSED' } })
    await request(app()).post(url).type('form').send({ confirmCancel: 'yes' }).expect(status)
  })
})
