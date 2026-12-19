# Changelog

## Unreleased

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
