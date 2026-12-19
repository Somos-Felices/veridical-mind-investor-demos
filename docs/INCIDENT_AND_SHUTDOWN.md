# Veridical Mind Investor — Incident and Emergency Shutdown

**Version:** 1.0 (operational draft)  
**Date:** 19 December 2026  
**Scope:** Internal demo now; target operational procedure before any external beta.

## Authority

**Cristian — project owner**
- Owns source and participant approvals, participant revocations, emergency shutdown and restart authorization.
- Determines incident severity and whether the application may resume after containment.

**Technical operations — Yashas**
- Owns monitoring, technical containment, investigation, backup/restore execution and the incident record.
- May immediately disable a feature, identity or service to contain a suspected security or data-exposure incident.
- Must notify Cristian. A technical operator does not independently re-enable production access after an emergency shutdown.

## Trigger conditions

Escalate immediately for:
- Unauthorized identity/corpus access or cross-avatar evidence exposure.
- Participant permission revoked but source/media remains accessible.
- Private material sent to an unapproved LLM, voice, avatar or other processor.
- Exposed credential, session secret, API key, suspicious administrator access or account takeover.
- Raw audio/video retained unexpectedly.
- Unapproved personal memory or transcript persisted across sessions.
- Unsupported medical or clinical claim appearing in the user experience.
- Data integrity failure, source tampering, malware or unexplained service compromise.

## Immediate containment sequence

1. **Disable exposure:** disable affected identity/route. If scope is unknown or cross-identity, block the whole Investor ingress and stop external traffic.
2. **Stop generation/media:** set Core `LLM_PROVIDER=off`; disable TTS/avatar adapters and cancel active generation/media jobs.
3. **Revoke access:** invalidate active sessions, disable affected accounts and deny new login/query requests.
4. **Revoke credentials:** rotate or revoke exposed Core bearer keys, session-signing keys, provider tokens and administrative credentials. Reissue only through the approved secret manager.
5. **Isolate affected components:** stop the affected app/Core service if necessary. Preserve relevant storage for investigation; do not delete logs/collections blindly.
6. **Protect participant data:** enforce source/participant revocation and prevent further retrieval or media access. Delete or quarantine exposed copies under the owner-directed incident plan.
7. **Notify Cristian:** send incident reference, UTC detection time, systems/identities involved, known scope, containment already applied, data/provider exposure status and decision required.

## Evidence and communications

Maintain a minimal incident record:
- Incident ID and UTC timeline.
- Affected service, app version/commit and identity/corpus references.
- Safe request/correlation IDs and provider request IDs where actually available.
- Detection source, actions, actor and outcome.
- Data categories and whether a third party received them.
- Cristian's instructions and restart approval.

Do not place passwords, API keys, bearer/session cookies, MFA seeds/codes, recovery codes, raw prompts/responses, source excerpts, transcripts, raw audio or raw video in the incident log. Keep necessary forensic artifacts encrypted and access-limited. Never invent a provider request ID, usage count or spend figure if the provider did not return it.

## Recovery and backups

- Encrypt backups and restrict decryption/access to named operators.
- Back up only approved application configuration and approved source data.
- Do not back up personal session memory, raw A/V, or unrestricted query/answer transcripts.
- Record backup time, scope, encryption/key reference and integrity result.
- Before restoring a collection or database, replay participant revocations, source revocation/supersession tombstones, account disablement, role changes and deletion state so removed material does not reappear.
- Verify restore integrity, source/corpus isolation, permissions, session revocation, deletion behaviour, provider gates and regression tests.
- Document deletion from active systems and define backup expiry/purge; do not claim deletion completion before each store/processor/backup layer is checked.

## Restart gate

Service or capability may resume only when:
1. Root cause is understood and contained.
2. Compromised keys/credentials are rotated and old credentials demonstrably rejected.
3. Participant approvals, account states, roles and corpus/source bindings are revalidated.
4. Revocations and deletion have been replayed and verified.
5. Monitoring, backup/restore and incident-specific regression tests pass.
6. A written restart approval is received from Cristian.

**Default:** when uncertainty remains, keep the affected feature disabled. Availability never overrides participant consent, corpus isolation, confidentiality or the owner's emergency shutdown authority.
