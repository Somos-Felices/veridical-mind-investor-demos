# Veridical Mind Investor POC — Scope

## 1. Purpose

Build an investor-facing proof of concept (POC) demonstrating how
Veridical Mind retrieves documentary evidence, evaluates whether that
evidence supports an answer, and controls answer generation.

The POC must demonstrate actual functionality rather than relying on
static responses or unsupported marketing claims.

The final presentation and implementation scope remain subject to
confirmation of the outstanding product and deployment decisions.

## 2. Demo A — Cristián's Knowledge Avatar

The approved knowledge scope contains four blocks.

### Block 1: Veridical Mind
Explain what the product is and what problem it is designed to solve.

### Block 2: The Patent
Explain the patent and its underlying concept in Cristián's own words,
using accessible language without unnecessary jargon.

### Block 3: FMT — Favorite Music Therapy
Explain what FMT is, what Cristián witnessed in Iquique, and how it
works for people with Alzheimer's, strictly within the available
documentation.

Do not introduce unsupported medical claims, treatment promises,
clinical conclusions, or claims of efficacy.

### Block 4: Personal Story and Purpose
Explain Cristián's documented personal story, experiences, motivations,
and purpose.

### Source requirements
Use only source material approved for this corpus. The source material
must be identified and its provenance preserved.

The exact final source inventory remains to be confirmed.

## 3. Demo B — Music Producer's Knowledge Avatar

The selected direction is Option A: an avatar representing the
producer's identity, expertise, and teaching style.

The producer's knowledge corpus has three layers.

### Layer 1: Eight-step methodology
The producer's documented eight-step music production methodology.

### Layer 2: Software expertise
How the producer works with the music production programs he uses,
including programs such as Ableton and Logic where applicable.

### Layer 3: Student questions
The producer's documented responses to typical questions from students.

### Voice and teaching style
The producer's explanations should be recorded and transcribed as spoken.
The recordings and transcripts must preserve his terminology, reasoning,
tone, and teaching style as accurately as practical.

The style layer may influence how an answer is expressed. It must never
introduce facts or claims that the approved knowledge sources do not support.

### Separate official documentation
Official DAW documentation, if included, must be maintained as a
distinct source with its own assigned credibility value.

It must not be silently merged into the producer's personal knowledge
or presented as something the producer personally said.

### Producer dependencies
Obtain:
- The list of music production programs the producer uses.
- His authorization to record and use his explanations as corpus material.
- The approved recordings or other authorized source materials.

These dependencies must be tracked before the relevant content is ingested.

## 4. Corpus Isolation

Cristián's and the producer's corpora must remain completely separate.

A request to one avatar must not retrieve private material from the
other avatar's corpus.

Corpus selection must be enforced by the backend. It must not rely only
on a frontend selection, caller-supplied document identifiers, or prompts.

Access controls, source authorization, retrieval boundaries, and tests
must support this requirement.

## 5. OpenAI API and Privacy

Cristián approved using the OpenAI API for the application.

Requirements:
- Use the approved OpenAI API arrangement.
- Keep API keys outside source code and version control.
- Do not commit secrets or private corpus material to Git.
- Use environment variables or an appropriate secret-management system.
- Do not substitute a consumer ChatGPT interface for application API calls.
- Do not introduce another model provider without explicit approval.

## 6. Evidence-Grounded Answering

The POC should demonstrate the following behaviour:

1. Retrieve relevant approved sources.
2. Evaluate the retrieved evidence.
3. Determine whether the evidence is sufficient to answer.
4. Generate an answer grounded in the available evidence.
5. Return traceable supporting sources.
6. Acknowledge insufficient evidence instead of inventing unsupported facts.

A citation indicates which source supports an answer; it does not by itself
prove that the answer is correct. Actual support must be evaluated.

The implementation must not claim zero hallucinations or universal
reliability. Any quality claims must be tied to documented test results.

## 7. Medical and Other Sensitive Claims

FMT-related explanations must remain within the approved documentation.

The system must not turn a personal observation into a proven clinical
claim or invent clinical evidence.

Any unsupported, uncertain, or undocumented medical claim must be handled
conservatively.

## 8. Existing Projects

The following repositories have separate responsibilities:

- `veridical-mind-core`: existing core engineering implementation.
- `somos-felices-site`: existing website.
- `veridical-mind-investor-demos`: investor-facing demo application,
  integration, documentation, and associated tests.

