# External Beta Authentication and Authorization Architecture

**Status:** Architecture decision record — proposed design, not yet implemented  
**Date:** 19 December 2026  
**Authority:** Cristian's 19 December 2026 owner decisions  
**Current deployment:** Internal demo only

## Decision

Keep the existing shared-access-code application as an internal-only demo. The external beta must use individual accounts, roles, stronger administrator authentication, per-avatar permissions, server-enforced session expiry and revocation.

Do not bolt username/password fields onto the existing process-local session map. Do not represent a local in-memory prototype as production authentication.

## Chosen architecture direction

Use a managed identity provider with:
- Individual user lifecycle and account disablement.
- OIDC Authorization Code flow with PKCE for browser authentication.
- MFA mandatory for administrators; prefer WebAuthn/passkeys. A TOTP fallback is acceptable only with protected secret storage, challenge throttling, replay prevention and secure recovery.
- Provider-issued identity claims validated server-side; no frontend-provided role or avatar claim is trusted.

Use an application authorization/persistence layer with durable records for:
- Local user-to-role assignments.
- User-to-avatar grants and separate query/media permissions.
- Session and refresh-token revocation state where the application owns it.
- Audit events and consent/revocation references.
- Deletion workflows and idempotency state.

The application remains the policy enforcement point. Identity-provider login alone never grants corpus, avatar, voice, media or clinical permissions.

## Trust boundary and authorization

The browser sends only an opaque selected identity reference and request payload. The server obtains the authenticated principal from a validated identity-provider session, looks up current roles and avatar grants in durable storage, and resolves the exact avatar/corpus binding server-side. Core independently validates the server-bound corpus, approval and demo permission.

Role names and exact privilege matrix need owner confirmation. Recommended initial role concepts:
- `platform_admin`: account/role operations and operational controls, MFA plus step-up.
- `reviewer`: limited access to specifically assigned review workflows; no platform administration by default.
- `avatar_viewer`: query access only for explicitly granted avatar identity/permission.
- `support_operator`: operational diagnostics without source content or transcript access.

No default role should be assigned to an externally authenticated user. Deny-by-default for unknown roles and missing avatar grants.

## Security controls

- OIDC issuer, audience, signature, nonce, state, PKCE and redirect URI validated.
- Authorization-code flow only; no implicit flow and no client secret in browser.
- Cookies Secure, HttpOnly and SameSite; session identifiers opaque, random, rotated on login/step-up and revoked at logout/disablement.
- CSRF token or equivalent origin-bound protection for state-changing cookie-authenticated endpoints.
- Admin MFA enforced by identity-provider policy and checked on sensitive operations; reauthentication freshness enforced server-side.
- Login/recovery/MFA/query rate limits at the trusted edge and in shared durable storage.
- Trusted proxy chain explicit; arbitrary `X-Forwarded-For` is not trusted.
- Credentials and provider secrets held in a managed secret store.
- No raw query/response, source excerpt, audio/video, password, access token, refresh token, MFA seed or recovery code in application logs.
- Security events include UTC timestamp, correlation ID, principal subject pseudonymous ID, action, target reference and outcome.
- Per-avatar grants are checked on every query and every media request/job/ack; revocation cancels active jobs and clears scoped media.
- Session and authorization state is shared across replicas. Process restart cannot resurrect revoked sessions or restore grants.

## Data model requirements

Minimum conceptual entities (implementation schema depends on the approved database):
- `users`: immutable provider subject, account state, created/disabled timestamps.
- `roles`: enumerated role catalogue.
- `user_roles`: assigned role, assigning principal, effective timestamp, reason.
- `avatar_grants`: user, avatar reference, permissions, grantor, validity, revocation timestamp.
- `sessions`: opaque session hash, subject, created/idle/absolute expiry, revoked timestamp, auth strength and last step-up timestamp.
- `security_audit`: event ID, UTC time, correlation ID, actor subject, action, target, outcome and safe metadata.
- `deletion_jobs`: request reference, target class, lifecycle state and completion evidence.

Do not store provider passwords when the managed identity provider owns credential lifecycle. Do not store raw consent forms in Git or the app DB; preserve only controlled evidence references and permission metadata according to the owner's retention decision.

## Vendor and purchase gate

No identity provider, database, region, plan or paid service has been selected. Before implementation against a live provider, Cristian must approve a written purchase/processor request with vendor, exact plan, cost, region, data terms, subprocessors, retention/deletion, account owner, hard spend cap and cancellation plan. Until then, keep all work local and synthetic.

The preferred target architecture is a managed identity provider with native MFA/WebAuthn and a durable application authorization database, provided that the owner approves the specific vendor and data-processing terms. A home-built password/MFA/session system is not an acceptable shortcut. If an approved provider cannot satisfy per-avatar grants, enforce those grants in the application server and Core; never rely on frontend visibility alone.

## Acceptance tests before external beta

- Provider test tenant is approved and has MFA enforcement configured.
- OIDC callbacks validate state, nonce, PKCE, issuer, audience and signature.
- Individual account lifecycle, disabled-account denial and account recovery are tested.
- Admin MFA and step-up gates are tested, including replay/expiry/lockout.
- Role checks deny unauthorized administrative actions, including direct API calls.
- Per-avatar grant tests prove positive access only for the permitted identity and negative access for every other corpus/voice/media path.
- Session expiry, rotation, logout, single-session revocation and account-wide revocation are tested across process restart and (if deployed) multiple app replicas.
- CSRF, session fixation, cookie flags, brute-force/rate-limit and recovery flows are tested.
- Participant revocation disables the avatar and any active media job at the next authorization boundary.
- Deletion requests are traced through active storage, derived records, processor copies (if any) and backup expiry.
- CI, dependency/security scanning, threat-model review, operational alerts, backup/restore drill and owner Go/No-Go all pass.

## Current status

Not implemented. This ADR documents an owner-approved requirement and a recommended approach. External beta remains blocked pending owner selection of identity/persistence provider, cost/data terms and approval. Internal shared-code demo remains the only supported app mode.

## Superseding owner requirements — 21 December 2026

Cristian confirmed the external-beta requirements:
- Individual user accounts.
- Administrator-controlled invitations.
- MFA for administrators.
- Roles and explicit per-identity access grants.
- Session expiry and revocation.
- Administrative audit log.
- Initial invitation cohort approximately ten users.

Future infrastructure/provider accounts must be under Veridical Mind SpA, with credentials held by Cristian. Hosting region remains undecided pending legal data-location review. No identity provider, plan, purchase or deployment has been approved. Spending requires an itemized written estimate and Cristian's approval per item.

The current shared-access-code application remains internal-only. A separate local/internal owner-only Cristian/FMT gate has been implemented in the application code, but all flags remain false/blank in the environment example and no real-source scope has been activated. Its separate owner code and loopback-only signed session do not replace external-beta OIDC, managed MFA or durable per-user authorization. The dedicated Core route remains fail-closed until the exact register, source versions, locators, Qdrant point map and purpose-bound point markers are verified. Keep the generic Core/Investor integration synthetic-only. Karen, Demian and Marcela remain blocked until the Cristian/FMT first slice is accepted and their own individual grants are established.
