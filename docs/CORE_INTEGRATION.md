# Investor App Integration and Deployment Notes

## Verified local integration contract

The Core contract is `POST /investor-demo/query` and accepts exactly `demo_id` (`cristian`, `karen_neumann`, `demian_muller`, or `marcela_thais`) and `query` (1–4,000 characters), with a server-side bearer key. The current Core implementation rejects extra fields. Investor accepts `identityRef` and `question`, then maps the selected, allowlisted identity to Core's `demo_id`; the browser cannot select a corpus, collection, voice, or avatar provider ID.

`INVESTOR_VERIFIED_IDENTITIES` is a server-side comma-separated allowlist. It must remain empty unless the selected participant's approved corpus, permissions, and Core identity mapping have been verified. The app returns readiness for all four identities at login and rejects normal evidence queries for identities not in that allowlist. Core remains responsible for resolving the identity to a corpus ID; it must fail closed if that mapping is missing or invalid. The synthetic avatar endpoint is separate, test-only infrastructure and is not the normal evidence query path.

In `src/main.py`, Core resolves each identity to its server-side corpus binding and rejects duplicate corpus mappings. Core retrieval filters by exact `metadata.corpus_id`, `metadata.approval_status=approved`, and the selected identity's exact `metadata.demo_permission`. The evidence serializer omits content chunks and filters metadata to a public allowlist; the app removes trace, scores, raw content and non-public metadata.

Core tests in `tests/unit/test_investor_demo_api.py` cover server-side corpus routing, distinct IDs, auth, caller-supplied corpus/source/prompt rejection, and serialization without raw chunks. Investor citation responses carry source IDs, source versions, and safe locator IDs/types/values; source excerpts and fingerprints are not exposed. The Node adapter validates locator shapes and version matches before forwarding them. `tests/unit/test_retriever_corpus_isolation.py` checks both directions, approval status, demo permission and unlabelled records. Manifest-backed sources require explicit owner, authority, approval reference/date, rights and verification status, source/corpus/version identity, exact locators and complete governance. The approval flag does not replace human review of source accuracy, permissions or audience. These tests verify local code paths, not that a deployed collection contains correctly labelled, approved records.

`DocumentIngestor.prepare` enforces the same fail-closed source eligibility registry before reading/chunking/embedding. Source and claim revocation/supersession tombstones are corpus-scoped and stale chunks are filtered during retrieval. Public `/query` retains its legacy source allowlist and routing behavior. The Phase 6 runner is `src/mcg/evaluation.py`; its 20-case FMT catalog remains evidence-blocked and 64 synthetic adversarial turns are evaluated against an in-memory Qdrant client. The synthetic result is not FMT acceptance evidence.

The endpoint passes the validated query, server-resolved corpus ID and demo permission to `QueryService.handle`. That service enters the existing retrieval and `GenerationGateway` pipeline. The core initializes `OpenAILLMClient` and Qdrant from its own environment. The app never implements these components and never forwards an OpenAI key.

## App configuration

| Variable | Purpose |
| --- | --- |
| `PORT` | App HTTP port; defaults to `4173`. |
| `HOST` | App bind address; defaults to loopback `127.0.0.1`. Set to `0.0.0.0` only behind a properly configured trusted ingress. |
| `NODE_ENV` | Set to `production` to add the `Secure` cookie flag. |
| `INVESTOR_DEMO_ACCESS_CODE` | Shared investor preview access code. |
| `INVESTOR_SESSION_SECRET` | HMAC signing secret for the session cookie; use at least 32 random bytes. |
| `INVESTOR_SESSION_RATE_LIMIT` | Maximum `POST /api/session` attempts per client IP in the window; defaults to `5`, accepts `1`–`100`. All attempts count, including successful logins. |
| `INVESTOR_SESSION_RATE_WINDOW_MS` | Login attempt window in milliseconds; defaults to `900000` (15 minutes), accepts `1000`–`86400000`. |
| `CORE_API_URL` | Private/reachable base URL for the core API. |
| `INVESTOR_DEMO_API_KEY` | Core investor bearer key, held only by this server. |
| `INVESTOR_VERIFIED_IDENTITIES` | Comma-separated identities enabled only after approved sources, permissions, and Core mappings are verified; defaults to none. |

Use a TLS reverse proxy in deployment, keep the core URL private where possible, store secrets in the host secret manager, and configure only trusted operators with the access code. Login attempts are limited separately from queries: by default, each source IP gets five `POST /api/session` attempts per 15-minute fixed window. The limit counts successful and unsuccessful attempts and responds with the same safe JSON `429` error after the threshold. Invalid or out-of-range rate-limit settings fall back to the documented defaults. The query endpoint independently allows 24 attempts per source IP per 60 seconds.

