# Local web workbench

The Python API serves the HTML, CSS, and JavaScript on the same origin. There is
no frontend build, CDN, font service, or model provider. Run from the repository
root:

```sh
.venv/bin/uvicorn crosswalk_api.app:create_app --factory --host 127.0.0.1 --port 8001
```

Two surfaces are served under `/workspace/`.

## Live mapping console — `/workspace/`

The default landing page. It drives the real discovery → profile → map pipeline
against three mock partner APIs that return the same claims in increasingly hard
shapes:

- **Easy** — clean ISO-dated fields.
- **Medium** — abbreviated, coded fields with US dates and role-tagged arrays.
- **Hard** — deeply nested structures with numeric status codes.

Pick a difficulty and **Run pipeline**. The console shows the discovered endpoints
and any unsupported schema constructs, then a mapping table where every source
field is scored live. Each row carries:

- the source `json_path` and its declared type,
- the proposed canonical target (or an explicit "needs a human decision"),
- a confidence bar and an explicit status badge, and
- an expandable drawer with the weighted name / description / type / value-profile
  evidence, the alternatives considered, and the reason a human must decide.

### Review and generate

The drawer also carries the decision controls. For any field you can **Confirm**
the suggestion, **Correct** it to a different canonical target, **Reject** it, or
**Leave unresolved** — each with a short rationale. Every decision is recorded
through the real tenant-scoped `/reviews` API (open + optimistic-versioned
decision), and the review bar updates live: counts per state and a "resolved of
total" progress track.

Once no field is left needing review, **Generate adapter** builds a conversion
plan from the confirmed and corrected mappings and calls the real
`/workbench/conversion/export` endpoint. The result is a standalone, credential-free
`adapter.py` you can download and run:

```sh
python adapter.py < records.json > converted.json
```

The generated adapter genuinely transforms partner records into the canonical
shape; the quick console generator covers top-level scalar fields, while nested
array-item fields are shown in review and handled by the full adapter package.

Nothing is hard-coded. The numbers come from `/workbench/example/{difficulty}`
(the mock fixtures) and `/workbench/analyze`, which run the same deterministic
profiler and mapping engine used throughout the project. The honest result is the
point: easy shapes map several fields confidently, and the hard shape flags every
field for review.

## Conversion workbench — `/workspace/convert.html`

A focused tool for taking your own data. Paste or load an array of source records
and one example object in your target format, review and edit each field
conversion, test the actual output record by record, and download converted JSON
or a standalone, credential-free Python adapter:

```sh
python adapter.py < records.json > converted.json
```

The target example establishes field names and JSON types, not business rules or
allowed enum values. All fields start as required; unchecking Required allows
missing fields to be omitted and nulls to pass through. Conversion choices include
copy, text, number, integer without rounding, cents to dollars, and explicit ISO,
US, or day-first date formats. Nested object paths use JSON Pointer escaping.
Arrays copy as a whole; array item transformations are not supported.

The preview supports 200 records, 100 distinct source fields, 100 target fields,
and 800 KB of data. Numeric values must fit within JavaScript's safe range; encode
large IDs as strings. Invalid records show field errors and block both downloads
until fixed. Editing any mapping clears its review and invalidates the preview.

**Save mapping** downloads target examples and rules, without source records.
**Open saved mapping** restores the rules; review them against new data before
running. No data is stored in localStorage or sent to a model provider.

## Supporting endpoints

- `POST /workbench/analyze` — discovery + profiling + mapping for an OpenAPI spec
  and sample payloads.
- `GET /workbench/example` and `GET /workbench/example/{difficulty}` — built-in
  mock-API examples.
- `POST /workbench/conversion/{suggest,preview,export}` — the conversion workbench
  backend.
- `POST /workbench/remote-openapi` and `POST /workbench/remote-samples` — guarded,
  read-only retrieval of a public OpenAPI document or JSON sample response. Both
  block private/local addresses and credentials, follow no redirects, and cap size.

This is a local tool, without customer authentication, hosted project storage, or
live API record retrieval.
