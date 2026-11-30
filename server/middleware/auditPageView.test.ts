import express from 'express'
import request from 'supertest'

import { AuditService } from '@ministryofjustice/hmpps-audit-client'

import auditPageView from './auditPageView'

jest.mock('@ministryofjustice/hmpps-audit-client')

let auditService: jest.Mocked<AuditService>

const renderedHtml = '<html lang="en">page</html>'

/**
 * Minimal app mirroring app.ts’ ordering: user first, then the audit middleware, then routes.
 *
 * `res.render` is stubbed *before* the audit middleware so that the middleware wraps the stub,
 * exactly as it wraps the real nunjucks renderer in the running app.
 */
function appWithAuditing({
  username = 'user1',
  renderFails = false,
}: { username?: string | null; renderFails?: boolean } = {}): express.Express {
  const app = express()

  app.use((req, res, next) => {
    req.id = 'request123'
    res.locals.user = username ? ({ username } as Express.Locals['user']) : undefined
    res.render = ((_view: string, _options?: object, callback?: (err: Error, html: string) => void) => {
      const error = renderFails ? new Error('render failed') : null
      if (callback) {
        callback(error, renderedHtml)
      } else if (error) {
        next(error)
      } else {
        res.send(renderedHtml)
      }
    }) as typeof res.render
    next()
  })

  app.get('/{*any}', auditPageView(auditService))

  app.get('/', (_req, res) => res.render('pages/index'))
  app.get('/prisoner/:prisonerNumber', (_req, res) => res.render('pages/prisonerCsra'))
  app.get('/prisoner/:prisonerNumber/image', (_req, res) => res.send('image'))
  app.get('/admin/prisons', (_req, res) => res.render('pages/admin/prisons'))
  app.get('/forbidden', (_req, res) => res.status(403).render('pages/errors/403'))
  app.get('/redirects', (_req, res) => res.redirect('/'))
  app.get('/rendered-for-someone-else', (_req, res) => {
    res.render('pages/fragment', {}, (_err: Error, html: string) => res.send(`wrapped ${html}`))
  })
  app.post('/', (_req, res) => res.render('pages/index'))

  app.use((_error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).render('pages/errors/generic')
  })

  return app
}

const prisonerPage = '/prisoner/A1234BC'

/** audit events logged, in the order the audit service saw them */
function loggedEvents() {
  return auditService.logAuditEvent.mock.calls.map(([event]) => event.what)
}

/** the subject of the first audit event logged */
function loggedSubject() {
  const [[event]] = auditService.logAuditEvent.mock.calls
  return { subjectType: event.subjectType, subjectId: event.subjectId }
}

beforeEach(() => {
  auditService = new AuditService(null) as jest.Mocked<AuditService>
  auditService.logAuditEvent.mockResolvedValue(undefined)
})

describe('auditPageView', () => {
  it('logs a page view and an access attempt when a page renders', async () => {
    await request(appWithAuditing()).get(prisonerPage).expect(200).expect(renderedHtml)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_SUCCESS', 'VIEW_CSRA_PAGE_ATTEMPT'])
  })

  it('passes the username, correlation id, subject and page url, and nothing else, to the audit service', async () => {
    await request(appWithAuditing()).get(`${prisonerPage}?referrer=due-for-review`).expect(200)

    expect(auditService.logAuditEvent).toHaveBeenCalledWith(
      {
        what: 'VIEW_CSRA_PAGE_SUCCESS',
        who: 'user1',
        correlationId: 'request123',
        subjectType: 'PRISONER_ID',
        subjectId: 'A1234BC',
        details: { pageUrl: `${prisonerPage}?referrer=due-for-review` },
      },
      { throwOnError: false, logOnError: true },
    )
  })

  it('logs the root page', async () => {
    await request(appWithAuditing()).get('/').expect(200)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_SUCCESS', 'VIEW_CSRA_PAGE_ATTEMPT'])
    expect(loggedSubject()).toEqual({ subjectType: 'NOT_APPLICABLE', subjectId: undefined })
  })

  it('records a search term as the subject, cut to the length HMPPS Audit accepts', async () => {
    const longSearch = 'x'.repeat(100)

    await request(appWithAuditing()).get(`/admin/prisons?q=${longSearch}`).expect(200)

    expect(loggedSubject()).toEqual({ subjectType: 'SEARCH_TERM', subjectId: 'x'.repeat(80) })
  })

  it('does not audit the prisoner photo, which every prisoner page requests', async () => {
    await request(appWithAuditing()).get(`${prisonerPage}/image`).expect(200)

    expect(auditService.logAuditEvent).not.toHaveBeenCalled()
  })

  it('logs only an attempt when a request does not render a page', async () => {
    await request(appWithAuditing()).get('/no-such-page').expect(404)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_ATTEMPT'])
  })

  it('logs only an attempt when a request is redirected', async () => {
    await request(appWithAuditing()).get('/redirects').expect(302)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_ATTEMPT'])
  })

  it('logs only an attempt when a forbidden page is rendered', async () => {
    await request(appWithAuditing()).get('/forbidden').expect(403)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_ATTEMPT'])
  })

  it('does not audit when there is no signed-in user', async () => {
    await request(appWithAuditing({ username: null }))
      .get(prisonerPage)
      .expect(200)

    expect(auditService.logAuditEvent).not.toHaveBeenCalled()
  })

  it('does not audit form submissions', async () => {
    await request(appWithAuditing()).post('/').expect(200)

    expect(auditService.logAuditEvent).not.toHaveBeenCalled()
  })

  it('leaves renders with their own callback alone, auditing only the attempt', async () => {
    await request(appWithAuditing()).get('/rendered-for-someone-else').expect(200).expect(`wrapped ${renderedHtml}`)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_ATTEMPT'])
  })

  it('still serves the page when auditing fails', async () => {
    auditService.logAuditEvent.mockRejectedValue(new Error('SQS is down'))

    await request(appWithAuditing()).get(prisonerPage).expect(200).expect(renderedHtml)
  })

  it('passes render errors to the error handler and does not log a page view', async () => {
    await request(appWithAuditing({ renderFails: true }))
      .get(prisonerPage)
      .expect(500)

    expect(loggedEvents()).toEqual(['VIEW_CSRA_PAGE_ATTEMPT'])
  })
})
