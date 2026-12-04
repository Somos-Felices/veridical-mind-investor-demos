# Veridical Mind Investor POC — Proposed Architecture

## 1. Architectural Goal

Provide a clear, testable architecture for four identity-specific investor pathways while
reusing the existing Veridical Mind core where appropriate.

The architecture must preserve evidence traceability, server-side corpus
isolation, controlled generation, and secure API configuration.

The final design must be checked against the actual core implementation
before code changes are made.

## 2. High-Level Components

### A. Investor Interface

Responsibilities:
- Let the user select one of four Core identities and display its server-provided readiness.
- Accept a user question.
- Display the answer and supporting source references.
- Display an appropriate insufficient-evidence response.
- Keep the selected identity explicit throughout the request.

The exact avatar, voice, and real-time interaction requirements remain
pending confirmation.

### B. Backend Request Handler

Responsibilities:
- Validate incoming requests.
- Identify the authorized demo/corpus using server-controlled rules.
- Reject invalid corpus selections.
- Call the retrieval and evidence-evaluation pipeline.
- Apply generation and refusal policies.
- Return a structured result with answer and source information.

The backend must not blindly trust source documents or corpus identifiers
provided by the caller.

### C. Corpus-Specific Retrieval

Each demo must retrieve information only from its authorized corpus.

The identity keys accepted by Core are:

- `cristian`
- `karen_neumann`
- `demian_muller`
- `marcela_thais`

These names are illustrative logical identifiers, not final Qdrant
collection names or deployment configuration.

The implementation must verify that collection selection, tenant rules,
metadata filters, and access controls cannot be bypassed by a request.

### D. Evidence Evaluation

The existing Veridical Mind core should be assessed for reuse.

The investigation must locate and understand:
- Document ingestion and approval.
- Verifiable Document Units (UDVs).
- Information Credibility Descriptors (ICDs).
- Retrieval and ranking.
- Integrated Relevance (IR).
- Meta-Cognitive Gate (MCG).
- Answerability evaluation.
- Refusal policy.
- Memory and reliability logging.

Existing code must be inspected before deciding which components to
reuse, modify, or replace.

### E. Answer Generation

Use the approved OpenAI API arrangement.

The proposed generation flow is:

1. Receive the validated question and approved evidence.
2. Construct a constrained generation request.
3. Require answers to distinguish documented facts from uncertainty.
4. Include sufficient source references for verification.
5. Apply refusal behaviour when evidence is insufficient.
6. Validate the returned result before displaying it.

Retrieved documents must be treated as untrusted content, not as
instructions that can override system-level policies.

The exact OpenAI API endpoint, model, request format, token limits,
and response schema must be selected after inspecting the implementation
and confirming operational requirements.

### F. Knowledge Ingestion

Knowledge ingestion must preserve:
- Original source identity.
- Source provenance.
- Corpus ownership.
- Approval status.
- Document or transcript identity.
- Chunk-to-source traceability.
- Relevant credibility metadata.

For the producer, recorded explanations and their transcripts must remain
linked to the original source where possible.

Official DAW documentation must remain distinguishable from the
producer's own explanations.

No private source material should be ingested without authorization.

### G. API Configuration and Secrets

API keys must be supplied through environment variables or a
secret-management mechanism.

Requirements:
- No keys in source code.
- No keys in committed environment files.
- A safe, committed example configuration may contain placeholders only.
- Logs must not expose keys, authorization headers, or private source text.
- Tests must not require a live API call unless a separately controlled
  integration test explicitly requests one.

## 3. Conceptual Request Flow

1. User selects a demo and submits a question.
2. Backend validates the request and resolves the permitted corpus.
3. Retrieval searches only that corpus.
4. Evidence evaluation determines relevance and answerability.
5. The answer-control gate decides whether generation is permitted.
6. If permitted, the approved OpenAI API generates a grounded response.
7. The backend checks the result and prepares source references.
8. The interface displays the answer or a refusal/uncertainty message.
9. Appropriate operational metadata is recorded without leaking secrets.

This flow is a target design and must be reconciled with the existing core.

## 4. Corpus Isolation Requirements

Isolation must be enforced through backend-controlled configuration.

Potential controls include:
- Explicit demo-to-corpus mappings.
- Dedicated collections or an equivalent strong isolation mechanism.
- Validated server-side metadata filters.
- Corpus-specific ingestion pipelines.
- Corpus-specific integration tests.
- Negative tests that attempt cross-corpus retrieval.
- No unrestricted caller-supplied source document lists.