Both rate limits and active session revocations are in-memory and scoped to one app process. The active session map is capped at 1,024 sessions by default, configurable through `INVESTOR_MAX_ACTIVE_SESSIONS` (1?10,000). Expired sessions are removed before a new session is admitted; when capacity is full of unexpired sessions, login returns a safe HTTP 503.  Each rate limiter bounds its client-IP map to 10,000 entries and evicts the least-recently-used entry when full; under high IP churn, an evicted client's counter starts fresh if that address returns. They reset on restart; restarts revoke all sessions. Requests routed to a different replica will not recognize a session issued by another replica unless sticky routing is used. For multi-replica deployment, use shared session storage and shared rate-limit storage. Limits can also be bypassed by rotating source IPs. Behind a reverse proxy, the app uses the TCP peer address and does not trust arbitrary `X-Forwarded-For`; traffic may therefore be grouped under the proxy's address. Restrict direct access to the app and enforce a client-IP-aware limit at the trusted edge or use shared rate-limit storage for multi-replica/public deployment. Do not enable forwarded-IP handling unless the trusted proxy chain is configured to overwrite client-supplied forwarding headers. The server also caps request bodies, has no permissive CORS policy, and does not log request content or credentials.

The app's `/api/health` endpoint reports app liveness and whether core URL/key configuration is present; it explicitly reports `coreReachability: not_checked` and does not call the core. The Core's `/live` endpoint is dependency-free process liveness, while `/ready` checks Qdrant connectivity and the configured collection vector schema. Legacy Core `/health` reports Qdrant connectivity but does not validate the collection schema. Static assets use a restrictive Content Security Policy. The app uses system font fallbacks and makes no third-party runtime calls. No real service call runs by default in tests.

## Current media boundary

The interface identifies itself as a text experience and marks personal imagery, voice, and video as not connected. Its response envelope explicitly returns `media: { status: "unavailable", reason: "provider_not_configured" }`. It contains no synthetic likeness, voice, audio, or synchronized video, and does not imply that the illustrated placeholder is either person.

To reach the intended avatar experience, obtain approved portrait/video assets, voice recordings, scripts and transcripts, disclosure scope, and likeness/voice permissions from each person. Then select an avatar/media provider and document its current pricing, credentials, retention, training use, residency, and deletion terms before integration. No provider is selected or contacted here; therefore no current cost or data-handling promises can be made. Provider selection and transmission of personal recordings remain decisions for Cristián and the producer.

The app-side media integration boundary and same-origin playback requirements are documented in [AVATAR_MEDIA_CONTRACT.md](AVATAR_MEDIA_CONTRACT.md).

## Content and corpus dependencies

- Cristián: approve the product and patent scripts, the FMT wording and evidence limits, personal-story disclosure scope, and any third-party/child-related details before ingestion.
- Karen: verify her recording, approved source package, biography/expertise, and permissions before enabling her identity.
- Demian and Marcela: do not enable until their own source packages, permissions, and Core mappings are verified.
- Ingestion must retain provenance, source identity/version, corpus ownership, approval and verification status, and sensitivity/disclosure metadata. Do not ingest the supplied working manuscript or private recordings until approval is documented.
- FMT remains a report of documented personal observations where applicable. It must not imply that music cures Alzheimer's or make unsupported treatment claims.

## Approved corpus onboarding

