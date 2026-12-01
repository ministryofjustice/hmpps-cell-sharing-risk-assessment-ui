import { AuditService, type SubjectType } from '@ministryofjustice/hmpps-audit-client'

/** Auditable admin actions (as opposed to page views, which the auditPageView middleware records). */
export enum AdminAction {
  SET_PRISON_ACTIVE = 'SET_PRISON_ACTIVE',
  SET_NOMIS_APPROVAL_STEP = 'SET_NOMIS_APPROVAL_STEP',
}

/** The library's subject types, plus PRISON_ID for the admin actions, which are about a prison. */
export type CsraSubjectType = SubjectType | 'PRISON_ID'

export default AuditService