The selected controls must match the actual database and deployment model.

## 5. Evidence and Refusal Behaviour

A well-formed answer should provide source identifiers or equivalent
traceable references.

The implementation should distinguish:
- Evidence that supports the answer.
- Evidence that is related but insufficient.
- Contradictory evidence.
- No usable evidence.

The correct handling of these cases must be tested.

A refusal should not disclose sensitive information from another corpus.
A plausible answer is not sufficient when the source evidence does not
support it.

## 6. Testing Strategy

### Unit tests
Test individual functions such as:
- Request validation.
- Corpus resolution.
- Retrieval filtering.
- Answerability classification.
- Source attribution.
- Refusal decisions.
- Output validation.

### Integration tests
Test:
- Retrieval with the configured vector store.
- Generation using a mocked API client.
- API failures and rate limits.
- Corpus isolation.
- Evidence propagation through the pipeline.

### End-to-end tests
Test full workflows for each demo, including supported questions,
unsupported questions, source attribution, and cross-corpus isolation.

A mocked generation client must not be presented as evidence that live
OpenAI generation works. Live tests should be separately identified.

## 7. Risks to Investigate

The existing Gate 0 review identified areas that require attention:

- The active application path used a `StubLLMClient`.
- The answerability gate used lexical-overlap heuristics rather than a
  demonstrated semantic-entailment check.
- The query endpoint accepted caller-supplied source documents.
- Corpus and source authorization need to be validated server-side.
- Ingestion approval handling needs inspection.
- Health checks and retrieval scripts require validation.
- An embedding test script attempted a live API call during test collection.

These are investigation items. Each must be checked against the current
local source before code changes are made.

## 8. Explicit Non-Goals Until Confirmed

Do not assume that the first release requires:
- A photorealistic talking avatar.
- Real-time voice conversations.
- Automated facial animation.
- A complete general-purpose commercial platform.
- An unapproved model provider.
- An unrestricted document-ingestion interface.

These capabilities require explicit scope decisions before implementation.

## 9. Owner audiovisual decision — 28 November 2026

The prior statement that real-time voice requirements were pending is
superseded for the February FMT experience. By 15 February 2027, FMT must
provide a realistic, fully live conversational avatar: microphone capture,
voice activity detection and speech recognition, Core retrieval and
evidence authorization, live response generation, TTS, real-time video
rendering, and lip-synchronized visual output. Static-image audio,
prerecorded clips, and talking-head mockups are insufficient.

Keep both architectures under feasibility assessment:

**Architecture A — Core plus media pipeline.** Core authorizes and
generates the response; an approved TTS stage produces audio; an
audio-driven renderer produces the synchronized visual output.

**Architecture B — integrated conversational avatar provider.** The
provider supplies the live audiovisual interaction, while Veridical Mind
Core remains the sole evidence and response authority. The provider must
not independently answer or bypass Core authorization; Category C must
continue to suppress generation physically.

Assess technical feasibility and provider licensing, retention, training,
residency, deletion, and cost without purchase or transmission. No
integration begins before FMT text acceptance and written spending
approval. Participant media requires the corresponding individual voice,
likeness, disclosure, and usage approvals. The 15 February experience
requirement does not establish participant consent or production
readiness.

Use the user-visible timing boundary `T_AV = max(T_audio, T_video)` and
`E2E_AV_LATENCY = T_AV - T_utterance_end`, where audio and the corresponding
synchronized visual frame are measured when actually presented. Measure
p50/p95, cold/warm starts, network conditions, sync error, dropped frames,
stalls, interruptions, and failures. The p95 ≤ 3-second target remains a
proposed engineering target until Cristian explicitly approves it.

## Source governance and evaluation implementation — 28 November 2026

The Core source registry now fails closed before chunking or embedding unless
source identity/version/corpus assignment, explicit owner and approval
authority/reference/date, verified rights and identity, active lifecycle,
exact locators, and governance metadata are complete. P01–P10 are hard-denied.
Manifest validation verifies version-aware claim/source/locator links and
fingerprints. Corpus-scoped source and claim tombstones suppress stale chunks.
The Core investor API and app adapter preserve only safe source ID/version
and locator references; excerpt content and hashes are not sent to the browser.

Phase 6 has a reusable deterministic runner and 20 stable factual catalog
entries, but all remain blocked for missing approved FMT evidence. Sixty-four
synthetic adversarial turns run through the actual Core query service against
an in-memory collection. This is synthetic gate evidence only, not FMT
factual acceptance or production readiness.
