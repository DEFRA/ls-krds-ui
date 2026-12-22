# ls-krds-ui

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_ls-krds-ui&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_ls-krds-ui)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_ls-krds-ui&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_ls-krds-ui)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_ls-krds-ui&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_ls-krds-ui)

The KRDS user profile and delegation frontend, a Node.js app built from the Core Delivery Platform (CDP) frontend template.

- [Quick start](#quick-start)
- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Server-side Caching](#server-side-caching)
- [Redis](#redis)
- [Local Development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Quick start

From a fresh clone:

```bash
git clone https://github.com/DEFRA/ls-krds-ui.git
cd ls-krds-ui
nvm use
npm ci
npm run dev
```

Then open <http://localhost:3000> for the start page. Start now signs you in (see [Sign-in with the Defra ID stub](#sign-in-with-the-defra-id-stub)), and a CPH holder lands on their business overview. Signed-in users who open the start page go straight to the overview.
<http://localhost:3000/health> returns `200` with `{"message":"success"}`.

Run the checks that pull requests run in GitHub Actions:

```bash
npm run format:check
npm run lint
npm test
```

On Windows, the npm scripts set environment variables with POSIX syntax (`AWS_EMF_ENVIRONMENT=Local ...`), which
Command Prompt and PowerShell can't run. Point npm at Git Bash once:

```bash
npm config set script-shell "C:\\Program Files\\Git\\bin\\bash.exe"
```

## Requirements

### Withdraw a pending invitation (LKPR-428)

On **Manage access > People with access**, CPH holders and keeper administrators can choose **Manage** for a
pending or active delegate on holdings they hold. Only a pending, unexpired
invitation has a **Withdraw invitation** button; active access cannot be removed
by this action.

The API independently verifies the signed Defra ID token. The selected business
comes from the server-side session; browser account IDs cannot choose the actor.
Withdrawal removes the invitation from the people list, retains its creation and
withdrawal audit history, and permits a new invitation. The old recipient URL
explains that it has been withdrawn. A previously opened acceptance form cannot
activate access after withdrawal.

Run `node scripts/test-invitation-safety-local.js` after starting both local
services below. It signs in as the local Arthur Dent fixture and creates new
synthetic invitations in the isolated local database. Checks include persisted
audits, retries, re-invitation and concurrent acceptance/withdrawal. Fixtures
remain available for inspection.

Authority comes from the shared administrator rules: CPH-holder holdings and
active keeper-administrator holdings, including per-holding promotions. The actor
must administer every holding offered; demotion or revocation removes this ability
on the next request. Active Manage links retain the existing role-management page.

LKPR-425 describes showing pending invitations after sign-in and an optional inbox;
its refinement comments leave the inbox/journey to the prototype. LKPR-437 covers
current approved access. LKPR-428 invalidates the recipient link and response, but
does not introduce a separate recipient pending-invitations inbox.

### Recipient invitation page (LKPR-423)

#### Run the invitation journey locally on Windows

Requires Node 24+, the API's .NET SDK, Docker Desktop and both repositories
checked out next to each other. Install the UI dependencies with `npm ci`.
Start the API's MongoDB in PowerShell:

```powershell
docker compose -f ../ls-keeper-data-api/docker-compose.yml up -d mongodb
```

From the UI repository, open two PowerShell terminals:

```powershell
# Terminal 1: real API, synthetic SAM data, isolated invitation database
./scripts/start-invitations-local.ps1 -Service api

# Terminal 2: identity stub, registered test users, frontend build and UI
./scripts/start-invitations-local.ps1 -Service ui
```

Use `-ApiPath C:/path/to/ls-keeper-data-api` if the API is elsewhere. The API
runs on port 5555, the UI on 3000 and the identity stub on 3200. The scripts use
public local credentials and process environment overrides; they do not edit
your `.env`. MongoDB uses `ls-keeper-data-invitations-local`; existing local
application data is left alone. Stop each process with Ctrl+C. UI sessions use
memory and a separate cookie name from the stub; restarting the UI signs users
out. Restarting the stub requires reseeding, which the UI script does for you.

1. Open <http://localhost:3000/people> and sign in as `arthur.dent@example.com`.
   He is a CPH holder for Meadow View Holding in the API's synthetic SAM data.
2. Add a person: invite Ivy Individual, `individual@example.com`, as Delegate.
3. On People with access, choose **View invitation test links**, or open
   <http://localhost:3000/invitation-links>. Copy the generated URL.
4. Open it as Arthur: the recipient page should return 404.
5. Sign out, open the copied URL and sign in as `individual@example.com`.
   Ivy should see the proposed business, holding, role, inviter and expiry.
   This does not give Ivy access to the business.
6. Sign out and repeat with another user, such as `keeper@example.com`.
   They should get 404 without seeing the invitation details.

The test-link area is controlled by `INVITATION_LINKS_ENABLED` (default `false`).
The UI script enables it locally. To enable it in CDP dev or test, set it to
`true` in service config and redeploy. It stays unavailable in production and
unknown environments even if the flag is enabled. Only signed-in CPH holders
with a current business can list that business's pending, unexpired invitation
links. No emails are sent. URLs come from `APP_BASE_URL`, not the request host
or browser-supplied account/business values. Future notification work should
reuse `buildInvitationUrl` so the emailed and displayed links share a format.

#### Recipient API contract

Open `/invitation?id=<invitation-uuid>`. A signed-out recipient signs in with
Defra CI and returns to that invitation, even if they have no CPH-holder records.
The page shows the business, Delegate role, offered holdings, inviter and expiry.
Viewing never grants business access. LKPR-425 adds a CSRF-protected accept
action: the API binds the active delegation to the verified recipient's KRDS
account and writes its audit entry atomically. Only the offered business,
holdings and Delegate role are granted. CPH-holder associations are unchanged;
delegates cannot appoint people. Accepted holdings are available at
`/my-holdings`, including after signing out and in again. This page shows the
active access; livestock record journeys are not yet part of this UI.
Email delivery belongs to the separate Notify work and is not added here.

Acceptance uses `POST /api/v2/delegations/{invitationId}/accept`, and
`GET /api/v2/delegations/mine` returns active delegations bound to the verified
subject's account. Both require service credentials and `X-Defra-Id-Token`.
The recipient cannot substitute an account ID, role or holdings. Repeated
acceptance does not create another audit entry. Expired, withdrawn or changed
invitations cannot be accepted. The inviter sees the updated active status in
Manage access.

LKPR-426 adds a CSRF-protected decline action using
`POST /api/v2/delegations/{invitationId}/decline`. Declining changes the status
to `declined` and records who responded, the business, holdings, date and
outcome in the same atomic write. It grants no access and releases the live
invitation key so the inviter can send a new invitation. The recipient sees a
confirmation and the inviter sees **Declined** in Manage access. Repeating the
same decision does not add another audit entry; opposing decisions cannot
overwrite one another. The response buttons disappear once an invitation is
accepted, declined, expired or withdrawn.

The UI calls `GET /api/v2/delegations/{invitationId}` using its existing service
credentials plus the session's signed ID token in `X-Defra-Id-Token`. The API
independently verifies signature, issuer, audience and expiry before checking
the recipient email. Browser-supplied account IDs or emails are not used. An
expired identity token sends the user through sign-in again; invitation expiry
does not grant or extend access.

Before deploying, configure **ls-keeper-data-api** with
`InvitationIdentity__DiscoveryUrl` and `InvitationIdentity__ClientId`, matching
the UI's approved identity provider and client ID. No additional client secret
is needed. These settings are optional for existing API consumers; without them
the recipient endpoint returns 503. The API needs proxy access to discovery
and JWKS. HTTP loopback discovery is allowed only in ASP.NET Development for
the local stub. See the API runbook for the contract and test commands.

For local checks, run `npm test`. The invitation route tests use signed fake
OIDC tokens and a fake KRDS, including a recipient with no CPH associations,
wrong-recipient and missing invitations, expiry, unavailable API and escaped
content. This does not replace a joint UI/API check in CDP Test.

#### Invitation safety checks

With both local services running and Arthur signed in at least once, run:

```powershell
node scripts/test-invitation-safety-local.js
```

This checks the real UI, API, identity stub and MongoDB together. It creates
new synthetic recipients and invitations, expires only invitations created by
that run, submits the original forms without refreshing them, and checks stored
audit entries. It covers expired invitations, stale forms, missing/invalid IDs,
missing/invalid CSRF and repeated accept/decline submissions. Three successful
submissions must result in exactly one response audit event. It uses the public
local credentials, Docker's `kda_mongodb` container and the isolated
`ls-keeper-data-invitations-local` database. Existing invitations are unchanged;
synthetic fixtures remain in that database for inspection. No emails are sent
and tokens/cookies are never printed.

The invitation UI tests additionally simulate API 503s, connection failures and
identity rejection on both response actions, checking that no success is shown
and no access is granted. The API's `InvitationsEndpointTests` use real signed
JWTs to check wrong issuer/audience/signature, expired tokens, missing claims
and missing service credentials. Run these alongside the local checks; the stub
alone cannot demonstrate all invalid-token cases.

### Node.js

Please install Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd ls-krds-ui
nvm use
```

## Server-side Caching

We use Catbox for server-side caching. By default the service will use CatboxRedis when deployed and CatboxMemory for
local development.
You can override the default behaviour by setting the `SESSION_CACHE_ENGINE` environment variable to either `redis` or
`memory`.

Please note: CatboxMemory (`memory`) is _not_ suitable for production use! The cache will not be shared between each
instance of the service and it will not persist between restarts.

## Redis

Redis is an in-memory key-value store. Every instance of a service has access to the same Redis key-value store similar
to how services might have a database (or MongoDB). All frontend services are given access to a namespaced prefixed that
matches the service name. e.g. `my-service` will have access to everything in Redis that is prefixed with `my-service`.

If your service does not require a session cache to be shared between instances or if you don't require Redis, you can
disable setting `SESSION_CACHE_ENGINE=false` or changing the default value in `src/config/index.js`.

## Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js 24 uses these variables to route outbound HTTP(S) requests through the proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

No additional proxy configuration is required in the service.

## Local Development

### Setup

Install application dependencies:

```bash
npm ci
```

Use `npm install <package>` only when adding or updating a dependency.

### Git hooks

Install git hooks (optional)

```bash
npm run setup:husky
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

### Sign-in with the Defra ID stub

Users sign in with Defra ID (Defra Customer Identity) over OpenID Connect. Locally, and in the
CDP dev environment, the [CDP Defra ID stub](https://github.com/DEFRA/cdp-defra-id-stub) stands
in for it. Every route requires sign-in unless it sets `auth: false` or `auth: { mode: 'try' }`.

1. Copy the local settings: `cp .env.example .env`
2. Start the stub (built from GitHub on first run): `docker compose up -d --wait cdp-defra-id-stub`
3. Register the test users: `npm run stub:seed`
4. Start the app on the host: `npm run dev` (on Windows, see the script-shell note in
   [Quick start](#quick-start))
5. Open <http://localhost:3000/profile>, pick a user at the stub, and you land on your profile

The stub must be reached at `http://localhost:3200` by both your browser and the app, because it
builds its discovery URLs and token issuer from that address. So run the app on the host, not in
compose.

The stub keeps users in memory: re-run `npm run stub:seed` after restarting it. Test users:

| Email                     | Relationships                                                |
| ------------------------- | ------------------------------------------------------------ |
| `individual@example.com`  | None                                                         |
| `keeper@example.com`      | One business (picked automatically)                          |
| `agent@example.com`       | Three businesses (the stub asks which to act for)            |
| `delegate@example.com`    | Delegate on Oakfield Farm                                    |
| `inactive@example.com`    | One relationship with an inactive role (status `1`)          |
| `arthur.dent@example.com` | One business; CPH holder in local KRDS fake data (see below) |

To add a test user, add an entry to `users` in
[scripts/seed-stub-users.js](./scripts/seed-stub-users.js) with a new fixed `userId` and
`email`, and any relationships, then re-run `npm run stub:seed`. A `roleStatus` of `3` is
active and `1` is inactive.

To seed the CDP dev stub instead, set its base URL first:
`STUB_BASE_URL=https://cdp-defra-id-stub.dev.cdp-int.defra.cloud/cdp-defra-id-stub npm run stub:seed`.
Registrations there expire after 3 days.

`OIDC_REQUIRE_NONCE=false` in `.env.example` works around a stub bug: its ID tokens carry no
nonce. Never set it against real Defra ID.

| Variable                            | Description                                                       |
| ----------------------------------- | ----------------------------------------------------------------- |
| `APP_BASE_URL`                      | Public origin of this service, for the callback and sign-out URLs |
| `OIDC_PROVIDER`                     | `stub` locally/dev; `defra-ci` for the shared LIS registration    |
| `OIDC_DISCOVERY_URL`                | Defra ID (or stub) discovery document URL                         |
| `OIDC_CLIENT_ID`                    | Client id from Defra ID                                           |
| `OIDC_CLIENT_SECRET`                | Client secret from Defra ID (sensitive)                           |
| `OIDC_SERVICE_ID`                   | Defra ID service id; checked against the token when both are set  |
| `OIDC_SCOPE`                        | Scopes to request (default `openid`)                              |
| `OIDC_REDIRECT_PATH`                | Callback path registered with Defra ID (default `/sso`)           |
| `OIDC_REQUIRE_NONCE`                | Reject ID tokens without a nonce (default `true`)                 |
| `OIDC_SIGN_OUT_FORM_ACTION_ORIGINS` | Extra origins Defra ID sign-out redirects through, for the CSP    |

### CPH holder role from KRDS

On every sign-in the app calls the Keeper Reference Data Service
([ls-keeper-data-api](https://github.com/DEFRA/ls-keeper-data-api)) at
`POST /api/v2/user-accounts` with the user's Defra ID `sub`, email and name. KRDS creates or
refreshes their account and matches the email against the CPH holder records in SAM. The user
gets the CPH holder role on each matching holding (LKPR-391), shown on `/profile` and available
to routes on `request.auth.credentials.krdsAccount`.

Where the user lands after sign-in follows the prototype
([ls-keeper-user-delegation](https://github.com/DEFRA/ls-keeper-user-delegation)):

| Outcome                                               | Lands on                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| First sign-in (KRDS created the account) with a match | `/access-confirmed`, "You are confirmed as the CPH holder", then Continue to `/business` |
| Later sign-in with a match                            | `/business`, the business overview                                                       |
| No CPH holder match                                   | `/no-access`, "You cannot use this service with this email address"                      |
| KRDS not configured, failed or still loading SAM      | Where they were going                                                                    |

A CPH holder who was going to a particular page, such as `/profile`, goes there instead of
`/business`.

`/business` is the business overview. A business is the SAM party that holds the CPH. At sign-in,
the app also calls KRDS's `GET /api/v2/holdings/{county}/{parish}/{holding}` for each holding,
which names the holder party and gives the holding's address. If a holding's details can't be
fetched, it's still listed, without the address. Someone who is the CPH holder for several
businesses chooses one first, at `/choose-business`.

Manage access (`/people`) lists who can act for the business, from KRDS's
`GET /api/v2/delegations`. From there, a CPH holder can add a delegate on some or all of the
business's holdings (LKPR-394). The app sends the invitation to KRDS's `POST /api/v2/delegations`, which checks the
user holds those CPHs and records it in an audit trail. An invitation grants no access, and no
email is sent yet.

Choosing a person with active access shows their role on each holding, at `/people/{id}`. A CPH
holder or keeper administrator can make a delegate a keeper administrator on any holdings they both
have (LKPR-433), and their role on the rest stays the same. They can also change a keeper
administrator back to a delegate, one holding at a time (LKPR-438). The app sends the change to KRDS's
`PUT /api/v2/delegations/{id}/role`, which checks the user administers those holdings and records it
in the delegation's audit trail. Nobody is notified yet. If the person is signed in at the time,
their session picks up the new role when they next open `/my-holdings`, `/choose-business`,
`/choose-holding` or `/holding`. A keeper administrator's role is checked with KRDS on `/business`,
`/choose-business` and every `/people` path, so losing it takes effect on the next page they open.

Delegates can't manage anyone's role (LKPR-397). Someone who is only a delegate gets a `403` page
on every `/people` path, and the attempt goes to the CDP audit stream with their KRDS account id,
the method and the path. Someone who also holds CPHs can still manage access to their own business.
KRDS separately refuses anyone who isn't the CPH holder.

A delegate chooses who they're working for (LKPR-396): the business at `/choose-business`, then the
holding at `/choose-holding`, which leads to `/holding`. Either question is skipped when there's only
one answer. A CPH holder who is also a delegate for another business can choose either, but can only
manage access to their own. The session keeps the choice, not the permission: every page asks KRDS's
`GET /api/v2/delegations/mine`, and refuses a holding that isn't in an active delegation. Choosing a
holding and being refused one both go to the CDP audit stream, with the user's KRDS account id, the
business and the CPH. This service doesn't record livestock activity.

To see the confirmation again, sign in as a new Defra ID user (a new `sub`) with a CPH holder's
email: KRDS shows it only when it creates the account.

If `KRDS_BASE_URL` isn't set, or KRDS fails or is still loading SAM (`503`), the user still signs
in, but without the role. `/profile` says the check couldn't be made, and the next sign-in tries
again.

KRDS authenticates this service with Basic auth, using a client id and secret from the `Acl`
section of its config. The client is named `ls_krds_ui`, because CDP config keys can't contain
hyphens. In each environment, KRDS needs `Acl__Clients__ls_krds_ui__Scopes__0=access` in
cdp-app-config and the secret `Acl__Clients__ls_krds_ui__Secret`. This service needs
`KRDS_CLIENT_ID=ls_krds_ui` and the same value as its `KRDS_CLIENT_SECRET` secret.

| Variable             | Description                                                            |
| -------------------- | ---------------------------------------------------------------------- |
| `KRDS_BASE_URL`      | KRDS origin, e.g. `https://ls-keeper-data-api.dev.cdp-int.defra.cloud` |
| `KRDS_CLIENT_ID`     | This service's client id in the KRDS access control list               |
| `KRDS_CLIENT_SECRET` | The secret for that client id (sensitive)                              |
| `KRDS_TIMEOUT_MS`    | Timeout for calls to KRDS in milliseconds (default `5000`)             |

To try it locally:

1. In ls-keeper-data-api, start KRDS on port 5555. Locally it loads fake SAM data instead of
   calling the data bridge:
   `docker compose -f docker-compose.yml -f docker-compose.override.yml up --build -d`
2. In `.env`, set `KRDS_BASE_URL=http://localhost:5555`, `KRDS_CLIENT_ID=ApiKey` and
   `KRDS_CLIENT_SECRET=integration-test-secret` (the public test client in KRDS's
   `appsettings.Development.json`)
3. Sign in as `arthur.dent@example.com`. `/profile` lists 15/001/0001 Meadow View Holding.
   The other test users match no CPH holder, so they don't get the role.

A stub user only gets the role if their email address is on a CPH holder record in the SAM data
that KRDS has loaded. Right after KRDS starts, it may return `503` while it loads that data. Sign
out and in again.

### Real Defra CI with the shared LIS registration (LKPR-503)

The front-office profile service keeps its own `/auth/login` and `/sso` flow. It
uses the existing LIS Defra CI registration with approval from its owner. It does
not use the LIS hub's spoke authentication or `HUB_JWT_SECRET`. `lis-dev` contains
local fake credentials, which must not be used in a CDP deployment.

Local development and CDP dev continue to use the stub. CDP test, perf-test,
ext-test and prod require `OIDC_PROVIDER=defra-ci`. `ENVIRONMENT` is the CDP
environment name; `NODE_ENV=production` is used for all deployed containers and
does not identify which identity environment to use.

#### Configure CDP test

1. Confirm the LIS **test** registration settings (discovery URL, client ID,
   service ID and scopes) with the LIS registration owner. They must point to
   real Defra CI, not `lis-fake-idp` (which LIS's hub currently uses in CDP
   test). Callback registration has been requested; confirm it is complete
   before the end-to-end check.
2. The callback must exactly match
   `https://ls-krds-ui.test.cdp-int.defra.cloud/sso`. The sign-out destination is
   `https://ls-krds-ui.test.cdp-int.defra.cloud/auth/signed-out`; have that registered
   too if the provider requires it.
3. Configure `services/ls-krds-ui/test/ls-krds-ui.env` in `DEFRA/cdp-app-config`
   with `OIDC_PROVIDER=defra-ci`, `APP_BASE_URL`, `OIDC_DISCOVERY_URL`,
   `OIDC_CLIENT_ID`, `OIDC_SERVICE_ID`, `OIDC_SCOPE`, `OIDC_REDIRECT_PATH=/sso`,
   `OIDC_REQUIRE_NONCE=true`, and any extra `OIDC_SIGN_OUT_FORM_ACTION_ORIGINS`
   required by the CSP.
4. Add the approved **test** `OIDC_CLIENT_SECRET` in the CDP portal under
   **Services → ls-krds-ui → Secrets → Test**. Ensure `SESSION_COOKIE_PASSWORD`
   is also available. Never put either secret into Git, a URL or a test fixture.
5. Merge the app-config change, publish this service version and deploy it to CDP
   test. Config and secret updates require a redeployment.

The normal image publishing workflow runs on pushes to `main`, not feature
branches. Merge the reviewed LKPR-503 application changes, wait for the **Publish**
workflow to finish, then select the newly published version in **Deploy Service**
for **ls-krds-ui → Test**. Redeploying `0.2.0` will not include the LKPR-503 code.
Do not select Dev: its configuration should continue to use the stub.

Real-provider configuration fails startup for a missing client secret, the stub's
`test_value`, disabled nonce verification, non-HTTPS application/discovery URLs,
or an invalid callback path. Keep the existing CDP Redis configuration, secure
cookies and proxy settings. Ensure the CDP proxy permits the provider's discovery,
token and JWKS endpoints.

CDP startup also requires Redis sessions, secure cookies and a private
`SESSION_COOKIE_PASSWORD` of at least 32 characters. The public local default is
rejected outside `ENVIRONMENT=local`. Yar always stores session data server-side;
the browser cookie holds only the session ID, including during sign-in.

Name/email mapping accepts the existing Defra claims and standard OIDC
`given_name`/`family_name`/`name`, plus the B2C `emails` list. These are compatibility
fallbacks, not confirmation of the live LIS claim contract. Confirm the actual
test account's profile without copying its tokens or personal data into logs.
The profile displays the optional standard `phone_number` claim and leaves the
value blank when it does not contain a string.
It does not generate an example number or request additional scopes.

#### Verify the deployment

- Open `/profile` while signed out. Confirm the browser reaches real Defra CI,
  not the CDP stub. Use an account approved for the LIS test identity environment;
  CDP access and a work Microsoft account do not automatically grant customer access.
- Complete sign-in and check that the browser returns to `/profile`, with the
  expected name and email. Refresh and open a second tab to check the session.
- Sign out through the confirmation form. Check the return to `/auth/signed-out`,
  and that `/profile` requires sign-in again. Provider SSO may allow signing in
  again without typing credentials; this does not itself mean our session survived.
- Check that an external `returnUrl` is replaced by `/`, and that replaying a
  completed callback cannot create another authenticated session.
- Check application logs for safe errors and status codes, without callback query
  strings, cookies, token hints, tokens or raw identity claims.
- Have LIS confirm its existing application's sign-in and sign-out still work.

Automated tests exercise signed tokens against a local fake OIDC provider,
including nonce/issuer/audience/expiry checks, failed callbacks without sessions,
claim mapping, PKCE, service ID exchange, redirects and CSRF-protected sign-out.
They do not prove live registration, CDP networking or test-account access. Record
the deployed version and the manual test result before promoting to production.

#### Rotate the shared secret and promote

Agree the rotation owner and expiry notifications with LIS. When a new test secret
is issued, update the **Test** CDP service secret, redeploy and repeat sign-in and
sign-out checks before the previous secret expires. Do the same for each consuming
environment, coordinated with LIS; changing this service's copy does not update
other applications.

Production needs its own approved registration settings and registered public
URLs. Do not reuse the test secret in prod. Promotion is a separate deployment
step after successful testing; request the matching production values from LIS.

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json)
To view them in your command line run:

```bash
npm run
```

### Update dependencies

#### Security updates

Run `npm run security-audit` alongside tests and lint. The audit fails on high or
critical findings, and runs for pull requests, normal publishing and hotfix
publishing. A passing test suite or PR Buddy report does not replace this check.

The dependency overrides in `package.json` address upstream dependency pins:

- Blankie 5 still depends on the discontinued `@hapi/joi`; its override uses the
  compatible renamed Joi 17 package at `17.13.9`.
- Hapi Pulse 4 pins the vulnerable Joi 18.2 range; its override shares our patched
  direct Joi `18.3.1` dependency.
- Nodemon 3 pins minimatch 10; its override uses patched minimatch `11.0.8`.
  Server/config watching and test/client exclusions were smoke-tested.

Vitest and its coverage provider are kept together at `4.1.12`. The lockfile was
updated with a one-command `--min-release-age=0` exception for these security
fixes; the normal seven-day policy in `.npmrc` remains in place. Reassess and
remove overrides when the upstream packages adopt patched dependencies. Run
`npm ci`, the audit, full tests and the build when changing these overrides.

Local debug commands bind the inspector to `127.0.0.1`. Attach your debugger on
the same computer; the inspector is not exposed to other machines.

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

[.gitattributes](./.gitattributes) makes git check out text files with LF line endings, whatever
your `core.autocrlf` setting, so Prettier passes on Windows too.

If your clone predates `.gitattributes` and `npm run format:check` reports most files, re-check
them out with LF line endings (this discards uncommitted changes, so commit or stash first):

```bash
git rm -r --cached . && git reset --hard
```

## Docker

### Development image

> [!TIP]
> For Apple Silicon users, you may need to add `--platform linux/amd64` to the `docker run` command to ensure
> compatibility fEx: `docker build --platform=linux/arm64 --no-cache --tag ls-krds-ui`

Build:

```bash
docker build --target development --no-cache --tag ls-krds-ui:development .
```

Run:

```bash
docker run -p 3000:3000 ls-krds-ui:development
```

### Production image

Build:

```bash
docker build --no-cache --tag ls-krds-ui .
```

Run:

```bash
docker run -p 3000:3000 ls-krds-ui
```

### Docker Compose

A local environment with:

- Floci (replacing Localstack) for AWS services (S3, SQS)
- Redis
- MongoDB
- This service.
- A commented out backend example.

```bash
docker compose up --build -d
```

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties).

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
