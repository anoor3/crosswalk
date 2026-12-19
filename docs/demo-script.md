# Crosswalk — 90-second demo script

A tight walkthrough for showing Crosswalk to an engineer (e.g. a forward-deployed
engineering conversation). One command, no credentials, nothing hosted.

## Start it

```sh
.venv/bin/uvicorn crosswalk_api.app:create_app --factory --host 127.0.0.1 --port 8001
```

Open <http://127.0.0.1:8001/workspace/>. The interface is a four-view developer
tool: **Mapping**, **Conversion**, **Enums**, **Schema changes**.

## The story (follow the top navigation)

### 1. The problem (10s) — hero

> "Every enterprise customer returns the same business concepts under different
> names, shapes, codes, and date formats. Reconciling each new API to a clean
> internal model is slow, manual, and repeated for every customer."

Point at the hero line: *connect an unfamiliar API to your canonical model, with
the evidence on screen.*

### 2. Live mapping (25s) — Live demo

- Click **Medium**, then **Run pipeline**. The discover → profile → map pipeline
  runs for real against a mock partner API.
- Note the mapping table: each source field is scored live with a confidence bar
  and an explicit status. Expand a row to show the **weighted evidence**
  (name / type / value), the **alternatives considered**, and the reason a human
  must decide.
- Switch to **Hard**. Watch confidence collapse — every field is flagged for
  review. "The system is built to say *I don't know* rather than guess."

### 3. Human review → working adapter (20s) — Live demo

- On the easy shape, **Confirm** a couple of fields (each needs a one-line
  rationale; this goes through the real tenant-scoped review API).
- Watch the review bar progress. Resolve the rest, then **Generate adapter**.
- A real, runnable `adapter.py` appears. Download it and (optionally) show it
  transforming records:

  ```sh
  python adapter.py < records.json > converted.json
  ```

- **Save to project** persists the approved mapping server-side under the active
  project.

### 4. Enum translation (10s) — Enums

> "Field mapping says *where* a value goes. The enum engine decodes the value
> itself."

Show `OPN → OPEN`, `PND → PENDING`, etc., each with confidence and the evidence,
and note that unseen or ambiguous codes are never silently coerced.

### 5. Drift & repair (20s) — Drift & repair

> "Shipping the adapter is not the end. The customer will change their API."

- Click **Partner renames paidAmount → amountPaid**.
- The before/after schema diff highlights the change; the fingerprint changes;
  the detected drift events appear.
- A **repair proposal** names the closest surviving field with its support score.
  Click **Approve repair** — "applying a repair is always a human action" — and
  the integration is healthy again.

### 6. Close (5s) — Principles

> "Deterministic problems use deterministic code. AI is a hypothesis generator,
> not truth. Uncertainty is never hidden. Generated code is untrusted until
> tested. Every number here comes from a real run — no invented metrics."

## Talking points if asked

- **Why not just an LLM?** Discovery, profiling, mapping, drift, and enum
  translation are deterministic and tested. AI is reserved for genuinely
  ambiguous semantic calls and is only ever one evidence signal.
- **Is it real?** 26 dependency-light packages, 1,061 tests, strict mypy, clean
  ruff. The console drives the same engine the tests exercise.
- **What's not built?** No live customer API calls, no hosted accounts, no
  provider-backed reasoning yet, and the large synthetic benchmark is future
  work. These are stated plainly rather than faked.
