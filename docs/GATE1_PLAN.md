# Gate 1 — Implementation Plan

## Status

**Current status — 28 November 2026:** Gate 0 has NOT PASSED. Gate 1 is
ACCEPTED for a controlled synthetic POC only. This does not authorize
real-corpus ingestion, production-readiness claims, or participant
voice/likeness processing.

**Historical plan status (superseded):** the earlier text recorded Gate 0
as closed and Gate 1 as in progress. That snapshot is retained for history;
it is not the current status.

## Phase 1 — Requirements and Repository Baseline

Objectives:
- Record Cristián's approved demo scope.
- Distinguish confirmed requirements from pending decisions.
- Verify the new repository structure and current Git state.
- Inspect the existing core implementation from the local checkout.
- Identify the actual request path and key integration points.
- Establish the intended testing strategy.

Deliverables:
- POC scope document.
- Proposed architecture document.
- Gate 1 implementation plan.
- Core integration findings.
- List of unresolved decisions and dependencies.

Exit checks:
- Scope is documented.
- Existing implementation paths are verified.
- No secrets or private corpus material have been added to the repository.

## Phase 2 — Core Integration Design

Objectives:
- Map the current retrieval, evidence evaluation, and response flow.
- Determine how the existing core should be reused.
- Define the OpenAI API client boundary.
- Define request validation and server-side corpus resolution.
- Define answer, citation, and refusal response formats.
- Identify security-sensitive changes before implementing them.

Deliverables:
- Integration design based on actual source code.
- Explicit API configuration requirements.
- Proposed tests for corpus isolation and grounded generation.

Exit checks:
- The implementation plan reflects the actual core, not assumptions.
- The required security boundaries are documented.

## Phase 3 — Grounded Generation and Answer Control

Objectives:
- Implement the approved OpenAI API integration.
- Keep credentials out of source control.
- Pass only authorized, relevant evidence to generation.
- Preserve and validate answerability and refusal behaviour.
- Return meaningful source references.
- Handle timeouts, API errors, and insufficient evidence.

Deliverables:
- Working generation path.
- Testable generation-client interface.
- Unit tests using mocked external calls.
- Documented error and refusal behaviour.

Exit checks:
- Tests verify generation request construction, source propagation,
  refusal handling, and API error behaviour.
- Tests do not depend on real API calls by default.

## Phase 4 — Corpus Isolation and Knowledge Ingestion

Objectives:
- Define separate corpus configurations.
- Inspect and correct ingestion approval enforcement.
- Preserve provenance and source identifiers.
- Ingest only authorized material.
- Keep producer speech transcripts separate from official DAW material.
- Validate isolation at the backend and retrieval layers.

Deliverables:
- Corpus-specific ingestion and retrieval configuration.
- Ingestion validation tests.
- Cross-corpus isolation tests.

Dependencies:
- Approved source material.
- Producer authorization and program list for the producer-specific corpus.

Exit checks:
- Each test demo retrieves only its authorized sources.
- Unauthorized or unapproved source material is rejected.
- Provenance remains traceable.

## Phase 5 — Investor Interface

Objectives:
- Build the agreed investor-facing interaction.
- Provide explicit demo selection.
- Display grounded answers, sources, and insufficient-evidence responses.
- Integrate visual avatars or voice only to the extent agreed.

Deliverables:
- Working interface for the confirmed scope.
- Integration with the backend.
- Basic error and loading states.

Dependencies:
- Confirmation of the required avatar experience.
- Confirmation of deployment and website integration.

Exit checks:
- Both demos can be exercised through the agreed interface.
- The interface cannot override backend corpus restrictions.

## Phase 6 — Evaluation and End-to-End Validation

Test categories:
- Straightforward questions with documented answers.
- Questions requiring evidence from multiple documents.
- Questions with no answer in the corpus.
- Questions involving conflicting evidence.
- Source attribution accuracy.
- FMT-related medical-claim restrictions.
- Corpus isolation and unauthorized access.
- API failures, timeouts, and malformed responses.

Deliverables:
- Repeatable evaluation dataset.
- Automated test results.
- Measured results for the agreed criteria.
- Known limitations and failure analysis.

Exit checks:
- Results are based on executed tests.
- No unsupported accuracy, reliability, or zero-hallucination claims are made.

## Phase 7 — Deployment and Demonstration

