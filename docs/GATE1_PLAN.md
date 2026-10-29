# Gate 1 — Implementation Plan

## Status

Gate 0: CLOSED.

Gate 1: IN PROGRESS — planning and technical investigation.

No claim is made here that Gate 1 implementation or acceptance testing
has already been completed.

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
- Text-only, generated-speech avatar, or real-time voice requirements.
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
