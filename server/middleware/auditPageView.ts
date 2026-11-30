import type { AuditService, PageViewEventDetails } from '@ministryofjustice/hmpps-audit-client'
import type { Request, RequestHandler } from 'express'

import logger from '../../logger'

type RenderCallback = (err: Error, html: string) => void
type ResRender = (view: string, options?: object, callback?: RenderCallback) => void

type AuditPageViewEvent = 'VIEW_CSRA_PAGE_ATTEMPT' | 'VIEW_CSRA_PAGE_SUCCESS'

/**
 * Requests that are not page views. The prisoner photo is a proxy embedded in the prisoner banner on
 * every prisoner page, so auditing it would double-count each of those pages.
 */
const notPageViews = [/^\/prisoner\/[^/]+\/image(?:\?.*)?$/]

/** Prisoner numbers are always the second path segment of prisoner pages */
const prisonerNumberInPath = /^\/prisoner\/([A-Za-z]\d{4}[A-Za-z]{2})(?:[/?]|$)/

/** HMPPS Audit rejects subject ids longer than this */
const maxSubjectIdLength = 80

/**
 * Audits page views to HMPPS Audit.
 *
 * Emits VIEW_CSRA_PAGE_ATTEMPT once the response closes – covering redirects, errors and requests
 * refused downstream by the authorisation middleware or a route's caseload checks – and
 * VIEW_CSRA_PAGE_SUCCESS when a page renders successfully.
 *
 * The event names are service-specific (VIEW_<SERVICE>_PAGE_*), as HMPPS Audit asked.
 *
 * Mount after authentication but before authorisation, so that refused requests are still recorded
 * as attempts. Health checks, static resources and the sign-in routes are mounted earlier in app.ts
 * so never reach here.
 */
export default function auditPageView(auditService: Pick<AuditService, 'logAuditEvent'>): RequestHandler {
  return (req, res, next) => {
    const who = res.locals.user?.username
    if (!who || notPageViews.some(pattern => pattern.test(req.originalUrl))) {
      next()
      return
    }

    const auditEvent: PageViewEventDetails = {
      who,
      correlationId: req.id,
      details: { pageUrl: req.originalUrl },
      ...subjectOfRequest(req),
    }

    res.prependOnceListener('close', () => {
      logPageView(auditService, auditEvent, 'VIEW_CSRA_PAGE_ATTEMPT')
    })

    const resRender = res.render as ResRender
    res.render = ((view: string, options?: object | RenderCallback, callback?: RenderCallback) => {
      // callers that handle the rendered html themselves are not sending a page, so are not audited
      if (typeof options === 'function' || callback) {
        resRender.call(res, view, options as object, callback)
        return
      }
      resRender.call(res, view, options, (err: Error, html: string) => {
        if (err) {
          next(err)
          return
        }
        // send the page first: auditing must never delay or break rendering
        res.send(html)
        // error and forbidden pages are rendered too, but are not successful page views
        if (res.statusCode < 400) {
          logPageView(auditService, auditEvent, 'VIEW_CSRA_PAGE_SUCCESS')
        }
      })
    }) as typeof res.render

    next()
  }
}

function subjectOfRequest(req: Request): Pick<PageViewEventDetails, 'subjectType' | 'subjectId'> {
  const prisonerNumber = req.originalUrl.match(prisonerNumberInPath)?.[1]
  if (prisonerNumber) {
    return { subjectType: 'PRISONER_ID', subjectId: prisonerNumber.toUpperCase() }
  }
  const searchTerm = typeof req.query?.q === 'string' ? req.query.q.trim() : undefined
  if (searchTerm) {
    return { subjectType: 'SEARCH_TERM', subjectId: searchTerm.substring(0, maxSubjectIdLength) }
  }
  return { subjectType: 'NOT_APPLICABLE' }
}

function logPageView(
  auditService: Pick<AuditService, 'logAuditEvent'>,
  auditEvent: PageViewEventDetails,
  what: AuditPageViewEvent,
): void {
  // auditing must not be able to break page rendering, so never throw
  auditService.logAuditEvent({ ...auditEvent, what }, { throwOnError: false, logOnError: true }).catch(error => {
    logger.error(error, 'Failed to audit page view')
  })
}