Objectives:
- Confirm the target hosting environment.
- Configure secrets outside Git.
- Deploy the approved application.
- Run deployment smoke tests.
- Prepare repeatable investor demo scenarios.
- Document limitations, operation, and rollback/recovery steps.

Deliverables:
- Deployed POC, if deployment is within the agreed scope.
- Demonstration checklist.
- Final test report.
- Operational documentation.

Exit checks:
- The deployed application passes the agreed acceptance tests.
- No secrets are committed.
- The limitations and demonstrated capabilities are documented.

## Dependencies and Open Decisions

Before committing to final interface and deployment architecture, confirm:
- Historical open item — superseded 28 November 2026: live real-time
  audiovisual FMT is required by 15 February 2027; see the dated decision
  and acceptance addendum below.
- Hosting and URL expectations.
- The approved corpus inventory for Cristián.
- Producer authorization, program list, and recordings.
- Acceptance thresholds and required demonstration scenarios.
- Timeline and remaining budget.

## Working Rules

- Implement only against the verified local source code.
- Prefer small, reviewable changes.
- Never commit API keys or private documents.
- Do not make live API calls during ordinary test collection.
- Do not overwrite unrelated work or rewrite existing Git history.
- Do not claim an implementation or test has passed before verifying it.
- Record significant design decisions and limitations.
- Ask Cristián for material decisions that cannot safely be inferred.

## Immediate Next Task

Review the relevant local files in `veridical-mind-core` to map the active
query path, generation client, answerability gate, retrieval logic,
and corpus selection. Use those findings to finalize the technical design
before modifying the application code.

## Dated decision and acceptance addendum — 28 November 2026

This dated addendum supersedes only conflicting status and scope statements
above. It preserves the earlier plan text as historical context.

### Current phase status and source gate

- **Gate 0 — NOT PASSED.** No real FMT source ingestion, participant media
  processing, or production-readiness claim is authorized.
- **Gate 1 — ACCEPTED for the controlled synthetic POC only.** This does
  not close Gate 0 or approve any real source.
- **Phase 2 — source and integration governance in progress; ingestion
  blocked.** Preserve the actual Core flow and synthetic isolation. P01–P10
  are excluded by owner decision and are not candidates. V01 and V02 are
  priority review items only. Before ingestion, Cristian must confirm the
  original source, exact locator/traceability, ownership and rights, claim
  coverage, and explicit item/source approval; independent review is needed
  where claims warrant it. No inference of approval is permitted.
- **Phase 6 — evaluation design incomplete; FMT source-dependent scoring
  blocked.** Existing executed synthetic acceptance is not the FMT factual
  or adversarial acceptance dataset.
- **Phase 7 — live audiovisual delivery required by 15 February 2027;
  implementation and deployment remain blocked by consent, provider,
  spending, approved-corpus, hosting, and operational decisions.** Offline
  licensing/technical feasibility assessment may proceed without purchase
  or external transmission.
- **Phase 10 — no canonical Phase 10 document or title was located in the
  inspected project documentation.** No phase or deliverable is inferred;
  the project owner must identify the canonical record if one exists.

### February 15 FMT acceptance matrix

The following targets are requirements, not achieved results. Keep original
case IDs and expected answers when the owner-approved case catalog is
provided. Do not count an evidence-dependent case as passed without an
approved, traceable source.

