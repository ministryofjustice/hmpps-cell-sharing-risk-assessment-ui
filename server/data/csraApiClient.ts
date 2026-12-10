import type { AuthenticationClient } from '@ministryofjustice/hmpps-auth-clients'
import config from '../config'
import BaseApiClient from './baseApiClient'
import { RedisClient } from './redisClient'
import type {
  CsraAssessmentsInProgress,
  AgencyStatus,
  CsraDetailedRating,
  CsraHighRiskDueForReview,
  CsraHighRiskDueForReviewQuery,
  CsraHistoryQuery,
  CsraPrisonPrisonerList,
  CsraPrisonPrisonersQuery,
  CsraPrisonRatingSummary,
  CsraRecentArrivals,
  CsraRecentArrivalsQuery,
  CsraReviewDetail,
  CsraReviewHistory,
  CsraReviewsInProgress,
  CsraAssessment,
  CsraAssessmentStageAnswers,
  CsraAssessmentStageRequest,
  CsraAssessmentFinalStageRequest,
  CsraReviewStarted,
  CsraReview,
  CsraReviewAnswers,
  CsraReviewInterimStageRequest,
  CsraReviewStageRequest,
} from './csraApiTypes'

export default class CsraApiClient extends BaseApiClient {
  constructor(redisClient: RedisClient, authenticationClient: AuthenticationClient) {
    super('CsraAPI', redisClient, config.apis.csraApi, authenticationClient)
  }

  /**
   * Get a prisoner's current CSRA rating.
   *
   * Called with a system (client-credentials) token stamped with the acting username, as the CSRA API
   * grants the ROLE_CSRA_REVIEW__R role to the system client. This endpoint never 404s: when the
   * prisoner has no assessment it returns a rating with `status: 'NO_RATING'`.
   */
  getCurrentCsraRating = this.apiCall<CsraDetailedRating, { prisonerNumber: string }>({
    path: '/csra-review/prisoner/:prisonerNumber/current-rating',
    requestType: 'get',
    options: { asSystem: true },
  })

  getCsraReview = this.apiCall<CsraReviewDetail, { assessmentId: string }>({
    path: '/csra-review/:assessmentId',
    requestType: 'get',
    options: { asSystem: true },
  })

  getDetailedRating = this.apiCall<CsraDetailedRating, { id: string }>({
    path: '/csra-review/:id/detailed-rating',
    requestType: 'get',
    options: { asSystem: true },
  })

  /**
   * Get a prison's in-progress initial assessments, split by whether a provisional rating exists.
   * Called `asSystem` (see getCurrentCsraRating).
   */
  getAssessmentsInProgress = this.apiCall<CsraAssessmentsInProgress, { prisonId: string }>({
    path: '/csra-review/prison/:prisonId/assessments-in-progress',
    requestType: 'get',
    options: { asSystem: true },
  })

  /**
   * Get a prison's in-progress CSRA reviews: reviews started but not yet completed.
   * Called `asSystem` (see getCurrentCsraRating).
   */
  getReviewsInProgress = this.apiCall<CsraReviewsInProgress, { prisonId: string }>({
    path: '/csra-review/prison/:prisonId/reviews-in-progress',
    requestType: 'get',
    options: { asSystem: true },
  })

  /**
   * Get a page of a prisoner's CSRA history (newest first) plus whole-history summary counts.
   *
   * Called `asSystem` (see getCurrentCsraRating). Filters (`ratings`, `fromDate`, `toDate`) and paging
   * (`page`, `size`) are passed as query params; the API returns an empty list with zeroed counts when
   * the prisoner has no history.
   */
  getCsraHistory = this.apiCall<CsraReviewHistory, { prisonerNumber: string } & CsraHistoryQuery>({
    path: '/csra-review/prisoner/:prisonerNumber/history',
    requestType: 'get',
    queryParams: ['page', 'size', 'ratings', 'establishments', 'fromDate', 'toDate'],
    options: { asSystem: true },
  })

