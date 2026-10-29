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

An approved server-side adapter may receive only the selected server-validated `demoId`, grounded answer text, and sanitized source references. It must use only the portrait/video/voice assets and disclosure permissions authorized for that person. It must return media through a same-origin, session-protected app playback route; do not return arbitrary third-party URLs to the browser.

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