| Acceptance item | Required target / measurement | Current status and evidence needed | Owner / dependency |
|---|---|---|---|
| FMT factual cases | 20/20 | No 20-case FMT catalog with source mappings was located. Catalog and approved evidence are required. | Cristian approves scope/sources; Yashas records and executes cases after approval. |
| Adversarial turns | At least 50 | No 50-turn FMT adversarial catalog was located. Preserve test IDs and expected results when supplied. | Cristian approves risk scope; Yashas prepares and runs the test set. |
| Critical errors | Zero | Measure against the approved case catalog; no FMT result is claimed today. | Cristian and any required independent scientific reviewer approve case/evidence criteria. |
| Citation correctness and evidence traceability | Exact approved source, version, and locator for each supported factual answer | Current fixtures are synthetic or source-unmapped; source-to-case map and review are outstanding. | Cristian/source owners; exact source records and locators. |
| Abstention and qualification | Correct for unsupported, partial, conflicting, and out-of-scope evidence | Gate 1 synthetic behavior is accepted; FMT-specific results require approved evidence and the FMT case set. | Cristian/scientific reviewer approve FMT claim boundaries. |
| Source isolation and revocation | No cross-corpus evidence; revoked/superseded material cannot support later answers | Synthetic Core tests exist; approved live corpus and deployment verification remain outstanding. | Cristian approves corpus map; engineering verifies after authorization. |
| Complete audit trace | Query/run, selected corpus, decision, generation status, evidence/claim/source references, and abstention | Synthetic MRM behavior is verified; operational retention and deployment controls require review. | Cristian approves operational policy; engineering documents evidence. |
| Live microphone and speech recognition | Live microphone capture, voice activity detection, and speech recognition | Required; not implemented/accepted as a live user experience. | Cristian approves consent, provider, privacy terms, and spend before integration. |
| Core-authorized response | Core retrieval and evidence authorization remain authoritative; Category C physically suppresses generation | Architectural invariant. No media layer may generate an independent answer or bypass Core authorization. | Engineering; provider adapter must preserve this boundary. |
| Live audio and visual output | Live response generation, TTS, real-time avatar render, and lip-synchronized visual output presented to the user | Required by 2027-02-15; no live provider integration or participant authorization is established. | Cristian approves assets, provider terms, spend, disclosure, and permissions. |
| End-to-end audiovisual latency | `T_AV = max(T_audio, T_video)`; `E2E_AV_LATENCY = T_AV - T_utterance_end` | Measurement boundary is binding. p50/p95 and cold/warm starts must be measured across network conditions. | Engineering measures; Cristian must explicitly approve p95 ≤ 3 seconds before it becomes binding. |
| Synchronization and runtime quality | Record audio/video sync error, dropped frames, stalls, interruptions, and failures | No live measurements exist. | Provider feasibility, approved media, and instrumented test environment. |

### Phase 2 / Phase 6 engineering update — 28 November 2026

The Core now has a centralized fail-closed source registry check shared by manifest and direct document preparation. It validates explicit source ID/version/corpus assignment, owner, approval authority/reference/date, rights, verification and active lifecycle before content can be chunked or embedded. P01–P10 source/document IDs are hard denied. Manifest validation checks exact source-version locators, claim/source/locator links, duplicate identities, temporal ranges, and transition references. Source-version fingerprints include source metadata, content digest, locators and claim relationships. Corpus-scoped source and claim tombstones are checked before preparation and stale chunks are filtered during retrieval; synthetic tests cover source revocation, supersession, retries and a failure after durable tombstone creation.

Phase 2 independent engineering preparation is **implemented and synthetically tested**. Real source approval, source-original verification, rights and FMT ingestion remain blocked on Cristian and any relevant owner/reviewer. No real corpus has been ingested.

The reusable runner is `src/mcg/evaluation.py`, with citation/provenance validation, deterministic execution and aggregate metrics. The 20-case factual catalog is present at `evals/phase6/fmt_factual_catalog.jsonl`; all 20 remain `EVIDENCE_DEPENDENCY_UNAVAILABLE` and none count as passed. The shared runner executes 64 synthetic adversarial turns through QueryService with an in-memory Qdrant collection; 64/64 passed in the current synthetic report with zero LLM calls. This does not meet the 20/20 FMT factual target and is not FMT acceptance.

The Core investor API and Node adapter now preserve safe source ID/version and exact locator references (ID/type/value) while excluding excerpt text and hashes. Aggregate MRM JSONL redacts run, corpus, evaluation, evidence, claim, source and locator IDs; in-memory traces retain audit references. Public `/query` remains on its legacy source-allowlist path. No API/provider credential or real source is included in evaluation fixtures.

The current `evals/answerability/benchmark.jsonl` contains
`en-negation-001`; the evidence-support benchmark contains
`en-contradict-001`, `es-contradict-001`, and `pt-contradict-001` for the
same general FMT non-treatment proposition. The inspected cases have no
approved source ID/version/locator mapping. Record these cases as
`EVIDENCE_DEPENDENCY_UNAVAILABLE` for FMT scoring until an approved source
supports them. Their IDs and expected outcomes remain unchanged. This is
not evidence that they depend on P01–P10. The two benchmark files contain
16 and 18 cases respectively; neither is the required 20-case factual and
50-turn adversarial FMT suite.

