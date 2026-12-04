# Approved Avatar Media Integration Boundary

This describes the app/server contract and protected playback path. It does not select or integrate a provider. The production entry point does not register a media adapter, and no image, voice, video, or transcript is sent to an external media service by the current app.

The response status vocabulary is `unavailable` (current, with a reason), `ready`, and failure states. `INVESTOR_MEDIA_ENABLED=true` alone cannot enable media: `createServer` also requires a trusted adapter registration. The production entry point currently provides none. Deterministic tests inject an in-process adapter to verify media authorization, session protection, expiry, and browser acknowledgements; this does not enable production media.

## Current response

The server response to a successful core query contains the grounded `answer`, `status`, and sanitized `sources`, plus:

```json
{"media":{"status":"unavailable","reason":"provider_not_configured"}}
```

The transcript remains the core answer. A future media response must not change the answer text, refusal status, or source references returned by the core.

## Server adapter contract

An approved server-side adapter may receive only the selected server-validated `identityRef`, grounded answer text, and sanitized source references. It must use only the portrait/video/voice assets and disclosure permissions authorized for that person. It must return media through a same-origin, session-protected app playback route; do not return arbitrary third-party URLs to the browser.

With an approved adapter registered, the ready response shape is:

```json
{
  "media": {
    "status": "ready",
    "videoUrl": "/api/media/<opaque-session-bound-id>",
    "audioUrl": "/api/media/<opaque-session-bound-id>",
    "captionsUrl": "/api/media/<opaque-session-bound-id>"
  }
}
```

Only same-origin `/api/media/` paths are allowed. The implemented route rechecks the active session and media owner, serves allowlisted media types, sets private no-store headers, and enforces expiry and a 24 MB asset limit. `POST /api/media/ack` binds playback metrics to the active session, identity, turn, and media item, then forwards only allowlisted aggregate metrics to Core MRM. The UI retains the transcript and source list when playback fails. Browser media timing is not a measured end-to-end Core latency unless clock domains are aligned. A returned video must be tested for synchronization before it is described as lip-synced.

Media settings are server-only: `INVESTOR_MEDIA_ENABLED` defaults to `false`; `INVESTOR_MEDIA_TTL_MS` defaults to 300000; `INVESTOR_MEDIA_TIMEOUT_MS` defaults to 15000; and `INVESTOR_MEDIA_MAX_ENTRIES` defaults to 256. The production server registers no adapter. A real adapter must be reviewed, approved, registered server-side, and tested with approved assets before playback is available.

### Storage and job lifecycle

`InMemoryProtectedMediaStore` is the implemented storage adapter. It bounds entry count, copies validated bytes, expires assets, deletes per turn or session, and scrubs buffers on deletion. `/api/health` explicitly reports that storage is in-memory and non-durable. It is suitable for the current single-process deployment; a replacement backend must implement the same ownership, expiry, MIME/size and deletion behavior before horizontal scaling.

Provider adapters may return a byte buffer or an async iterable for each media type. The server consumes iterable chunks with backpressure, checks cancellation and the 24 MB per-asset limit as bytes arrive, then stores the validated asset behind the protected route. It does not pass provider URLs through to the browser.

Generation jobs are bounded, in-process and session-owned. `GET /api/media/jobs/<turnId>` reports state; `POST /api/media/jobs/<turnId>/cancel` aborts only the owning session's active provider signal. Session logout aborts that session's jobs and deletes its media. Browser terminal acknowledgements update job state and delete its media. These process-local records are not a durable distributed queue.

The browser's `video_frame_presented` event is normalized to the first-frame metric while preserving its event stage. Audio/video ACKs, interruptions, completion and playback failures are authenticated against the media ID, session, identity and turn before the app forwards aggregate telemetry to the Core presentation endpoint. Browser-clock timestamps remain separate from Core monotonic stages; no cross-clock latency is computed without an offset measurement.

## Approval and provider decisions

Before registering an adapter, obtain written likeness/voice and content permissions, approved final scripts/transcripts, allowed usage and retention, and disclosure scope for each person. Then present provider cost, credential needs, data retention/training, residency, and deletion terms for explicit selection. Until those steps and adapter integration are complete, media remains unavailable. No media provider credentials are required by the current app.

## Owner audiovisual requirement — 28 November 2026

By 15 February 2027, the FMT experience is required to provide a realistic,
fully live conversational avatar with live microphone capture, voice
activity detection and speech recognition, Core retrieval/evidence
authorization, live response generation, text-to-speech, real-time video
avatar rendering, and lip-synchronized visual output. Static-image audio,
prerecorded clips, and talking-head mockups do not meet acceptance.

The Core remains the sole evidence and response authority. The media
adapter receives only the Core-authorized grounded response and sanitized
source references; it must not make an independent answer or bypass the
Core's Category C generation suppression. Preserve both architecture
options for feasibility assessment: (A) Core-authorized response with TTS
and audio-driven avatar rendering, and (B) an integrated conversational
avatar provider with the Core still authoritative. Assess provider terms
and feasibility without purchase, external transmission, or integration.

Measure the user-visible response boundary as follows:

- `T_audio`: first intelligible response audio actually presented.
- `T_video`: first corresponding synchronized visual frame actually
  presented.
- `T_AV = max(T_audio, T_video)`.
- `E2E_AV_LATENCY = T_AV - T_utterance_end`.

Track p50 and p95 latency, cold and warm starts, network conditions,
audio/video synchronization error, dropped frames, stalls, interruptions,
and failures. The proposed p95 ≤ 3-second target is not binding until
Cristian explicitly approves it. No provider integration may begin before
FMT text acceptance and written spending approval. ElevenLabs PVC review is
phased: Cristian first, then the other participants in the following
sprint. No PVC creation, participant recording upload, or voice/likeness
cloning is authorized without the required approvals. FMT has full
conversation-level audiovisual acceptance in February; Karen, Demian, and
Marcela have separate approved-corpus configuration, server-side identity
resolution, and identity disclosure in February, with full conversation-
level acceptance in the subsequent sprint.

### Participant recording and corpus state — 28 November 2026

| Participant | Recording | Corpus |
|---|---|---|
| Cristian | Completed in studio | FMT |
| Karen | Not identified as outstanding; completion unverified | In progress |
| Marcela | Completed in a different studio | In progress |
| Demian | Outstanding; only recording reported outstanding | Status to confirm |
| Yashas (not an avatar identity) | Completed in studio | Not applicable |

Recording completion and corpus progress are separate tracking fields.
Neither completion nor a studio location is permission to ingest media,
create a PVC, clone voice/likeness, upload to a provider, or use media
commercially. Individual written permissions and provider approvals remain
required.

The four avatar identity bindings remain Cristian, Karen, Demian, and Marcela.
Yashas's recording status does not create an avatar identity or permission.