  /**
   * Get the high-risk prisoners in a prison who have a scheduled next review date.
   * Called `asSystem` (see getCurrentCsraRating).
   */
  getHighRiskDueForReview = this.apiCall<
    CsraHighRiskDueForReview,
    { prisonId: string } & CsraHighRiskDueForReviewQuery
  >({
    path: '/csra-review/prison/:prisonId/high-risk-due-for-review',
    requestType: 'get',
    queryParams: ['ratingTypes', 'reviewDateFrom', 'reviewDateTo', 'sort', 'direction'],
    options: { asSystem: true },
  })

  /**
   * Get a paged, filterable, sortable list of everyone currently in the prison with their current
   * CSRA rating. Called `asSystem` (see getCurrentCsraRating).
   */
  getPrisonPrisoners = this.apiCall<CsraPrisonPrisonerList, { prisonId: string } & CsraPrisonPrisonersQuery>({
    path: '/csra-review/prison/:prisonId/prisoners',
    requestType: 'get',
    queryParams: ['page', 'size', 'sort', 'direction', 'ratings', 'assessmentTypes', 'fromDate', 'toDate'],
    options: { asSystem: true },
  })

  /**
   * Get prisoners who recently arrived at a prison and are still in the establishment.
   * Arrivals come from prison-api movements; anyone no longer in the establishment is excluded via the
   * prisoner-search roll. One row per prisoner (their most recent arrival). Called `asSystem`.
   */
  getRecentArrivals = this.apiCall<CsraRecentArrivals, { prisonId: string } & CsraRecentArrivalsQuery>({
    path: '/csra-review/prison/:prisonId/recent-arrivals',
    requestType: 'get',
    queryParams: ['days', 'arrivalTypes'],
    options: { asSystem: true },
  })

  /**
   * Get CSRA rating counts for a prison's current roll (the homepage tile counts).
   * Called `asSystem` (see getCurrentCsraRating).
   */
  getRatingSummary = this.apiCall<CsraPrisonRatingSummary, { prisonId: string }>({
    path: '/csra-review/prison/:prisonId/rating-summary',
    requestType: 'get',
    options: { asSystem: true },
  })

  /**
   * List every prison with whether the CSRA service is switched on, for the rollout admin console.
   * Called `asSystem` (see getCurrentCsraRating); the system client must hold ROLE_PRISONER_CSRA__ADMIN.
   */
  getAllAgencies = this.apiCall<AgencyStatus[], Record<string, never>>({
    path: '/active-agencies/all',
    requestType: 'get',
    options: { asSystem: true },
  })

  /**
   * Switch the CSRA service on or off in DPS for a prison. Idempotent. Called `asSystem`; the system
   * client must hold ROLE_PRISONER_CSRA__ADMIN.
   */
  setAgencyActive = this.apiCall<AgencyStatus, { agencyId: string }, { active: boolean }>({
    path: '/active-agencies/:agencyId',
    requestType: 'put',
    options: { asSystem: true },
  })

  /**
   * The ids of the prisons the CSRA service is switched on for, from the public `/info` endpoint's
   * `activeAgencies` array.
   *
   * Called **unauthenticated** (no token): `/info` is public and this sits on the ordinary read path,
   * so we avoid needing the privileged admin token here. Written directly rather than through
   * `apiCall`, which always attaches a token. Returns `[]` when the key is absent (e.g. an older API
   * deploy) so callers degrade safely to "no prison switched on".
   */
  async getActiveAgencyIds(): Promise<string[]> {
    const info = await this.get<{ activeAgencies?: string[] }>({ path: '/info' })
    return info?.activeAgencies ?? []
  }

  startCsraAssessment = this.apiCall<{ assessmentId: string }, { prisonerNumber: string }, { prisonId: string }>({
    path: '/csra-review/prisoner/:prisonerNumber/assessment',
    requestType: 'post',
    options: { asSystem: true },
  })

