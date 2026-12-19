```
   ██████╗██████╗  ██████╗ ███████╗███████╗██╗    ██╗ █████╗ ██╗     ██╗  ██╗
  ██╔════╝██╔══██╗██╔═══██╗██╔════╝██╔════╝██║    ██║██╔══██╗██║     ██║ ██╔╝
  ██║     ██████╔╝██║   ██║███████╗███████╗██║ █╗ ██║███████║██║     █████╔╝
  ██║     ██╔══██╗██║   ██║╚════██║╚════██║██║███╗██║██╔══██║██║     ██╔═██╗
  ╚██████╗██║  ██║╚██████╔╝███████║███████║╚███╔███╔╝██║  ██║███████╗██║  ██╗
   ╚═════╝╚═╝  ╚═╝ ╚═════╝ ╚══════╝╚══════╝ ╚══╝╚══╝ ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝
```

<div align="center">

# Crosswalk

**Review and test conversions from partner JSON into the format your system needs.**

Discover · Profile · Map · Review · Generate · Test · Monitor · Repair

[Problem](#the-problem) · [How it works](#how-it-works) · [Architecture](#architecture) · [Getting started](#getting-started) · [Testing](#testing--quality-gates) · [Status](#project-status) · [Roadmap](#roadmap) · [Security](#security-posture)

</div>

---

## The problem

### Try the live mapping console

Run `.venv/bin/uvicorn crosswalk_api.app:create_app --factory --host 127.0.0.1 --port 8001`
and open [the local workbench](http://127.0.0.1:8001/workspace/).

The landing console runs the **real** discovery → profile → map pipeline against three
mock partner APIs that serve the same claims in increasingly hostile shapes (clean ISO
fields, abbreviated coded fields, then deeply nested numeric codes). Pick **Easy /
Medium / Hard** and **Run pipeline** to watch every source field get scored live, with a
confidence bar, an explicit status (`HIGH_CONFIDENCE`, `REVIEW_REQUIRED`, `CONFLICTING`,
`UNRESOLVED`), and an expandable breakdown of the weighted name/type/value evidence and
the alternatives considered. Nothing is hard-coded: on the easy shape a handful of fields
map confidently, and on the hard shape every field is flagged for a human — the system is
built to say "I don't know."

A secondary [conversion workbench](http://127.0.0.1:8001/workspace/convert.html) lets you
paste your own source records and a target example, review and edit each field conversion,
test the actual output, and download converted JSON or a runnable, credential-free Python
adapter. No OpenAPI upload is needed.

This is a local conversion tool. It does not connect to live customer APIs or
provide hosted accounts. The broader lifecycle below describes the project’s
backend packages and intended scope, not a fully connected customer workflow.
See [workbench instructions and supported conversions](apps/web/README.md).

### Integration work

Enterprise APIs do not speak the same language. One system calls a claim identifier `claim_id`, another `lossNo`, another `caseRef`, another `incident.claimReference` — all the same business concept. Beyond naming, APIs differ in nesting, endpoint structure, enum codes, date formats, cross-endpoint relationships, pagination, authentication, null semantics, deprecated fields, undocumented behavior, incorrect documentation, and schema evolution over time.

A Forward Deployed / integration engineer reconciling a new customer API to a clean internal model does this by hand today:

> read docs → explore endpoints → decode field meanings → map external → internal → translate enums → write transforms + adapter → add auth/pagination/retries → write tests → test against sandbox → deploy → monitor → repair when the customer changes the API.

It is slow, error-prone, and repeated for every customer.

**Crosswalk automates the mechanical parts of that lifecycle and surfaces the ambiguous parts for a human — never hiding uncertainty behind a confident-looking number.**

### A concrete example

A new customer returns claim data in a shape you've never seen:

```json
{
  "lossNo": "CLM-88291",
  "occDt": "09/04/26",
  "stateCd": "OPN",
  "partyInfo": [{ "roleCd": "CLMT", "firstNm": "John", "lastNm": "Smith" }],
  "polNum": "P-99122",
  "incurredAmt": 14200
}
```

Crosswalk reads the API, profiles real sample values, and proposes how each field maps onto your canonical `Claim` model — with evidence and confidence for each guess:

```text
lossNo       ─────────────────►  claim.claim_id          99%   CONFIRMED
occDt        ─────────────────►  claim.incident_date     98%   HIGH_CONFIDENCE
stateCd (OPN)─────────────────►  claim.status (OPEN)     97%   HIGH_CONFIDENCE
incurredAmt  ──────── ? ───────►  claim.total_incurred   72%   REVIEW_REQUIRED
                         ├──────►  claim.reserve          19%
                         └──────►  claim.payments          9%
```

Ambiguous fields (like a money value that could be several canonical targets) are flagged for a human rather than silently mapped. Once confirmed, Crosswalk generates a typed adapter and tests. If the customer later changes the API, Crosswalk detects the drift and proposes a regression-tested repair for a human to approve.

---

## Who it's for

The primary user is a **Forward Deployed / Integration Engineer** onboarding external customer APIs onto an internal canonical model. The same workflow serves backend, solutions, platform, and founding engineers, and SaaS implementation / enterprise onboarding teams.

See [`docs/product-definition.md`](docs/product-definition.md) for the full persona, problem statement, and success metrics.

---

## How it works

Crosswalk is built around one product flow. Each stage is a focused, independently testable package.

```text
 Customer API / OpenAPI / docs / sandbox
                │
                ▼
   ┌─────────  DISCOVER  ─────────┐   deterministic OpenAPI → normalized ApiCatalog
   │                              │
   ▼                              │
 PROFILE   observe real field data (types, null rate, uniqueness, patterns)
   │                              │
   ▼                              │
  MAP      propose mappings with evidence + confidence + alternatives
   │                              │
   ▼                              │
 VALIDATE  check candidates against observed data
   │                              │
   ▼                              │
 HUMAN REVIEW   engineer confirms / corrects / rejects / leaves unresolved
   │                              │
   ▼                              │
 GENERATE ADAPTER + TESTS   typed, inspectable, credential-free code
   │                              │
   ▼                              │
 RUN SANDBOX → READY FOR REVIEW → DEPLOY
                │
                ▼
        MONITOR → detect DRIFT → propose REGRESSION-TESTED REPAIR → human approves
```

### Design principles

These are enforced throughout the codebase and by the project's review gate ([`CHECKER.md`](CHECKER.md)):

- **Deterministic problems use deterministic code.** No LLM parses JSON, follows `$ref`, computes a null rate, or compares schema hashes. AI is reserved for genuinely semantic work — ambiguous field meanings, conflicting documentation, relationship hypotheses, and repair reasoning.
- **AI is a hypothesis generator, not truth.** Model output is one evidence signal among many; it never becomes ground truth automatically.
- **Uncertainty is never hidden.** Every mapping carries a status — `CONFIRMED`, `HIGH_CONFIDENCE`, `REVIEW_REQUIRED`, `CONFLICTING`, `UNRESOLVED`, `REJECTED` — and Crosswalk is allowed to say "I don't know" and ask a human.
- **Generated code is untrusted until tested.** It contains no credentials and no arbitrary shell access, and is kept separate from handwritten code.
- **Metrics are real and reproducible.** No invented accuracy figures or speedups; every published number must be reproducible from a recorded run.

---

## Architecture

Crosswalk is a Python monorepo managed as a [uv](https://docs.astral.sh/uv/) workspace. Domain logic lives in small, dependency-light `packages/*` that are independent of any web, database, or UI concern; runnable services live in `apps/*`.

```text
crosswalk/
├── apps/
│   └── mock_apis/          # 3 mock external APIs (easy/medium/hard) — stand-ins
│                           # for unfamiliar customer APIs, all serving the same
│                           # claims in deliberately different shapes
├── packages/
│   ├── canonical/          # the clean internal model (Claim/Person/Policy/Financials)
│   ├── discovery/          # OpenAPI → normalized ApiCatalog (deterministic)
│   ├── profiler/           # per-field value profiling (deterministic)
│   ├── mapping/            # deterministic baseline field mapping
│   ├── review/             # versioned human review workflow
│   ├── enum_mapping/       # safe external-to-canonical enum mapping
│   ├── relationships/       # evidence-based cross-endpoint relationships
│   ├── agents/             # bounded investigation agent (Phase 8)
│   ├── adapters/           # credential-free adapter generation (Phase 9)
│   ├── testgen/            # contract-test generation (Phase 10)
│   ├── synthetic/          # deterministic API fixtures (Phase 11)
│   └── evaluation/         # mapping evaluation metrics (Phase 12)
│   ├── drift/              # schema drift events (Phase 13)
│   ├── repair/             # human-approved repair proposals (Phase 14)
│   ├── runtime/            # retry and typed failure policies (Phase 15)
│   ├── storage/            # tenant/version persistence seam (Phase 16)
│   ├── jobs/               # queue and worker seam (Phase 17)
│   └── security/           # URL and audit safeguards (Phase 18)
│   ├── adapters/           # adapter generation          (planned)
│   ├── runtime/            # production integration runtime (planned)
│   ├── drift/              # schema-drift detection      (planned)
│   ├── evals/              # evaluation harness          (planned)
│   └── synthetic/          # synthetic API generator     (planned)
├── fixtures/
│   ├── schemas/            # generated OpenAPI specs per mock API
│   ├── payloads/           # generated sample payloads per mock API
│   └── external_apis/      # HIDDEN ground-truth mappings (never fed to inference)
├── tests/                  # unit / integration / contract / regression / eval
├── docs/                   # product definition, architecture, playbooks
├── PLANNER.md              # master build plan (source of truth)
├── CHECKER.md              # engineering quality gate (strict reviewer rules)
└── README.md
```

### Packages built so far

#### `crosswalk-canonical` — the internal target model

Pydantic v2 models representing the clean internal world every external API is mapped into: `Claim`, `Person`, `Policy`, `Financials`, and the `ClaimStatus` enum. Models are **frozen** (a canonical object is an immutable result), reject unknown fields (`extra="forbid"`, so a mapping bug surfaces loudly instead of dropping data), represent money as `Decimal` (never float), and use calendar `date` for incident dates. This package is dependency-light so every other package can import it safely.

#### `crosswalk-discovery` — OpenAPI → `ApiCatalog`

Turns an unfamiliar OpenAPI 3.0/3.1 document into a normalized, deterministic `ApiCatalog`. Purely structural — **no LLM**.

- **`refs.py`** — a `$ref` resolver over local JSON pointers (`#/components/schemas/…`) with RFC-6901 token decoding and **cycle detection**, so recursive schemas never infinite-loop. External or missing references raise a typed `RefResolutionError`.
- **`flatten.py`** — flattens any schema into an ordered list of `ExternalField`s, each with a stable `json_path` (`$.claimant.firstName`, `$.partyInfo[*].roleCd`). Handles nested objects, arrays, `required`, enums, `format`, both nullable dialects (OpenAPI 3.0 `nullable: true` **and** 3.1 `type: [..., "null"]` / `anyOf` including null), and multi-type unions. Constructs it cannot fully model (`allOf`, genuine `oneOf`/`anyOf` unions, `$ref` cycles, open `additionalProperties` maps) are recorded **explicitly** as `UnsupportedConstruct` entries — nothing is dropped silently.
- **`analyzer.py`** — `analyze_openapi(spec) → ApiCatalog`: validates the document, extracts endpoints (method, path, operation id, parameters, request/response fields, collection detection), authentication schemes, and pagination hints.
- **`pagination.py`** — deterministic hints (cursor / offset+limit / page-number) derived from query-parameter names, always recording which parameters triggered the hint.

#### `crosswalk-profiler` — per-field value profiling

Computes deterministic per-field statistics from real sample payloads, addressed by the same `json_path`s discovery produces. Purely statistical — **no LLM** — and reusable independently of any AI.

- **`extract.py`** — resolves a `json_path` (including `[*]` array fan-out) against a payload and returns every matched value, distinguishing an *absent* path from an explicit `null`, and never crashing on missing fields or mixed types.
- **`engine.py`** — turns those values into a `FieldProfile`: sample/null counts and rates, distinct-value uniqueness, per-type numeric and string statistics, a capped set of example values (so a profile never dumps a whole dataset), a coarse structural pattern (`CLM-100` → `AAA-000`), a detected date format, and a heuristic `semantic_type` (identifier / date / currency / enum-candidate / boolean / number / free-text). Each heuristic is simple and explainable, and travels with the raw statistics that justify it.

#### `crosswalk-mapping` — inspectable baseline field mapping

Ranks scalar canonical targets for every discovered source field using fixed,
documented name/path, description, declared-type, and value-profile signals.
Each result includes weighted evidence, alternatives, and a conservative status.
Containers remain unresolved; financial meaning, array selection, enum
conversion, collisions, optionality, and conflicting evidence require review.
Scores are heuristic support values, not calibrated probabilities, and the
mapper never reads hidden ground truth or calls a model. The offline benchmark
and metric definitions live in
[`docs/evaluation-methodology.md`](docs/evaluation-methodology.md).

#### `crosswalk-review` — versioned human review workflow

Provides an in-memory domain boundary for opening mapping reviews and recording
confirm, correct, reject, or leave-unresolved decisions. Review records are
immutable snapshots with optimistic version checks, concise rationale, and an
audit trail. Confirmed and corrected decisions can be exported as structured
evaluation examples; persistence, HTTP, and UI are intentionally deferred.

#### `crosswalk-enum-mapping` — safe enum translation

Maps declared external enum values to canonical values using exact matches,
conservative abbreviations, descriptions, or explicit caller-supplied evidence.
Ambiguous and numeric-code values remain review-required or unknown. Runtime
translation rejects values that were not declared or observed, and never
silently coerces a new enum value.

#### `crosswalk-mock-apis` — three mock external APIs

Three FastAPI applications (`easy`, `medium`, `hard`) that serve the **same** seed claims in increasingly difficult shapes — obvious ISO-dated fields, abbreviated coded fields with `MM/DD/YY` dates and role-tagged party arrays, and deeply nested structures with numeric status codes. They stand in for real customer APIs during development and benchmarking.

Each API has a **hidden ground-truth mapping** stored under `fixtures/external_apis/` that is never imported by, served from, or fed to any inference path — a strict rule so the benchmark answer can never leak into the system being evaluated.

---

## Tech stack

| Area | Choice |
|------|--------|
| Language | Python 3.12+ |
| Modeling / validation | Pydantic v2 |
| Web (mock APIs) | FastAPI + Uvicorn |
| Packaging / workspace | uv (Hatchling build backend) |
| Lint + format | Ruff (incl. `flake8-bandit` security rules) |
| Type checking | mypy (`strict`) |
| Testing | pytest + pytest-asyncio + httpx |

Planned for later phases (per [`PLANNER.md`](PLANNER.md)): PostgreSQL + SQLAlchemy + Alembic, a background job queue, a model-provider abstraction with cost accounting, Docker, GitHub Actions CI/CD, one cloud (AWS or GCP), and OpenTelemetry-based observability. A Next.js/TypeScript frontend is planned once the core API product is proven.

---

## Getting started

### Prerequisites

- **Python 3.12+**
- **[uv](https://docs.astral.sh/uv/)** (`brew install uv`, or see the uv docs)

### Install

```bash
git clone https://github.com/anoor3/crosswalk.git
cd crosswalk
uv sync --python 3.12          # creates .venv and installs the whole workspace
```

### Try discovery on a mock API

```bash
uv run python - <<'PY'
import json
from crosswalk_discovery import analyze_openapi

spec = json.load(open("fixtures/schemas/medium/openapi.json"))
catalog = analyze_openapi(spec)

print(catalog.title, catalog.openapi_version)
for endpoint in catalog.endpoints:
    print(f"  {endpoint.method:4} {endpoint.path}  (collection={endpoint.response_is_collection})")

item = catalog.endpoint("GET", "/losses/{loss_no}")
for field in item.response_fields:
    flags = " ".join(f for f, on in
                      [("required", field.required), ("nullable", field.nullable)] if on)
    print(f"    {field.json_path:32} {field.data_type} {flags}")
PY
```

### Run a mock API locally

```bash
uv run uvicorn crosswalk_mock_apis.easy:app --reload
# then open http://127.0.0.1:8000/docs
```

### Regenerate fixtures (deterministic)

```bash
uv run python -m crosswalk_mock_apis.export_fixtures
```

---

## Testing & quality gates

Every meaningful change is expected to pass three gates before it is committed:

```bash
uv run ruff check .                              # lint + security rules
uv run mypy packages apps tests conftest.py      # strict type checking
uv run pytest                                    # full test suite
```

The suite currently contains **1,047 tests** across unit, integration, contract,
evaluation, mapping, review, enum, and relationship layers:

- **Canonical model** — construction, validation (blank IDs, unknown fields, bad enum, negative money), `Decimal`/date handling, immutability, JSON round-trip.
- **Mock APIs** — every endpoint exercised in-process via `httpx.ASGITransport` (no network → not flaky), including 404 paths and confirmation that the same claim is served in three genuinely different shapes.
- **Ground-truth correctness** — a harness applies each hidden mapping to real payloads and proves it reconstructs a valid canonical `Claim` equal to the seed, for all three APIs.
- **Discovery** — `$ref` resolution and cycle detection, schema flattening across every branch, and `analyze_openapi` over both the real fixtures and synthetic edge specs (enums, OpenAPI 3.0 `nullable`, `oneOf` unions, circular refs, auth schemes, pagination styles, invalid specs).
- **Profiling** — value extraction with `[*]` array fan-out and safe missing-path handling, every statistic and semantic-type heuristic (identifier / date / currency / enum-candidate), and an end-to-end discovery→profiler pass over the real fixtures.
- **Mapping and review** — evidence arithmetic, deterministic candidate ranking, conservative ambiguity routing, optimistic review concurrency, immutable action history, corrections, rejection, unresolved decisions, and evaluation-example export.
- **Enum mapping** — exact values, documented abbreviations, explicit numeric mappings, ambiguous descriptions, unseen runtime values, guarded translation, and all three fixture APIs.
- **Relationships** — privacy-safe value overlap, cardinality, candidate ranking, alternatives, graph-cycle detection, profiler-path discovery, and fixture party identifiers.

Tests avoid real network dependencies and use deterministic fixtures throughout.

---

## Project status

Crosswalk is built phase-by-phase against [`PLANNER.md`](PLANNER.md), with each phase reviewed against [`CHECKER.md`](CHECKER.md) before it is considered done. This is an actively developing project; the sections below describe exactly what exists today versus what is planned. **No performance or accuracy metrics are claimed until they can be measured and reproduced.**

| Phase | Scope | Status |
|-------|-------|--------|
| 0 | Product definition | ✅ Done |
| 1 | Canonical model + three mock APIs + hidden ground truth | ✅ Done |
| 2 | OpenAPI discovery → `ApiCatalog` | ✅ Done |
| 3 | Value profiling | ✅ Done |
| 4 | Baseline field mapping | ✅ Done |
| 5 | Human review workspace | ✅ Done |
| 6 | Enum mapping | ✅ Done |
| 7 | Relationship discovery | ✅ Done |
| 8 | Bounded investigation agent primitives | ✅ Baseline done |
| 9 | Adapter generation | ✅ Baseline done |
| 10 | Contract-test generation | ✅ Baseline done |
| 11 | Synthetic API generator | ✅ Baseline done |
| 12 | Evaluation harness | ✅ Baseline done |
| 13 | Schema drift detection | ✅ Baseline done |
| 14 | Repair proposals | ✅ Baseline done |
| 15 | Production runtime policies | ✅ Baseline done |
| 16 | Database hardening seam | ✅ Baseline done |
| 17 | Background jobs and queues | ✅ Baseline done |
| 18 | Security baseline | ✅ Baseline done |
| 19 | Cloud deployment foundations | ✅ Baseline done |
| 20 | Observability primitives | ✅ Baseline done |
| 21 | User validation feedback | ✅ Baseline done |
| 22 | FDE deployment playbook | ✅ Baseline done |
| 23 | Multimodal input contracts | ✅ Baseline done |
| 24 | Final repository polish | ✅ Baseline done |
| 25 | MVP hardening | ✅ Baseline done |
| 26 | Local service boundary | ✅ Baseline done |
| 30 | Service orchestration and real job lifecycle | ✅ Baseline done |
| 31 | Tenant job listing and worker synchronization | ✅ Baseline done |
| 32 | Tenant mapping persistence API | ✅ Baseline done |
| 33 | Mapping collection operations | ✅ Baseline done |
| 34 | Tenant human review API | ✅ Baseline done |
| 35 | Review collections and evaluation export | ✅ Baseline done |

---

## Roadmap

The near-term path to a minimum viable product (value profiling, item 0, is now implemented):

0. **Value profiling** — per-field type, null rate, uniqueness, patterns, and identifier/currency/date/enum detection from real samples, independent of any AI. ✅ *Done.*
1. **Baseline mapping** — an inspectable, non-agentic mapper combining name, description, type, and value-profile signals, benchmarked against the hidden ground truth. ✅ *Done.*
2. **Human review** — resolve ambiguity without editing JSON; versioned decisions become evaluation examples. ✅ *Domain workflow done; UI and persistence remain planned.*
3. **Enum mapping & relationships** — translate enum codes and infer cross-endpoint references. Enum mapping ✅ *Done.* Relationship discovery ✅ *Baseline done; durable storage and review integration remain planned.*
4. **Bounded investigation agent** — run allowlisted read-only evidence tools with iteration, time, cost, and audit limits. ✅ *Baseline done.*
5. **Adapter + test generation** — turn approved mappings into typed, tested, credential-free adapters (MVP boundary).

Beyond the current baseline: a larger synthetic benchmark, reproducible evaluation runs, real HTTP transports, database migrations, background jobs, cloud deployment, and observability.

Phase 30 now connects the local HTTP routes to the in-memory service context for job submission, registry-backed status reads, and tenant-scoped cancellation. See [`docs/releases/phase30.md`](docs/releases/phase30.md).

Phase 31 adds bounded tenant job listing and explicit worker execution that synchronizes queue results back into the registry. See [`docs/releases/phase31.md`](docs/releases/phase31.md).

Phase 32 adds tenant-scoped mapping create, read, and optimistic update routes backed by the versioned storage seam. See [`docs/releases/phase32.md`](docs/releases/phase32.md).

Phase 33 completes mapping collection operations with tenant-scoped listing and deletion. See [`docs/releases/phase33.md`](docs/releases/phase33.md).

Phase 34 adds tenant-isolated review opening, inspection, and versioned decisions. See [`docs/releases/phase34.md`](docs/releases/phase34.md).

Phase 35 adds open-review listing and evaluation-example export for confirmed or corrected decisions. See [`docs/releases/phase35.md`](docs/releases/phase35.md).

Phase 36 adds review filters, immutable decision-history reads, and tenant-scoped state summaries. See [`docs/releases/phase36.md`](docs/releases/phase36.md).

Phase 37 adds a tenant-scoped review repository seam with snapshot restoration and optimistic persistence checks. See [`docs/releases/phase37.md`](docs/releases/phase37.md).

Phase 38 adds the SQLite review repository with idempotent migrations, parameterized tenant queries, durable decision history, and transactional version guards. See [`docs/releases/phase38.md`](docs/releases/phase38.md).

Phase 39 wires SQLite persistence into the API through `CROSSWALK_REVIEW_DATABASE`, keeps a safe in-memory default for local development, and closes database resources through the application lifespan. See [`docs/releases/phase39.md`](docs/releases/phase39.md).

The product structure for the first customer-facing workflow is documented in [`docs/ui-structure.md`](docs/ui-structure.md); the web route map is in [`apps/web/README.md`](apps/web/README.md).

---

## Security posture

Security is treated as a first-class concern from the first commit, not a later phase:

- **Secrets are never committed or logged.** `.gitignore` blocks `.env` files, keys, and credential stores; every commit is checked before staging.
- **Generated code carries no credentials** and no arbitrary shell access, and is kept separate from handwritten code.
- **Ground-truth isolation.** Benchmark answers live outside the code that is being evaluated and are never fed into any inference path.
- **Typed failures over silent ones.** Discovery raises typed errors for unusable input and records anything it cannot model, rather than guessing.

Still to add: SSRF protection for user-supplied URLs, production secret management, and database-backed tenant enforcement. The agent baseline already defaults to allowlisted read-only tools with audited calls. See [`PLANNER.md` §32](PLANNER.md) and [`CHECKER.md` §21–§24](CHECKER.md).

---

## Current limits

The repository contains deterministic foundations through Phase 29: discovery, profiling, mapping, review, enum and relationship analysis, bounded investigation, adapter and test generation, synthetic fixtures, evaluation primitives, drift events, repair proposals, runtime policies, storage, jobs, security, deployment configuration, observability, validation feedback, a deployment playbook, multimodal input contracts, shared transport contracts, a local CLI, repository hardening checks, and a local HTTP service boundary with trace propagation, request limits, security headers, and service orchestration seams.

The local API hardening behavior is documented in [`docs/API.md`](docs/API.md) and [`docs/releases/phase29.md`](docs/releases/phase29.md).

Local observability behavior is covered by the metrics registry, readiness seam, and `make test-observability` target.

The metrics registry is intentionally process-local until a durable telemetry backend is selected.

The local API also exposes structured request events for deterministic debugging.

Structured events use the shared transport contract and remain process-local by design.

The service package now has a deterministic in-memory job registry for local lifecycle work.

Job lifecycle checks are available with `make test-jobs`.

The local API exposes typed job state while durable execution remains behind the service seam.

The events endpoint records each request before returning the current event snapshot.

Readiness is modeled explicitly while remaining local and dependency-free.

The service boundary walkthrough lives in [`docs/service-boundary.md`](docs/service-boundary.md), with local API behavior in [`docs/API.md`](docs/API.md).

Phase 28 release notes are in [`docs/releases/phase28.md`](docs/releases/phase28.md).

Several production pieces are still absent. OpenAPI discovery accepts local references only. The mock APIs are test fixtures, not customer integrations. The synthetic generator is a seeded fixture generator; the 100-API benchmark described in the plan has not been built. The evaluation package can score an explicit answer key, but this repository does not publish accuracy, latency, cost, or improvement claims. Provider-backed agent reasoning, real HTTP transports, migrations, durable queues, cloud resources, telemetry exporters, and a UI remain future work. Phase 27's HTTP service is intentionally local and in-memory; its trace header and service context establish seams for those later integrations.

---

## Repository conventions

Changes are kept small and tested. Documentation lives in `docs/`, with the deeper walkthrough in [`docs/architecture.md`](docs/architecture.md). The phase checklist is in [`CHECKER.md`](CHECKER.md).
