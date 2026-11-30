# ADR: Core-authorized audiovisual conversation foundation

**Status:** Accepted for provider-neutral engineering; provider and live-use decisions remain blocked.
**Date:** 28 November 2026
**Target milestone:** 15 February 2027

## Decision

Use **Architecture A** as the primary system boundary: Core owns the transcript query, retrieval, evidence checks, MCG decision, and authorized response. Independent TTS and audio-driven rendering adapters receive only an A/B-authorized response. Category C does not reach TTS or the avatar renderer.

Keep **Architecture B** as a conditional rendering fallback. A provider can be considered only in an externally controlled audio/video rendering mode with its independent conversation generation disabled, Core-authored output supplied explicitly, and interruption, data handling, identity controls, and browser presentation measured. D-ID documents an “Echo” mode that streams externally produced audio to a lip-sync renderer while excluding user microphone audio and rejecting text/chat input; its Realtime overview also documents that LLM and TTS components can be omitted. This establishes a technical candidate interface, not a provider selection or approval. See [D-ID Echo Sessions](https://docs.d-id.com/docs/echo-sessions-quickstart) and [D-ID Realtime Overview](https://docs.d-id.com/docs/realtime-overview).

## Architecture comparison

| Concern | A — Core + separate TTS and renderer | B — Core + integrated rendering provider |
|---|---|---|
| Evidence authority | Direct and easy to enforce at the adapter boundary. | Preserved only if provider LLM/STT/TTS conversation modes are disabled or bypassed and only Core output is passed. |
| Incremental output | Interfaces support async audio chunks and frames; actual adapter compatibility remains unverified. | D-ID Echo documents streamed external audio and real-time avatar output over LiveKit. The provider's text-only and independent-track behavior needs an integration proof. |
| Lip synchronization | Renderer must align frames to TTS audio; no renderer is integrated yet. | Provider documents automatic lip-sync from submitted audio; no project measurement exists. |
| First audio / first video | TTS and renderer may start independently; a bounded queue allows backpressure. | Provider startup and track readiness add latency; D-ID docs warn that audio sent before tracks are ready may be dropped. |
| Interruption and recovery | Orchestrator cancellation, media cancellation, bounded queues, state recovery, and turn fencing are implemented; real adapters must honor them. | D-ID documents interrupt controls and reconnectable sessions. Provider-specific cancellation and session expiry must be tested. |
| Browser | Same-origin protected media paths and `requestVideoFrameCallback` acknowledgements are supported by the client foundation. | WebRTC/LiveKit can stream output; browser SDK compatibility, network behavior, and actual presentation acknowledgements remain untested. |
| CPU/GPU, cost, latency | SadTalker is a batch local prototype; live resource use and time-to-first-frame are unknown. Separate services increase deployment and synchronization work. | Less local rendering infrastructure, with provider cost, residency, retention, startup, and vendor lock-in. No price or latency is asserted here. |
| Identity-specific presentation | Requires separately authorized assets and a server-side identity binding. | Requires a separate approved provider avatar/agent per identity and explicit disclosure. No participant assets are configured. |

Architecture A is preferred because its response boundary is explicit and its adapters remain replaceable. Architecture B is a possible schedule fallback only after the provider demonstrates rendering-only operation with no autonomous answer path and owners approve the data transfer, assets, cost, and terms. Current information is insufficient to select a provider or claim that either architecture meets the February latency target.

## Existing implementation inventory

| Component | Repository/path | Existing implementation | Test evidence | Integration status | Missing work |
|---|---|---|---|---|---|
| Core retrieval, MCG, Category C suppression, MRM | Core: `src/service/query_service.py`, `src/mcg/gateway.py`, `src/mrec/retriever.py`, `src/mrm/logger.py` | Evidence-authorized query path; optional stage timestamps added for this foundation. | Core unit and acceptance suites; Phase 7 synthetic integration uses in-memory Qdrant. | `INTEGRATED`; `TESTED` | No live audiovisual endpoint or live turn measurement. |
| Investor text experience and Core proxy | Investor: `public/index.html`, `public/app.js`, `server.mjs` | Session-protected text query, server-side demo selection, evidence display. | `npm test`; 22 tests at this sprint. | `INTEGRATED`; `TESTED` | Live microphone/ASR and provider media are not configured. |
| Conversation lifecycle and Core bridge | Core: `src/avatar/session.py`, `src/avatar/orchestrator.py` | State machine, server identity resolver, finalized transcript bridge, cancellation, timeout and turn fencing. | `tests/unit/test_avatar_primitives.py`; `tests/acceptance/test_phase7_avatar_synthetic.py`. | `IMPLEMENTED`; `TESTED` | Not wired to a production voice route or approved corpus mappings. |
| Microphone/VAD/ASR contracts | Core: `src/avatar/contracts.py`, `src/avatar/input.py` | Provider protocols and coordinator; partial transcripts never query Core. | Synthetic microphone/VAD/ASR test. | `IMPLEMENTED`; `TESTED` | Real browser capture and approved ASR adapter are absent. |
| TTS and avatar renderer contracts | Core: `src/avatar/contracts.py`, `src/avatar/synthetic.py` | Async chunk/frame contracts, cancellation and deterministic fakes. | Synthetic supported-response and failure tests. | `IMPLEMENTED`; `TESTED` | Real TTS and rendering adapters require provider and media approvals. |
| Audio/video synchronization and timing | Core: `src/avatar/sync.py`, `src/avatar/metrics.py`; Investor: `public/avatar-client.mjs` | Sequence checks, gap/drop counts, playback acknowledgements, sync tolerance, monotonic stage durations and metric aggregation. | Core and Node synthetic tests. | `IMPLEMENTED`; `TESTED` | No production sample, clock-offset calibration, acoustic loopback, or live video stream. |
| Browser playback adapter | Investor: `public/avatar-client.mjs`, `public/app.js`, `public/avatar.css` | Conditional same-origin playback only for authorized A/B responses; abort, visibility/network cancellation and frame acknowledgements. Current response remains `provider_not_configured`. | `test/avatar-client.test.mjs`; served through the app's restrictive CSP. | `IMPLEMENTED`; `TESTED`; conditionally `INTEGRATED` | No media route or provider-backed response; no browser-originated MRM acknowledgement path. |
| SadTalker/OpenVoice experiment | Workspace: `talking-avatar-prototype/`, `avatar-prototype-final/` | README describes a fictional portrait/test voice and a generated seven-second video. SadTalker consumes an audio file and writes a video; OpenVoice is a batch conversion path. | Prototype README and validation report; no live-session tests. | `PROTOTYPE_ONLY` | Batch pipeline is not a real-time audio/video transport and is not connected to Core. |
| SadTalker source/model folders | Workspace: `SadTalker/`, prototype `SadTalker/`, `models/`, `results/` | Model/source and generated-output folders exist. Media/model contents were not opened. | No live test evidence located. | `UNVERIFIED`; prototype source is `PROTOTYPE_ONLY` | Asset authorization, local runtime setup, live streaming, and resource measurement. |
| WebRTC/WebSocket live transport | Core and investor repositories | No project-owned live voice/avatar transport located. D-ID's docs describe LiveKit/WebRTC as an external option. | No in-repository tests. | `MISSING` | Choose and approve a transport and test reconnection, backpressure, and presentation clocks. |
| Deployment package | Workspace: `vm-deployment-package/`; Core deployment files | Docker/Compose deployment preparation exists for Core and the investor app. | Existing deployment validation docs/scripts; not run in this sprint. | `IMPLEMENTED`; not AV-integrated | Approved hosting, TLS, secrets, media transport, scaling, and operations. |

No component was classified `LIVE_VERIFIED`. The generated talking-head video is prerecorded output from a batch inference, not a live conversational avatar.

## Provider-neutral implementation

Core's `src/avatar/` package supplies the session manager, input protocols, server-side identity resolver, `QueryService` authorization bridge, streaming TTS/renderer contracts, synchronizer, metrics collector, synthetic fakes, and orchestrator. `IdentityResolver.from_environment()` requires distinct corpus IDs, demo permissions, and user-facing disclosure labels for Cristian, Karen Neumann, Demian Müller, and Marcela Thais. Missing or duplicate configuration fails closed. The current repositories do not contain approved mappings, so this resolver is not activated for any real participant.

The browser adapter refuses Category C, non-generated responses, external URLs, and media without first-intelligible-audio timing metadata. It aborts old playback on interruption, sign-out, tab hiding, network loss, and newer turns. Browser timing remains in its own clock domain unless an offset is measured; the system returns no cross-clock E2E value without that offset.

MRM remains the audit system. Core traces are enriched in memory with session/turn/identity references, Core run, stage times, provider status, synchronization, drops, underruns, and failure classification. The existing JSONL logger appends only redacted aggregate audiovisual metrics; it omits run, corpus, evidence, source, session, turn, identity, transcript, and media payload values.

## Synthetic validation and limits

The supported test uses in-memory Qdrant and actual `QueryService`, MCG, retrieval, and MRM code, followed by deterministic TTS, renderer, and presenter fakes. It checks Category C suppression; approved, unapproved, revoked, superseded, cross-corpus, invalid-identity, and unsupported cases; provider failures/timeouts; sync mismatch; interruption; duplicate final events; and recovery.

Synthetic timestamps validate the code paths only. They are not provider latency, quality, lip-sync accuracy, CPU/GPU, or user-experience results. No real microphone, ASR service, participant media, TTS service, avatar service, WebRTC session, production corpus, or live browser presentation was used.

## External dependencies and milestone

- Written individual voice/likeness and media-use permissions; approved scripts and participant assets.
- Approved FMT factual corpus and identity-to-corpus mapping; separate corpus approval/configuration for Karen, Demian, and Marcela.
- Provider selection, API credentials, privacy/retention/residency review, spending approval, and deployment authorization.
- Live end-to-end measurement: first intelligible audio and corresponding presented video, p50/p95, cold/warm starts, synchronization, dropped frames, underruns, failures, timeout and cancellation rates.
- Cristian's final audiovisual acceptance. p95 ≤ 3 seconds remains proposed, not binding, until he approves it.

The 15 February 2027 deadline remains in force. No latest safe decision dates can be calculated from the inspected project records. Engineering foundation is ready for approved integration, but the critical path still includes source/identity approvals, provider and privacy decisions, participant permissions, real streaming integration, and live acceptance.