The investor-demo repository should reuse the existing core where
appropriate instead of unnecessarily duplicating or replacing it.

The existing website and core must not be modified merely as a side effect
of preparing this repository.

## 9. Scope Decisions Still Pending

The following decisions must be confirmed before their implementation
is finalized:

- Whether the initial experience is text-first, a visual avatar with
  generated speech, or real-time voice interaction.
- Whether the demos need their own deployment URL or another integration
  arrangement.
- Hosting, infrastructure, operational, and authentication requirements.
- The complete approved source inventory for Cristián's corpus.
- The producer's program list, authorization, and recording availability.
- The acceptance criteria and required investor demonstration scenarios.
- The timeline and remaining budget allocation.

These questions must not be treated as already decided.

## 10. Definition of a Successful POC

The eventual acceptance criteria should verify that:

- Each demo answers questions using its own approved knowledge sources.
- Answers are supported by the retrieved evidence.
- Source attribution is traceable and meaningful.
- Unsupported questions trigger appropriate uncertainty or refusal.
- Cristián's and the producer's private corpora cannot cross-contaminate.
- The documented FMT restrictions are respected.
- The end-to-end experience works reliably enough for a repeatable demonstration.
- Test results, limitations, and known failures are recorded.

Specific numerical thresholds must be agreed upon or justified by the
evaluation methodology. They must not be invented as achieved results.

## 11. Dated owner decision addendum — 28 November 2026

This addendum records the current owner decisions and supersedes only the
corresponding unresolved statements above. Hosting, deployment, budget, and
detailed case-catalog decisions remain open; the FMT targets below are
requirements, not reported results.

### FMT source boundary

P01–P10 are excluded from the FMT corpus by Cristian. They are not active
ingestion candidates, are outside the current release scope, and must not
appear in FMT manifests, fixtures, retrieval evidence, or demonstrations.
The earlier P01 sent-versus-draft investigation is withdrawn. See the
[Cristian source register](CRISTIAN_SOURCE_MATERIALS.md) for the dated
source-ID-only exclusion overlay and the V01/V02 review requirements.

V01 and V02 are prioritized for verification and owner review, not approved
for ingestion. No source-dependent FMT answer may be represented as
supported until its approved evidence and exact traceable locator are
available.

Preserve these FMT evaluation targets: 20/20 factual cases, at least 50
adversarial turns, zero critical errors, citation correctness and evidence
traceability, correct abstention and qualification, source isolation,
revocation behavior, and complete audit trace. A complete owner-approved
case catalog and approved source mappings have not been located; unsupported
or source-unmapped cases must not be counted as passed.

### Engineering readiness update — 28 November 2026

Core source eligibility is enforced before content processing, with explicit
approval, ownership, rights, verification, source/version/corpus identity,
and exact locator requirements. P01–P10 are hard-denied in manifest and
direct ingestion paths. Synthetic tests verify claim/source provenance,
content and relationship fingerprints, corpus isolation, source revocation
and supersession suppression. The investor citation contract carries safe
source ID/version and locator references without excerpt text.

Phase 6 has a reusable deterministic runner and a 20-case factual catalog,
but all 20 entries are blocked until approved FMT evidence and locators are
available. Sixty-four synthetic adversarial turns have executed through the
real QueryService path with Category C and no generation. These turns validate
synthetic gate behavior; they do not count as FMT factual acceptance. Gate 0
remains NOT PASSED and real-corpus readiness is not claimed.

### February audiovisual requirement

By 15 February 2027, the FMT experience must be a realistic, fully live
conversational avatar: microphone capture, voice activity detection and
speech recognition, Core retrieval/evidence authorization, live response
generation, text-to-speech, real-time video avatar rendering, and
lip-synchronized visual output. Static-image audio, prerecorded clips, and
talking-head mockups do not satisfy this requirement.

The proposed p95 end-to-end target remains subject to explicit Cristian
approval. Its measurement boundary and required cold/warm, network,
synchronization, frame-drop, stall, interruption, and failure metrics are
recorded in the Gate 1 plan and avatar media contract. No provider purchase,
integration, participant recording upload, PVC creation, or voice/likeness
cloning is authorized by this scope addendum.

FMT requires full conversational acceptance, including audiovisual
behavior. Karen, Demian, and Marcela retain separate approved-corpus
configuration, server-side identity resolution, and identity disclosure
scope for February; their full conversation-level acceptance follows in
the subsequent sprint. No voice or likeness permission is implied for any
identity.
