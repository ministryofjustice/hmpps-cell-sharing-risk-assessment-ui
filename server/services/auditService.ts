import { AuditService, type SubjectType } from '@ministryofjustice/hmpps-audit-client'

/**
 * Pages audited by name from their controllers. The auditPageView middleware now audits every page, so
 * these per-controller events and this list are removed in the next change (MAPA-375).
 */
export enum Page {
  INDEX = 'INDEX',
  PRISONER_CSRA = 'PRISONER_CSRA',
  PRISONER_CSRA_ASSESSMENT_CANCELLED = 'PRISONER_CSRA_ASSESSMENT_CANCELLED',
  PRISONER_CSRA_CANCEL_ASSESSMENT = 'PRISONER_CSRA_CANCEL_ASSESSMENT',
  PRISONER_CSRA_CHECK_ANSWERS = 'PRISONER_CSRA_CHECK_ANSWERS',
  PRISONER_CSRA_CONFIRM_RATING = 'PRISONER_CSRA_CONFIRM_RATING',
  PRISONER_CSRA_HISTORY = 'PRISONER_CSRA_HISTORY',
  PRISONER_CSRA_REVIEW = 'PRISONER_CSRA_REVIEW',
  PRISONER_CSRA_REVIEW_PROVISIONAL = 'PRISONER_CSRA_REVIEW_PROVISIONAL',
  PRISONER_CSRA_SELECT_RATING = 'PRISONER_CSRA_SELECT_RATING',
  PRISONER_CSRA_QUESTION = 'PRISONER_CSRA_QUESTION',
  PRISONER_CSRA_TASK_LIST = 'PRISONER_CSRA_TASK_LIST',
  PRISONER_CSRA_VIEW = 'PRISONER_CSRA_VIEW',
  PRISONER_CSRA_WARRANTS = 'PRISONER_CSRA_WARRANTS',
  DUE_FOR_REVIEW = 'DUE_FOR_REVIEW',
  ALL_PRISONERS = 'ALL_PRISONERS',
  ADMIN_PRISONS = 'ADMIN_PRISONS',
  RATING_CONFIRMED = 'RATING_CONFIRMED',
  RECENT_ARRIVALS = 'RECENT_ARRIVALS',
  ASSESSMENTS_IN_PROGRESS = 'ASSESSMENTS_IN_PROGRESS',
  REVIEWS_IN_PROGRESS = 'REVIEWS_IN_PROGRESS',
}

/** Auditable admin actions (as opposed to page views), recorded via logAuditEvent. */
export enum AdminAction {
  SET_PRISON_ACTIVE = 'SET_PRISON_ACTIVE',
  SET_NOMIS_APPROVAL_STEP = 'SET_NOMIS_APPROVAL_STEP',
}

/**
 * The library's subject types, plus PRISON_ID for the admin actions, which are about a prison.
 * ASSESSMENT_ID and PRISONER_NUMBER are used only by the per-controller page events, and go with them.
 */
export type CsraSubjectType = SubjectType | 'PRISON_ID' | 'ASSESSMENT_ID' | 'PRISONER_NUMBER'

export type CsraAuditService = AuditService<Page, CsraSubjectType>

export default AuditService
