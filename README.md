# Crosswalk

**Different APIs. One data model.**

Crosswalk is a local engineering tool that helps developers connect a partner's API to the data model their own software expects. It reads API schemas and sample data, proposes field matches, explains the reasoning behind them, and lets an engineer review the results before exporting a reusable Python adapter.

![Crosswalk home — partner JSON, field matches, and the proposed internal model](docs/images/home.png)

*The interface previews in this README are the design references for Crosswalk's current frontend. Run the workbench to explore the live implementation.*

## The problem

Imagine an insurance company receiving claim information from several business partners. One partner calls a claim identifier `claimNumber`, another calls it `lossNo`, and a third stores it inside a nested object. They may also use different date formats, status codes, or units for money.

The company's software needs the same consistent format regardless of where the information came from. An integration engineer normally has to understand each API, identify the corresponding fields, write conversion code, test it, and update it whenever the partner changes its API.

Crosswalk helps with that work. For example:

| Partner sends | Your system expects | Conversion |
|---|---|---|
| `lossNo: "CLM-88291"` | `claim_id: "CLM-88291"` | Copy to the corresponding field |
| `occDt: "09/04/26"` | `incident_date: "2026-09-04"` | US date to ISO date |
| `stateCd: "OPN"` | `status: "OPEN"` | Translate a status code |
| `incurredAmt: 14200` | Not yet determined | Ask whether it means reserves, payments, or total incurred |

The last row is important. A name and a number alone may not tell you what the money represents. Crosswalk surfaces that uncertainty rather than treating a guess as a fact.

## Try it locally

You need Python 3.12 or newer and [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/anoor3/crosswalk.git
cd crosswalk
uv sync --python 3.12
uv run uvicorn crosswalk_api.app:create_app --factory --host 127.0.0.1 --port 8001
```

Open [the local workbench](http://127.0.0.1:8001/workspace/) and select **Try it with sample data**. No API key, customer account, or external model provider is needed for the built-in examples.

## A walkthrough of the workbench

### 1. Discover and map an API

Choose one of the three built-in partner APIs. They return the same insurance claims in different formats: clean field names, abbreviations and coded values, or deeply nested structures.

Crosswalk reads the OpenAPI description (a machine-readable description of an API), finds its endpoints and fields, then examines the example records. It uses field names, descriptions, types, and observed values to propose where each field belongs.

![Field mapping interface with source fields, proposed canonical targets, review status, and the evidence inspector](docs/images/mapping.png)

Select a field to see the evidence behind its score and alternative matches. An engineer can confirm a match, correct it, reject it, or leave it unresolved. The score reflects heuristic support for the proposed match; it is not a measured probability of correctness.

Once the review queue is resolved, the mapping demo can export an `adapter.py` for supported scalar copy mappings. More complex conversions can be configured in the conversion workbench.

### 2. Translate coded values

Sometimes two systems use different values for the same concept, not just different field names. For example, a partner represents an open claim as `OPN`, while the internal model uses `OPEN`.

![Enum translation interface with source codes, canonical values, and supporting evidence](docs/images/enums.png)

The enum engine evaluates declared values and their descriptions. Recognized abbreviations can be mapped with evidence; unknown or ambiguous codes remain unresolved instead of being silently converted.

### 3. Convert and test your own data

The conversion workbench lets you paste or load source JSON records and provide an example of the format you want to produce. Review the suggested rules, select the correct sources and transformations, then run a preview.

![Conversion workbench with source and target JSON editors, transformation rules, and output preview](docs/images/conversion.png)

Supported operations include copying fields, converting text and numbers, changing date formats, and converting cents to dollars. Nested object fields are supported; arrays are copied as whole values, not individually transformed.

After successful validation, download the converted JSON or a standalone Python adapter. For example, the supplied conversion demo changes `paid_cents: 125050` into `paid_amount: 1250.50` using an explicit cents-to-dollars rule.

```bash
python adapter.py < records.json > converted.json
```

The adapter runs locally without credentials or a model provider. It can be inspected, tested, and integrated into a larger application.

### 4. Handle changes to a partner API

An integration can break even after it works. A partner might rename `paidAmount` to `amountPaid`, change a status field from text to a number, or remove a field completely.

![Schema change interface showing the before-and-after schema and a proposed repair](docs/images/schema-changes.png)

The schema-change demo compares old and new definitions, reports detected changes, and shows a proposed repair when the backend can produce one safely. The engineer reviews the difference before accepting it. These are simulated partner changes; the demo does not patch or deploy a live production integration.

## Under the hood

The browser is a thin HTML, CSS, and JavaScript workbench served by a FastAPI application. The core engineering logic lives in independent Python packages, so discovery, profiling, mapping, and conversion can be used without the frontend.

```text
   API description + sample records
                 |
                 v
          Discover fields
                 |
                 v
         Profile real values
                 |
                 v
         Rank field matches
                 |
                 v
        Review / resolve ambiguity
                 |
                 v
      Generate adapter + validate output

   Changed schema -> Detect drift -> Propose repair -> Review
```

| Component | What it does |
|---|---|
| [Canonical model](packages/canonical) | Defines the internal insurance data model using typed Pydantic objects, calendar dates, enums, and decimal money values. |
| [Discovery](packages/discovery) | Parses OpenAPI 3.0/3.1, resolves local references, and identifies endpoints and field paths. Unsupported schema constructs are reported explicitly. |
| [Profiler](packages/profiler) | Measures sample types, missing/null values, distinct values, patterns, and date formats. |
| [Mapping](packages/mapping) | Ranks candidate targets using weighted name, description, type, and value evidence. |
| [Review](packages/review) and [enum mapping](packages/enum_mapping) | Record human decisions and translate declared codes with explicit evidence. |
| [Adapters](packages/adapters) and [test generation](packages/testgen) | Provide backend foundations for generating inspectable conversion code and contract tests. |
| [Drift](packages/drift) and [repair](packages/repair) | Detect schema differences and construct repair candidates. |
| [API](apps/api) and [web](apps/web) | Expose the backend through local HTTP endpoints and the workbench. |

Additional packages cover relationship discovery, evaluation, bounded investigation, job orchestration, storage, runtime policies, security, and observability. The service API supports versioned, tenant-scoped review decisions, with optional SQLite persistence for review history.

**Tech stack:** Python 3.12+, FastAPI, Pydantic v2, vanilla HTML/CSS/JavaScript, uv, pytest, Ruff, and mypy.

## Verification and limitations

The three mock APIs serve the same underlying claims in deliberately different shapes. Each has a separate ground-truth mapping used for evaluation and contract tests; the matching engine does not read these answers during inference. This makes it possible to test whether the mapping is correct instead of judging it by how convincing its explanation sounds.

Run the repository's checks with:

```bash
uv run ruff check .
uv run mypy packages
uv run pytest
```

Crosswalk is currently a local development workbench, not a hosted integration platform. It does not provide production customer authentication, continuous live API monitoring, or automatic deployment. The core discovery, profiling, mapping, and conversion paths are deterministic and do not call an LLM. The wider repository contains foundations for additional lifecycle capabilities, but these are not all connected to a production workflow.

## Further reading

- [Workbench instructions](apps/web/README.md)
- [Technical architecture](docs/architecture.md)
- [Evaluation methodology](docs/evaluation-methodology.md)
- [Local HTTP API](docs/API.md)
- [Release notes and engineering history](docs/releases)
