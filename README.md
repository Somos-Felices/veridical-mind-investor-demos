# Veridical Mind Investor Preview

A private, responsive investor demonstration for two separate knowledge experiences. The app proxies questions to the existing Veridical Mind Core; it does not implement retrieval or generation itself.

## Run locally

Requirements: Node.js 20.6 or newer. There are no npm runtime dependencies. `npm start` reads the local `.env` file using Node's built-in environment-file support; the default bind address is `127.0.0.1`.

1. Copy `.env.example` to `.env` and set `INVESTOR_DEMO_ACCESS_CODE`, `INVESTOR_SESSION_SECRET` (at least 32 random bytes), `CORE_API_URL`, and `INVESTOR_DEMO_API_KEY` in the server environment. Never place these values in browser code.
2. Start the core API separately with its own approved server configuration and approved corpus IDs.
3. Run `npm start` and open `http://localhost:4173`.

Use `npm test` for the mocked proxy and security tests. They make no real core or OpenAI calls.

Run `npm run smoke:e2e` for an explicit local end-to-end check. It reads `.env` without displaying credentials, starts an isolated loopback app process, checks the configured loopback core health route, logs in using the supported `/api/session` contract, then queries both demos through `/api/query`. This makes read-only core/Qdrant queries and may invoke OpenAI generation if approved evidence is available. It exits with a distinct nonzero status if endpoints respond with insufficient evidence or no generation, so a refusal is never reported as successful generation.

## What is implemented

- Access-code entry with an eight-hour signed, HttpOnly, SameSite session cookie.
- Two labelled experiences; switching demo clears the visible conversation.
- Strict question request validation, server-side rate limiting, upstream timeout/error handling, and filtered evidence references.
- Text answers and source references from the core. The current project has no approved personal media or avatar-rendering integration.

See [docs/CORE_INTEGRATION.md](docs/CORE_INTEGRATION.md) for the verified core contract, isolation boundary, deployment dependencies, and remaining avatar decisions.
See [docs/AVATAR_MEDIA_CONTRACT.md](docs/AVATAR_MEDIA_CONTRACT.md) for the media adapter boundary. No provider is configured.