No approved Cristian or Karen manifests/source files are present in the local repository. Follow the core setup guide at [core setup and onboarding](../../veridical-mind-core/docs/SETUP.md#investor-corpus-onboarding) for UTF-8 sources, required manifest fields, human approval, permissions, staging, validation, revocation and replacement. Existing Isidora material remains outside these investor corpora unless separately reviewed and explicitly approved for this audience.

## Deployment gate

The app alone is not deployment-ready until compatible core/app versions, approved corpus records, private bearer-key configuration, TLS and access control are verified. The current collection has 35 points and none match either configured investor corpus ID. Synthetic tests use only a temporary collection. OpenAI DNS resolves but this Windows process is denied outbound socket access (PermissionError errno 13); no real model response has been received.


## External beta authentication and authorization — owner-approved scope (19 December 2026)

**Status: not implemented; internal shared-code demo remains internal-only.** The founder has approved the requirements, not a particular identity vendor or persistence product. Do not deploy the external beta or expose the shared demo access code as a substitute.

### Required architecture

1. **Individual identities** — each external user has a unique account. No shared external credentials. Account provisioning and deprovisioning are auditable and owner-controlled.
2. **Roles** — enforce server-side roles such as `platform_admin`, `reviewer` and `participant_viewer` (final role names and privileges are an owner decision). Apply least privilege; no client-supplied role, identity, corpus, voice or provider selector is trusted.
3. **Admin authentication** — require MFA for every administrator, with step-up reauthentication for sensitive actions (participant revocation, role changes, corpus permissions, account recovery and emergency operations). Prefer phishing-resistant WebAuthn/passkeys where supported; any TOTP fallback needs protected secret storage, replay prevention and recovery codes.
4. **Per-avatar authorization** — account-to-avatar grants are explicit server-side records with view/query/media permissions separated. A user permitted to query one avatar cannot switch the Core corpus or obtain another avatar's source/media by changing request JSON.
5. **Sessions** — use a shared, durable server-side session store, opaque random session IDs in Secure/HttpOnly/SameSite cookies, short configurable idle and absolute expiry, rotation after authentication/step-up, logout/revocation and account-wide revocation. Restarting a process must not silently invalidate or resurrect sessions. Enforce CSRF protection for state-changing cookie-authenticated routes.
6. **Rate limiting and abuse prevention** — durable/distributed limits for login, MFA challenge, recovery, account provisioning and query routes. Trust client IP only through a specifically configured proxy chain; do not trust arbitrary forwarded headers.
7. **Audit** — record administrative/security events and authentication outcomes with correlation IDs and UTC timestamps. Do not log passwords, MFA codes/secrets, recovery codes, session cookies, API keys, full prompts/responses, source excerpts, personal conversation content or raw audio/video.
8. **Deletion and revocation** — a revocation must take effect at the next authorization check; close relevant sessions and active jobs, invalidate scoped media, and make the change durable. Deletion requests must cover active stores, derived/cached records, processors if any, and a documented backup expiry/purge route.
9. **Availability model** — the external-beta deployment must use shared persistence for accounts, grants, sessions, MFA state, revocation and rate limits. The current in-memory Maps are for one-process internal demos only and are not acceptable for multi-replica or externally exposed operation.

### Provider/persistence selection gate

No identity vendor, database, secret manager, region, or paid plan is selected by this document. Before implementing the external account backend, the owner must approve the provider/product, exact plan and cost, region, data terms, account ownership, backup/retention/deletion behaviour and monthly ceiling. No purchase or service activation is authorized.

The preferred target architecture is a managed identity provider with native MFA/WebAuthn and a durable application authorization database, provided that the owner approves the specific vendor and data-processing terms. A home-built password/MFA/session system is not an acceptable shortcut. If an approved provider cannot satisfy per-avatar grants, enforce those grants in the application server and Core; never rely on frontend visibility alone.

### Acceptance tests before external beta

- Anonymous requests and internal shared-code cookies cannot access external-beta routes.
- An individual account can authenticate; wrong credentials, disabled users and unverified identities fail closed.
- MFA is mandatory for admins; missing/invalid/replayed challenges fail closed.
- Role checks deny unauthorized administrative actions, including direct API calls.
- Per-avatar grant tests prove positive access only for the permitted identity and negative access for every other corpus/voice/media path.
- Session expiry, rotation, logout, single-session revocation and account-wide revocation are tested across process restart and (if deployed) multiple app replicas.
- CSRF, session fixation, cookie flags, brute-force/rate-limit and recovery flows are tested.
- Participant revocation disables the avatar and any active media job at the next authorization boundary.
- Deletion requests are traced through active storage, derived records, processor copies (if any) and backup expiry.
- CI, dependency/security scanning, threat-model review, operational alerts, backup/restore drill and owner Go/No-Go all pass.

### Current internal demo boundary

The existing shared access-code flow is retained for internal demonstrations only. It uses process-local session and rate-limit state; an app restart revokes sessions and a multi-instance deployment would need shared stores. Do not describe this as external-beta authentication or production-ready account management.

## Owner-only Cristian/FMT source journey — 21 December 2026

Cristian has approved a narrow local/internal Investor journey for himself only using records present in the forthcoming approval register until P0 acceptance. His declared scope is 38 approved first-person records (28 BIO, 10 testimony), 21 pending review and the remainder excluded. The exact record IDs and register have not been received.

This authorization is not yet executable:
- The generic Investor/Core API path remains synthetic-only; preserve this boundary.
- The existing shared access-code flow cannot prove that the current operator is Cristian.
- Keep the real-source route disabled until an explicit owner-only authentication/authorization mechanism, exact source-ID allowlist, source hash/version/locator reconciliation and negative access tests are implemented.
- Never make source IDs, corpus IDs, collection names, or audience permission caller-controlled.
- No record can be selected by inference from the counts.
- All other Investor integration remains synthetic until separately approved.

The first slice must show expandable evidence references, distinguish established/missing facts for B, explain C abstention and render the exact AI-representation disclosure. The frontend currently renders these presentation elements; the real-source data path remains a separate gated work item.
