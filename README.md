# hmpps-cell-sharing-risk-assessment-ui

[![Ministry of Justice Repository Compliance Badge](https://github-community.service.justice.gov.uk/repository-standards/api/hmpps-cell-sharing-risk-assessment-ui/badge?style=flat)](https://github-community.service.justice.gov.uk/repository-standards/hmpps-cell-sharing-risk-assessment-ui)
[![Docker Repository on ghcr](https://img.shields.io/badge/ghcr.io-repository-2496ED.svg?logo=docker)](https://ghcr.io/ministryofjustice/hmpps-cell-sharing-risk-assessment-ui)

Template github repo used for new Typescript based projects.

## Review rating confirmation

Reviews use shared confirmation pages for High risk – general, High risk – specific and Standard risk.
The selected rating is kept in the session until confirmation; cancelling does not save confirmation fields.
Confirmation submits the saved review reason and evidence alongside the comment, meeting chair, applicable
risk groups and future review date to `PUT /csra-review/prisoner/:prisonerNumber/review/:reviewId/final`.
The confirmation button disables itself after the first click to prevent accidental double submissions.
The overview then shows the completed review and a one-time success banner.

# Instructions

If this is a HMPPS project then the creation of new services is automated and cloning/forking this repository is not required.

Documentation to create new services is located [here](https://tech-docs.hmpps.service.justice.gov.uk/creating-new-services/).

This project is community managed by the mojdt `#typescript` slack channel.
Please raise any questions or queries there. Contributions welcome!

Our security policy is located [here](https://github.com/ministryofjustice/hmpps-cell-sharing-risk-assessment-ui/security/policy).

More information about the template project including features can be
found [here](https://dsdmoj.atlassian.net/wiki/spaces/NDSS/pages/3488677932/Typescript+template+project).

## Creating a Cloud Platform namespace

When deploying to a new namespace, you may wish to use the
[templates project namespace](https://github.com/ministryofjustice/cloud-platform-environments/tree/main/namespaces/live.cloud-platform.service.justice.gov.uk/hmpps-templates-dev)
as the basis for your new namespace. This namespace contains both the kotlin and typescript template projects, which
is the usual way that projects are setup. This namespace includes an AWS elasticache setup - which is required by this
template project.

Copy this folder and update all the existing namespace references. If you only need the typescript configuration then
remove all kotlin references. Submit a PR to the Cloud Platform team in #ask-cloud-platform. Further instructions from
the Cloud Platform team can be found in
the [Cloud Platform User Guide](https://user-guide.cloud-platform.service.justice.gov.uk/#cloud-platform-user-guide)

## Customising the new project

As part of the automation to create the new service, various parts of the codebase will be updated to reflect it's specific name.

## Oauth2 Credentials

The template project is set up to run with two sets of credentials, each one support a different oauth2 flows.
These need to be requested from the auth team by filling in
this [template](https://dsdmoj.atlassian.net/browse/HAAR-140) and raising on their slack channel.

### Auth Code flow

These are used to allow authenticated users to access the application. After the user is redirected from auth back to
the application, the typescript app will use the returned auth code to request a JWT token for that user containing the
user's roles. The JWT token will be verified and then stored in the user's session.

These credentials are configured using the following env variables:

- AUTH_CODE_CLIENT_ID
- AUTH_CODE_CLIENT_SECRET

### Client Credentials flow

These are used by the application to request tokens to make calls to APIs. These are system accounts that will have
their own sets of roles.

Most API calls that occur as part of the request/response cycle will be on behalf of a user.
To make a call on behalf of a user, a username should be passed when requesting a system token. The username will then
become part of the JWT and can be used downstream for auditing purposes.

These tokens are cached until expiration.

These credentials are configured using the following env variables:

- CLIENT_CREDS_CLIENT_ID
- CLIENT_CREDS_CLIENT_SECRET

### Dependencies

### HMPPS Auth

To allow authenticated users to access your application you need to point it to a running instance of `hmpps-auth`.
By default the application is configured to run against an instance running in docker that can be started
via `docker-compose`.

**NB:** It's common for developers to run against the instance of auth running in the development/T3 environment for
local development.
Most APIs don't have images with cached data that you can run with docker: setting up realistic stubbed data in sync
across a variety of services is very difficult.

### REDIS

When deployed to an environment with multiple pods we run applications with an instance of REDIS/Elasticache to provide
a distributed cache of sessions.
The template app is, by default, configured not to use REDIS when running locally.

## Running the app via docker-compose

The easiest way to run the app is to use docker compose to create the service and all dependencies.

`docker compose pull`

`docker compose --profile include-frontend up`

### Running the app for development

Assessment pages use `Cache-Control: private, no-store`. Browsers can still restore these
pages from their back/forward cache, so a persisted `pageshow` event triggers a reload
to recheck the assessment state on the server. This prevents a cached confirmation form
remaining usable after final submission; ordinary navigation does not trigger a reload.

When starting the final (day 2) assessment, provisional answers are copied. If all evidence
sources were checked and the evidence sources and offences section was complete, that
section retains its answers and is already marked complete. Otherwise, it remains
unanswered in the final stage until each applicable question page is saved again.
Unsaved questions are pre-populated from the provisional assessment, including offence
evidence sources and details; saved final answers take precedence. Other sections retain
their copied answers.

Provisionally rated assessments also include a read-only "Review provisional assessment"
task for CSRA Assessors. Playback and remaining tasks use the recorded provisional answers,
while rating metadata comes from `GET /csra-review/{id}/detailed-rating` and the completing
user's name from Manage Users. Save and return writes `provisionalReviewed` to the FINAL
stage alongside its existing answers: null/unanswered is Not yet started, false is
Incomplete, and true is Complete. A final rating remains locked until this review and
all other assessment sections are complete. Back and Cancel do not save.

To start the main services excluding the example typescript template app:

`docker compose up`

The assessment task list's "View Book a secure move" evidence link opens
`BASM_URL/csra?agency=<active DPS caseload ID>` in a new tab, leaving CSRA open.
BaSM resolves the establishment and redirects to today's Incoming Moves. BaSM
also owns authentication and displays its access-denied page for users without
access; CSRA does not infer BaSM permissions from CSRA roles.

When no warrants are available, direct access to an assessment's warrants URL redirects
to its task list. The standalone warrants URL redirects to the prisoner's CSRA page.
Warrants display and sort by hearing date, with date added as a tie-breaker. Both dates
sort newest first by default, or oldest first when Earliest is selected.

Create an environment file by copying `.env.example` -> `.env`
Environment variables set in here will be available when running `start:dev`

Install dependencies using `npm install`, ensuring you are using `node v24`

Note: Using `nvm` (or [fnm](https://github.com/Schniz/fnm)), run `nvm install --latest-npm` within the repository folder
to use the correct version of node, and the latest version of npm. This matches the `engines` config in `package.json`
and the github pipeline build config.

And then, to build the assets and start the app with esbuild:

`npm run start:dev`

### Running the frontend locally against the dockerised dependencies

This is the recommended dev/debug workflow: run hmpps-auth, the CSRA API, Postgres and
LocalStack in Docker, and run the frontend on the host so you get hot reload and can attach
a debugger.

1. Start the dependencies (everything except the app):

   `docker compose up`

   The dockerised `hmpps-auth` is seeded with the CSRA OAuth clients via the flyway migration
   in `local-stack/auth-seed/` (mounted at `/seed`), so no auth changes are needed at runtime.

2. Create your local env file and install dependencies (Node 24 — see `.nvmrc`):

   `cp .env.local.example .env.local`

   `npm ci`

3. Build assets and run the frontend on the host:

   `npm run start:local`

The app is served at http://localhost:3000, talks to auth at http://localhost:8080/auth and
to the CSRA API at http://localhost:8090.

#### Stubbed supporting services

Several backing services are stubbed by WireMock containers (seed data under `local-stack/`),
so the prisoner CSRA pages render end-to-end. The stubs serve both the frontend and the
dockerised CSRA API, which calls out to prisoner-search, prison-api and prison-register.
Edit the JSON under each service's `mappings` / `__files` and restart that service to change
the sample data.

| Service | Port | Stub of | Endpoints |
| --- | --- | --- | --- |
| `prisoner-search` | 8083 | hmpps-prisoner-search | `GET /prisoner/{prisonerNumber}` (response-templated, so any number works), `GET /prisoner-search/prison/{prisonId}` and `POST /prisoner-search/prisoner-numbers` (the 5-prisoner `MDI` roll the API counts), `GET /health/ping` |
| `manage-users-api` | 8084 | hmpps-manage-users-api | `GET /users/me/caseloads` (seeded caseload `MDI`, matching the prisoner stub so the access guard allows any prisoner), `GET /users/{username}` (sample assessor name), `GET /health/ping` |
| `component-api` | 8085 | DPS frontend-components | `GET /components` (shared header/footer), `GET /ping` |
| `prison-api` | 8086 | prison-api | `GET /api/bookings/offenderNo/{prisonerNumber}/image/data` (the prisoner photo), `GET /api/movements/{prisonId}/in` (recent arrivals, dated relative to today), `GET /health/ping` |
| `prison-register` | 8087 | prison-register | `GET /prisons` (prison id → name reference data), `GET /health/ping` |
| `court-data-api` | 8088 | court-data-ingestion-api | `GET /court-hearings/prisoner/{prisonerNumber}` (sample hearings and documents for any prisoner), `GET /health/ping` |
| `document-api` | 8089 | document-management-api | `POST /documents` (metadata for any requested UUIDs), `GET /documents/{documentUuid}/file` (the same dummy PDF for every document), `GET /health/ping` |
| `change-someones-cell-api` | 8091 | change-someones-cell-api | `GET /cell-movements/prisoner/{prisonerNumber}/cell-sharing` (sample cell-sharing history), `GET /health/ping` |

`redis` (port 6379) backs the session store and token cache (`REDIS_ENABLED=true`).

To use just the court document mocks alongside the real dev APIs, see
[Local court documents with dev APIs](./docs/running-locally.md#local-court-documents-with-dev-apis).

#### OAuth clients and CSRA data

`local-stack/auth-seed/V901__csra_local_clients.sql` seeds three clients into the dockerised
auth: the UI's auth-code and system clients, and the API's own system client
(`SYSTEM_CLIENT_ID`/`SYSTEM_CLIENT_SECRET`) which it uses to call prisoner-search and
prison-api. All use the secret `clientsecret`. Because the seed is a flyway migration into
auth's in-memory database, changing it needs the container recreated (`docker compose down`).

The CSRA database starts **empty**, so the dashboard tiles show every prisoner as "no rating"
and prisoner pages show `NO_RATING` until you create some. Run `./scripts/seed-csra-reviews.sh`
to self-seed a few standard and high-risk CSRA reviews (see
[docs/running-locally.md](./docs/running-locally.md) for what it does), or add data through the
API's Swagger UI at http://localhost:8090/swagger-ui/index.html.

## Roles

Two separate sets, and mixing them up is the easy mistake.

### User roles

Granted to people in HMPPS Auth, and gate what a signed-in user sees and may do. The app stores them
with the `ROLE_` prefix stripped (see `server/middleware/setUpCurrentUser.ts`), which is how they appear
in `server/utils/roles.ts` and on `res.locals.user.userRoles`.

| Auth role | Grants |
| --- | --- |
| `ROLE_CSRA__ASSESSMENT_EDIT` | Create and update CSRA **assessments** |
| `ROLE_CSRA__REVIEW_EDIT` | Create and update CSRA **reviews** |
| `ROLE_CSRA__ADMIN` | The rollout console — turn prisons on and off for CSRA (DPS and the legacy NOMIS CSRA screens together), and remove the NOMIS approval step for prisons still on NOMIS. National, not caseload-scoped |
| `ROLE_GLOBAL_SEARCH` | View a prisoner regardless of caseload |
| `ROLE_INACTIVE_BOOKINGS` | View prisoners no longer in an establishment (released or transferred out) |

**Viewing CSRA information needs no role at all.** Reads are gated by caseload, not by role
(`server/middleware/checkPrisonerAccess.ts`), so a user with neither edit role is read-only.

A write needs **both** the relevant edit role **and** the establishment to be switched on for CSRA in
DPS. Those are independent conditions, and the second is enforced by the API as well as here — see below.

### System roles

Held by this service's client-credentials client, not by any person. Every call to the CSRA API is made
`asSystem` — a client-credentials token stamped with the acting username, so the username reaches the API
for auditing but **the user's own roles and caseloads never do**.

| Auth role | Used for |
| --- | --- |
| `ROLE_CSRA_REVIEW__R` | All CSRA reads |
| `ROLE_CSRA_REVIEW__RW` | The assessment and review write journeys |
| `ROLE_PRISONER_CSRA__ADMIN` | The `/active-agencies` rollout endpoints behind the admin console |
| `ROLE_PRISON_API__SPLASH_SCREEN__RW` | Blocking and opening the NOMIS CSRA screens (OCDNOQUE, OIDCAPPR) from the admin console |
| `ROLE_PRISON_API__SERVICE_AGENCY_SWITCHES__RW` | Setting the NOMIS `CSRA` and `CSRA_AUTO_APPROVAL` agency switches from the admin console. Not limited to CSRA: it lets the client change any NOMIS service's switches |

The consequence is worth stating plainly, because it is not obvious and it constrains what can be built:
**the API cannot enforce a per-user rule.** It cannot check `ROLE_CSRA__ASSESSMENT_EDIT`, and it cannot
check caseload, because neither reaches it. Both are this service's responsibility. The API does enforce
the rollout rule independently — a write for a prison that is not switched on is refused with `403` and
`errorCode` `PrisonNotActive`, distinct from the role-less `403`, so the two can be told apart and
worded differently for the user.

### Logging in with a test user

Once the application is running you should then be able to login with:

username: AUTH_USER
password: password123456

To request specific users and roles then raise a PR
to [update the seed data](https://github.com/ministryofjustice/hmpps-auth/blob/main/src/main/resources/db/dev/data/auth/V900_3__users.sql)
for the in-memory DB used by Auth

### Run linter

- `npm run lint` runs `eslint`.
- `npm run typecheck` runs the TypeScript compiler `tsc`.

### Run unit tests

`npm run test`

### Running integration tests

For local running, start a wiremock instance by:

`docker compose -f docker-compose-test.yml up`

Then run the server in test mode by:

`npm run start-feature` (or `npm run start-feature:dev` to run with auto-restart on changes)

After first install ensure playwright is initialised:

`npm run int-test-init:ci`

And then either, run tests in headless mode with:

`npm run int-test`

To run individual tests, for example the provisional-assessment review journey only:

`npm run int-test -- integration_tests/specs/reviewProvisionalAssessment.spec.ts`

Or run tests with the UI:

`npm run int-test-ui`

## Change log

A changelog for the service is available [here](./CHANGELOG.md)
