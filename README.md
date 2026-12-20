# Veridical Mind Investor Preview

A private, responsive investor demonstration for four separate identity pathways. The app proxies questions to the existing Veridical Mind Core; it does not implement retrieval or generation itself.

## Run locally

Requirements: Node.js 24 or newer. There are no npm runtime dependencies. `npm start` reads the local `.env` file using Node's built-in environment-file support; the default bind address is `127.0.0.1`.

1. Copy `.env.example` to `.env` and set `INVESTOR_DEMO_ACCESS_CODE`, `INVESTOR_SESSION_SECRET` (at least 32 random bytes), `CORE_API_URL`, and `INVESTOR_DEMO_API_KEY` in the server environment. Never place these values in browser code.
2. Start the core API separately with its own approved server configuration and approved corpus IDs.
3. Keep `INVESTOR_VERIFIED_IDENTITIES` empty until the selected identity's approved corpus, permissions, and Core identity mapping have been verified. Cristian is the initial development target; Karen is pending onboarding; Demian and Marcela are not yet onboarded.
4. Run `npm start` and open `http://localhost:4173`.

Use `npm test` for the mocked proxy and security tests. They make no real core or OpenAI calls.

Run `npm run smoke:e2e` for an explicit local end-to-end check. It reads `.env` without displaying credentials, starts an isolated loopback app process, checks the configured loopback core health route, logs in using the supported `/api/session` contract, then queries Cristian through `/api/query` if he is enabled. This makes read-only core/Qdrant queries and may invoke OpenAI generation if approved evidence is available. It exits with a distinct nonzero status if the route is unavailable or returns insufficient evidence, so a refusal is never reported as successful generation.

## What is implemented

- Access-code entry with a one-hour default signed, HttpOnly, SameSite session cookie (configurable from five minutes to two hours). The browser clears the visible transcript and unsent question on logout or session expiry; raw conversation history is not persisted in browser storage.
- Four labelled identities with explicit server-provided readiness states; unverified identities cannot be queried.
- Switching identities clears the visible conversation and interrupts existing avatar playback.
- Strict question request validation, server-side rate limiting, configurable Core upstream timeout for local inference, safe error handling, and filtered evidence references.
- Text answers and source references from the core. The current project has no approved personal media or avatar-rendering integration.

See [docs/CORE_INTEGRATION.md](docs/CORE_INTEGRATION.md) for the verified core contract, isolation boundary, deployment dependencies, and remaining avatar decisions.
See [docs/AVATAR_MEDIA_CONTRACT.md](docs/AVATAR_MEDIA_CONTRACT.md) for the media adapter boundary. No provider is configured.

## Individual written-consent boundary

Karen, Demian and Marcela remain unavailable for production queries and media until each person's own written consent has been individually verified and recorded in the signed metadata register. Setting `INVESTOR_VERIFIED_IDENTITIES` alone cannot make these identities operational. The application rechecks consent scope before text queries and before media generation/access. The signed registry contains only a SHA-256 evidence reference and authorization metadata; the written consent itself stays outside Git and the application repository. With no configured or valid registry, these identities remain blocked. Synthetic-only fixtures remain a separate test path and must not contain or derive from participant data.

Configure `VM_PARTICIPANT_CONSENT_REGISTRY_PATH` and `VM_PARTICIPANT_CONSENT_HMAC_KEY` only in the protected server environment after a consent has actually been received and verified. No consent records are supplied or implied by this repository.


## Emergency shutdown

Set `INVESTOR_EMERGENCY_SHUTDOWN=true` in the Investor server environment. The process latches the state until restart, aborts in-flight Core queries, cancels active media jobs, deletes session-owned protected media and revokes all in-memory sessions. New API routes return 503; only `GET /api/health` and `POST /api/session/end` remain available. Static UI assets remain served, but the browser cannot start a session.

The matching Core switch is `CORE_EMERGENCY_SHUTDOWN=true`. See the Core [emergency shutdown runbook](https://github.com/Somos-Felices/veridical-mind-core/blob/main/docs/EMERGENCY_SHUTDOWN_RUNBOOK.md). Cristian owns shutdown/restart authorization; turn the flag off only after written restart approval and a process restart. This does not replace host/ingress isolation, third-party credential revocation, Qdrant/backup review or verified deletion.


## Session privacy and Core memory cleanup

The browser transcript is cleared on logout or session expiry and is never written to browser storage. The server derives an opaque 24-character session ID from its signed HttpOnly cookie; this ID is never accepted from browser JSON. Each Core query trace is bound to that ID in memory only.

Logout, expiry, and emergency shutdown abort in-flight queries, cancel session media jobs, remove protected media, and request Core to delete that session's MRM trace/vector/source-reference records and media-job metadata. Core maintains a bounded logout tombstone so a query finishing after logout cannot recreate the trace. Other sessions remain isolated. The Investor health endpoint exposes only the count of pending Core cleanup requests; when Core is unavailable, the retry queue holds opaque session IDs only.

The persistent Core MRM JSONL and optional external telemetry are aggregate-only; they do not store query text, source identifiers, session identifiers or query vectors. No conversation transcript is persisted.
