# Local web workbench

The Python API serves the HTML, CSS, and JavaScript on the same origin. There is
no frontend build, CDN, font service, or model provider. Run from the repository
root:

```sh
.venv/bin/uvicorn crosswalk_api.app:create_app --factory --host 127.0.0.1 --port 8001
```

Open <http://127.0.0.1:8001/workspace/>. The interface is a single monochrome,
developer-tool application with a fixed top bar, a left sidebar (project, partner
API, endpoints, schema), and four views selected from the top navigation. It does
not scroll like a web page; each view is a fixed working surface.

## Mapping

The default view. Picking a partner API (Clean fields / Abbreviated / Nested
codes) and **Run pipeline** runs the real discover → profile → map pipeline. The
center table lists every source field with its canonical target, heuristic score,
and an explicit text status. Selecting a row opens the **Field inspector**:
type/target/score summary, an evidence note, collapsible name/description/type/
value-profile signals, ranked alternatives, and the decision controls
(Confirm / Correct / Reject / Unresolved) — each recorded through the real
tenant-scoped `/reviews` API. The pipeline breadcrumb, resolved progress, "Run
output" log, **Save to project**, and **Generate adapter** sit around the table.

## Conversion

Source and target JSON editors with line-number gutters, **Suggest mappings**, a
field-rules table (source / target / transform / required / review), a live
output preview, and **Download JSON** / **Export adapter.py**. The transform menu
covers copy, text, number, integer, cents→dollars, and ISO/US/day-first dates.

## Enums

A data table translating the abbreviated partner's status codes
(`OPN / PND / CLS / RPN`) to canonical `ClaimStatus` values via the real enum
engine, each with score, status, and evidence. A value inspector shows the full
translation rule. Unknown or ambiguous codes are never silently coerced.

## Schema changes

Pick a simulated partner change (rename / type change / removed field). A
before/after JSON-schema diff shows exactly what changed, the detected drift
events drive a **proposed repair**, and a review checklist plus repair status
track the human approval. Backed by the real `crosswalk_drift` and
`crosswalk_repair` engines through `/workbench/drift`.

## Supporting endpoints

- `POST /workbench/analyze` — discovery + profiling + mapping for a spec + samples.
- `GET /workbench/example/{difficulty}` — built-in mock-API examples.
- `POST /workbench/conversion/{suggest,preview,export}` — conversion backend.
- `GET /workbench/enum-demo` — enum translation demo.
- `GET /workbench/drift/scenarios`, `POST /workbench/drift` — drift + repair.
- `POST /mappings`, `GET /mappings` — tenant-scoped mapping persistence (projects).
- `POST /reviews`, `POST /reviews/{id}/decision` — human review decisions.

This is a local tool, without customer authentication, hosted project storage, or
live API record retrieval.
