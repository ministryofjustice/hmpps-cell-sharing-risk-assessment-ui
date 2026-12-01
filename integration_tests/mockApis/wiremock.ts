import superagent, { SuperAgentRequest, Response } from 'superagent'

const url = `${process.env.WIREMOCK_URL || 'http://localhost:9091'}/__admin`

const stubFor = (mapping: Record<string, unknown>): SuperAgentRequest =>
  superagent.post(`${url}/mappings`).send(mapping)

const getMatchingRequests = (body: string | object) => superagent.post(`${url}/requests/find`).send(body)

const resetStubs = (): Promise<Array<Response>> =>
  Promise.all([superagent.delete(`${url}/mappings`), superagent.delete(`${url}/requests`)])

/** The HMPPS Audit queue: the audit client posts SendMessage to the root of AUDIT_SQS_QUEUE_URL */
const stubAuditSqs = (): SuperAgentRequest =>
  stubFor({
    request: { method: 'POST', url: '/' },
    response: { status: 200, headers: { 'Content-Type': 'text/xml' }, body: '{}' },
  })

/** An audit message as sent to the queue, less the time and correlation id, which vary per run */
export interface SentAuditEvent {
  what: string
  who: string
  service: string
  subjectType?: string
  subjectId?: string
  details?: { pageUrl?: string }
}

/**
 * Audit events sent to the stubbed queue for one page address, sorted by name so the order they
 * arrived in does not matter.
 *
 * The app sends them after the page – the access attempt only once the response has closed – so this
 * waits for `expectedCount` of them to arrive before returning.
 */
const getSentAuditEvents = async (pageUrl: string, expectedCount = 0): Promise<SentAuditEvent[]> => {
  const readSentEvents = async (): Promise<SentAuditEvent[]> => {
    const { body } = await getMatchingRequests({ method: 'POST', url: '/' })
    return (body.requests as { body?: string }[])
      .filter((request): request is { body: string } => Boolean(request.body?.includes('MessageBody')))
      .map(request => {
        const event = JSON.parse(JSON.parse(request.body).MessageBody)
        delete event.correlationId
        delete event.when
        return { ...event, details: event.details ? JSON.parse(event.details) : undefined }
      })
      .filter((event: SentAuditEvent) => event.details?.pageUrl === pageUrl)
      .sort((a: SentAuditEvent, b: SentAuditEvent) => a.what.localeCompare(b.what))
  }

  const waitForEvents = async (attemptsLeft: number): Promise<SentAuditEvent[]> => {
    const events = await readSentEvents()
    if (events.length >= expectedCount || attemptsLeft <= 0) {
      return events
    }
    await new Promise(resolve => {
      setTimeout(resolve, 50)
    })
    return waitForEvents(attemptsLeft - 1)
  }

  return waitForEvents(100)
}

export { stubFor, getMatchingRequests, resetStubs, stubAuditSqs, getSentAuditEvents }