  startCsraReview = this.apiCall<
    CsraReviewStarted,
    { prisonerNumber: string },
    { prisonId: string; answers?: CsraReviewAnswers }
  >({
    path: '/csra-review/prisoner/:prisonerNumber/review',
    requestType: 'post',
    options: { asSystem: true },
  })

  getReviewForEditing = this.apiCall<CsraReview, { prisonerNumber: string; reviewId: string }>({
    path: '/csra-review/prisoner/:prisonerNumber/review/:reviewId',
    requestType: 'get',
    options: { asSystem: true },
  })

  updateReviewAnswers = this.apiCall<
    CsraReview,
    { prisonerNumber: string; reviewId: string },
    { prisonId: string; version: number; answers: CsraReviewAnswers }
  >({
    path: '/csra-review/prisoner/:prisonerNumber/review/:reviewId/answers',
    requestType: 'put',
    options: { asSystem: true },
  })

  submitInterimReviewRating = this.apiCall<
    CsraDetailedRating,
    { prisonerNumber: string; reviewId: string },
    CsraReviewInterimStageRequest
  >({
    path: '/csra-review/prisoner/:prisonerNumber/review/:reviewId/interim',
    requestType: 'put',
    options: { asSystem: true },
  })

  submitFinalReview = this.apiCall<
    CsraDetailedRating,
    { prisonerNumber: string; reviewId: string },
    CsraReviewStageRequest
  >({
    path: '/csra-review/prisoner/:prisonerNumber/review/:reviewId/final',
    requestType: 'put',
    options: { asSystem: true },
  })

  getCsraAssessment = this.apiCall<CsraAssessment, { prisonerNumber: string; assessmentId: string }>({
    path: '/csra-review/prisoner/:prisonerNumber/assessment/:assessmentId',
    requestType: 'get',
    options: { asSystem: true },
  })

  cancelCsraReview = this.apiCall<
    CsraDetailedRating,
    { prisonerNumber: string; reviewId: string },
    { prisonId: string }
  >({
    path: '/csra-review/prisoner/:prisonerNumber/review/:reviewId/cancel',
    requestType: 'post',
    options: { asSystem: true },
  })

  /**
   * Cancel an unrated initial assessment. Repeating a successful cancellation succeeds again, so a
   * double-submit is safe. 409s once a rating has been submitted or a prisoner movement closed it.
   */
  cancelCsraAssessment = this.apiCall<
    CsraDetailedRating,
    { prisonerNumber: string; assessmentId: string },
    { prisonId: string }
  >({
    path: '/csra-review/prisoner/:prisonerNumber/assessment/:assessmentId/cancel',
    requestType: 'post',
    options: { asSystem: true },
  })

  updateCsraAssessment = this.apiCall<
    CsraAssessment,
    { prisonerNumber: string; assessmentId: string; stage: 'PROVISIONAL' | 'FINAL' },
    Partial<CsraAssessmentStageAnswers>
  >({
    path: '/csra-review/prisoner/:prisonerNumber/assessment/:assessmentId/stage/:stage/answers',
    requestType: 'put',
    options: { asSystem: true },
  })

  submitProvisionalRating = this.apiCall<
    object,
    { prisonerNumber: string; assessmentId: string },
    CsraAssessmentStageRequest
  >({
    path: '/csra-review/prisoner/:prisonerNumber/assessment/:assessmentId/provisional',
    requestType: 'put',
    options: { asSystem: true },
  })

  submitFinalRating = this.apiCall<
    object,
    { prisonerNumber: string; assessmentId: string },
    CsraAssessmentFinalStageRequest
  >({
    path: '/csra-review/prisoner/:prisonerNumber/assessment/:assessmentId/final',
    requestType: 'put',
    options: { asSystem: true },
  })
}
