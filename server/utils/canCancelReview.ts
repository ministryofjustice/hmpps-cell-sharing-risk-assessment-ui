import type { CsraReview } from '../data/csraApiTypes'

export default function canCancelReview(review: Pick<CsraReview, 'reviewId' | 'interimResult'>): boolean {
  if (review.interimResult === undefined) {
    throw new Error(`Missing interim result for CSRA review ${review.reviewId}`)
  }
  return review.interimResult === null
}
