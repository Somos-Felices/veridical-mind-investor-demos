# Approved Avatar Media Integration Boundary

This describes the app/server contract for a future approved media adapter. It does not select or integrate a provider. No image, voice, video, or transcript is sent to an external media service by the current app.

The response status vocabulary is `unavailable` (current, with `provider_not_configured`), `not_configured`, `processing`, `ready`, or `failed`, as applicable to a real adapter. The current UI supports only the unavailable state; a future adapter must add explicit processing and failure handling before enabling playback.

## Current response

The server response to a successful core query contains the grounded `answer`, `status`, and sanitized `sources`, plus:

```json
{"media":{"status":"unavailable","reason":"provider_not_configured"}}
```

The transcript remains the core answer. A future media response must not change the answer text, refusal status, or source references returned by the core.

## Server adapter contract

An approved server-side adapter may receive only the selected server-validated `identityRef`, grounded answer text, and sanitized source references. It must use only the portrait/video/voice assets and disclosure permissions authorized for that person. It must return media through a same-origin, session-protected app playback route; do not return arbitrary third-party URLs to the browser.

The eventual ready response shape is:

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

Only approved same-origin `/api/media/` paths are allowed. The media route must recheck the active session and demo authorization, stream an allowlisted media type, avoid caching private media publicly, enforce expiry and size limits, and never log signed media tokens or personal source content. The UI should retain the transcript and source list when playback fails, and expose native controls/replay only when a ready response is present. A returned video must be tested for synchronization before it is described as lip-synced.

## Approval and provider decisions

Before implementing an adapter, obtain written likeness/voice and content permissions, approved final scripts/transcripts, allowed usage and retention, and disclosure scope for each person. Then present provider cost, credential needs, data retention/training, residency, and deletion terms for explicit selection. Until those steps are complete, `provider_not_configured` is the correct state. No media provider credentials are required by the current app.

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