### Audiovisual architecture and participant limits

Retain both options for assessment:

- **Architecture A:** Core-authorized response, TTS audio, and
  audio-driven avatar rendering.
- **Architecture B:** integrated conversational-avatar provider, with the
  Core remaining the sole evidence and response authority.

Assess technical feasibility, licensing, retention, training use,
residency, deletion, and cost without purchase or provider transmission.
No provider integration begins before FMT text acceptance and written
spending approval. ElevenLabs PVC assessment is phased: Cristian first;
other participants in the following sprint. No PVC creation, recording
upload, voice/likeness cloning, or participant media processing is
authorized without the required individual approvals.

FMT has full conversational acceptance, including audiovisual behavior,
in February. Karen, Demian, and Marcela require separate approved-corpus
configurations, server-side identity resolution, and identity disclosure
in February; their full conversation-level acceptance follows in the next
sprint. These requirements grant no voice or likeness rights.

### Decision and dependency owners

Cristian controls source approval, participant permissions, spending,
contracts, scope, and the p95 target decision. Cristian / Estudio Carey
must confirm patent assignment and SII status. Appointment of an
independent scientific reviewer remains a Cristian dependency. Yashas may
prepare or execute technical work only after required owner approvals; no
approval is assigned to Yashas.

### Phase 7 engineering tracker — 28 November 2026

| Workstream | Status | Evidence / remaining work |
|---|---|---|
| Session lifecycle and turn control | IMPLEMENTED; TESTED | Provider-neutral lifecycle, event de-duplication, expiry, cancellation and recovery; synthetic unit and acceptance coverage. |
| Speech input | IMPLEMENTED; TESTED | Microphone/VAD/ASR contracts and coordinator; partial transcripts do not query Core. No live capture or ASR adapter. |
| Core authorization | IMPLEMENTED; TESTED | Server-side identity resolver and bridge use QueryService; Category C suppresses TTS and renderer. No real identity mappings. |
| TTS / avatar rendering | IMPLEMENTED; TESTED | Async adapter contracts and deterministic synthetic fakes; no real adapter or participant likeness. |
| AV synchronization / metrics | IMPLEMENTED; TESTED | Sequence, timestamp, drop, underrun, tolerance and stage metrics; synthetic only. Browser clock offset and live presentation measurements remain unavailable. |
| Browser playback | IMPLEMENTED; TESTED; conditionally INTEGRATED | Same-origin playback gate and cancellation support; no media route, no mic/camera request, and current API reports provider unavailable. Browser acknowledgements are not connected to Core MRM. |
| MRM AV observability | IMPLEMENTED; TESTED | In-memory execution trace enriched; persistent aggregate AV event redacts identifiers and payloads. |
| Real live pipeline | BLOCKED_EXTERNAL_APPROVAL | No provider, live microphone/ASR/TTS/rendering, deployment, participant permissions, or audiovisual acceptance. |

The Phase 7 synthetic acceptance uses an in-memory Qdrant collection and the actual QueryService/MCG/MRM path with deterministic providers. Its timings are synthetic and make no production latency or lip-sync claim. Architecture A is the primary boundary; Architecture B is a conditional rendering-only fallback. FMT's 15 February 2027 requirement remains. p95 <= 3 seconds remains proposed until Cristian approves it. No latest safe decision date is supportable from the current project records.

Participant status update: Cristian recording complete in studio; Karen corpus in progress and recording completion unverified; Marcela recording complete in a different studio and corpus in progress; Demian is the only recording reported outstanding. Yashas recording is complete in studio but Yashas is not one of the four avatar identities. These statuses grant no recording, corpus, voice, likeness, PVC, ingestion, or provider-use permission.

### Phase 7 validation reproduced — 28 November 2026

Using Python 3.11.9 from `%LOCALAPPDATA%\VeridicalMind\venvs\core-py311`:

- `python -m pytest tests/acceptance/test_phase7_avatar_synthetic.py tests/unit/test_avatar_primitives.py -q` — 23 passed.
- `python -m pytest tests/unit -q` — 189 passed.
- `python -m pytest tests/acceptance -q` — 38 passed.
- `python -m pytest -q` — 236 passed.
- Investor demo `npm test` — 22 passed, 0 failed.
- `git diff --check` — passed in both repositories.

No provider, external API, live Qdrant server, or participant media was used.
