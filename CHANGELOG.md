# Changelog

## Unreleased

- Rebuilt the web UI as a single monochrome, developer-tool application — fixed
  top bar, left sidebar, and four views (Mapping / Conversion / Enums / Schema
  changes) — replacing the previous marketing-style landing page. Removed all
  gradients, emoji, hero copy, and the standalone conversion page.
- Added a **drift & repair** workflow to the console: pick a schema change the
  partner "deployed", see the before/after diff and detected drift events, and
  approve a human-reviewed repair proposal. Backed by a new
  `/workbench/drift` endpoint over the real `crosswalk_drift` / `crosswalk_repair`
  engines.
- Added **projects**: name a customer integration and persist its approved
  mappings server-side through the tenant-scoped `/mappings` store.
- Added an **enum translation** panel that decodes coded status values
  (`OPN → OPEN`) via the real enum engine, with confidence and evidence.
- Added a 90-second demo script at `docs/demo-script.md`.
- Made the live mapping console interactive end to end: confirm / correct / reject
  / leave-unresolved each field through the real tenant-scoped `/reviews` API, with
  a live review bar (per-state counts and a resolved-of-total progress track).
- Added **Generate adapter**: once every field is resolved, the console builds a
  conversion plan from the confirmed mappings and produces a runnable, downloadable
  `adapter.py` via `/workbench/conversion/export`.
- Rebuilt the web workbench as a dark "integration control room": a live mapping
  console that runs the real discover → profile → map pipeline against the easy,
  medium, and hard mock APIs, with confidence bars, explicit status, and
  expandable weighted-evidence drawers.
- Added `GET /workbench/example/{difficulty}` to serve each mock-API example.
- Preserved the conversion workbench at `/workspace/convert.html` and reskinned it
  to match the brand.
- Added queue, security, deployment, observability, validation, playbook, and multimodal foundations.
- Kept provider integrations, migrations, and cloud resources behind explicit future boundaries.
