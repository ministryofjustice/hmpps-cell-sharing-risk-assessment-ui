# Application flows

## Reviews

### Rating confirmation

Reviews use shared confirmation pages for High risk – general, High risk – specific and Standard risk.
The selected rating is kept in the session until confirmation; cancelling does not save confirmation fields.
Confirmation submits the saved review reason and evidence alongside the comment, meeting chair, applicable
risk groups and future review date to `PUT /csra-review/prisoner/:prisonerNumber/review/:reviewId/final`.
The confirmation button disables itself after the first click to prevent accidental double submissions.
The overview then shows the completed review and a one-time success banner.

### Cancellation

Reviewers can cancel an in-progress review from the overview. The confirmation page shows
the saved answers without Change links; selecting Yes submits
`POST /csra-review/prisoner/:prisonerNumber/review/:reviewId/cancel` with the active prison ID.
Selecting No or Cancel leaves the review unchanged.
After confirmation, `/prisoner/:prisonerNumber/review/cancelled` shows the cancellation result
without loading the review; Finish returns to the prisoner's overview.
