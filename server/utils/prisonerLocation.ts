import type { Prisoner } from '../data/prisonerSearchApiTypes'

// prisoner-search prisonId values for prisoners who are not currently in an establishment.
export const RELEASED = 'OUT'
export const IN_TRANSIT = 'TRN'

export const isInTransit = ({ prisonId }: Prisoner): boolean => prisonId === IN_TRANSIT

/**
 * The prison whose staff can work on the prisoner's CSRA: the one they are in or, while they are in
 * transit, the one they left. It stays with the sending prison until the prisoner is admitted elsewhere.
 * A released prisoner's `OUT` is returned unchanged, so check for that first where it matters.
 */
export const responsiblePrisonId = ({ prisonId, lastPrisonId }: Prisoner): string | undefined =>
  prisonId === IN_TRANSIT ? lastPrisonId : prisonId
