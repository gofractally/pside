# Audit in PsiDE

## Check your project

In the editor, open **Audit** beside **Tests**. PsiDE checks the current working files locally, including edits made since the last build. Select **Violations** or **Warnings** and search by path, rule or explanation. Select a finding to focus its line in the editor. After making changes, reopen **Audit** to refresh. **Coding standards** shows the reasoning behind the checks.

The same review is available from the PsiDE command line. Use the CLI from a built release, or replace `pside` below with `node /path/to/site/pside.mjs` from that release.

```sh
pside audit
pside audit ./my-app --json
pside audit --standards
pside audit --help
```

The scanner reads an existing project with a root `pside.json`. It does not build, run project code, edit files, contact a provider or call a model. A project audit checks all eligible files as new source, so existing JavaScript counts as a violation. Each result includes a one-based line, rule, severity, suggested correction and reason. The JSON report includes counts, skipped files by count, omitted details and the review mode.

| Exit | Meaning |
|---|---|
| 0 | Complete review with no violations. Warnings are allowed. |
| 1 | Complete review with violations. |
| 2 | Partial coverage, no eligible source or a command error. Check this even if there are also violations. |

Use **I confirm deployed records need migration** or `pside audit --migrate-deployed` only for an existing deployment with data to convert. This changes the advice for that audit. Closing the panel resets confirmation. Assistant chats require their own confirmation.

## Automatic review

The auditor checks the coding assistant’s draft before it can open as a project. It highlights the file and line and sends a short correction to the coding agent. Select the findings badge to return to the latest review. Fixing a finding clears it. The same rules apply to focused edits, imported replies and CLI agent drafts.

A local worker uses deterministic rules. It needs no network, API key or second model. For a blocking finding in a final edit, the selected agent can try one repair within its existing call budget. A paid provider can charge for that turn. Warnings alone never request an additional turn. An unresolved violation prevents the agent from completing the draft, even when it asks to finish without changing the code. Ordinary builds outside the assistant are unaffected.

## Why these standards matter

| Practice | Reason |
|---|---|
| Keep Wasm small | Each node or client that uses a module must load its code. Check the size of the compiled Wasm when adding a dependency. Extra code costs storage and can increase compilation time. |
| Minimize work per action | Chain services execute on a single thread. Time spent parsing, copying or scanning during one action delays other users’ actions and reduces network throughput. |
| Keep JSON at the UI boundary | Linking a JSON library can enlarge a Wasm module. Parsing a text payload on every call also consumes CPU that could serve other requests. |
| Publish typed interfaces | TypeScript and typed PSSZ records catch mismatches early and give other applications an explicit contract for fields, arguments and results. |
| Select the fields a query needs | Reading fewer rows and encoding smaller responses can lower latency. Spending less server time per request allows the same server to handle more users. |
| Declare realistic PSSZ bounds | The schema can select narrower offsets at compile time. This saves bytes without running a compression pass for each message. |

For example, a Rust list of at most 15 tags with at most 16 UTF-8 bytes per tag can declare both limits.

```rust
#[psio(max = 15, element(max = 16))]
tags: Vec<String>,
```

In the type-derived PSSZ layout, 240 bytes of text plus 15 one-byte offsets fit in 255 bytes. At 15 entries the offset table takes 15 bytes, compared with 60 for an unbounded list. Bounds still require validation. Choose limits the application actually enforces and verify wire compatibility before changing a deployed schema. A change in offset width changes the encoding.

These principles guide the review. A finding explains its likely cost. Use the performance measurements below to check the actual effect on your workload.

## Project data

Every new chat starts in **Storage · Development**. Use the new typed format directly. Do not add legacy readers, migration code or fallback writes. A manifest, saved account, release folder, local preview, development chain or claim in a model response cannot establish deployment.

If this project already has deployed records to convert, expand **Storage · Development** and confirm the records before the first prompt. **Storage · Migration** applies to this chat only. Resetting or reopening the assistant clears confirmation. A blank project cannot use migration mode. For the command line use `pside agent --project DIR --migrate-deployed` with the task. Both controls record an explicit user confirmation. Neither contacts a chain to infer production status.

For a confirmed migration, read the old records only for conversion. Use a temporary external reader, verify that the typed records are complete, then remove the reader. Never write both formats or move JSON into a plugin or service. Keep any existing protocol commitments byte-compatible unless the protocol is explicitly versioned.

## Review rules

| Finding | What the assistant should do |
|---|---|
| typescript-required | Write TypeScript for application code and tests. Use .ts for scripts, .tsx for JSX and .mts for ES modules. Update source references and run type checking. New hand-written JavaScript files block completion. Edits to pre-existing JavaScript prompt a conversion warning. |
| text-query | Use prepared PQL for reads and subscriptions. A text host call can return a JSON document inside a binary response, even when the node spoke PQL. |
| hex-binary | Pass typed byte arrays. Text representations inflate fields and cost a conversion at each endpoint. |
| hex-conversion | Review whether the conversion belongs at a display, file path or provider boundary. This is an advisory finding. |
| untyped-page | Select the PSSZ plugin transport and return binary byte fields. Check calls without arguments and events too. |
| dynamic-wire | Review open-ended payloads against a published schema. Opaque encrypted bytes and genuine dynamic boundaries need context. |
| json-service | Keep JSON out of chain services, including shared code used by a service. This finding has highest priority. |
| json-plugin | Keep JSON out of client plugins. An external adapter or UI can translate provider JSON into typed fields. |
| pjson-review | Explain why a typed, evolvable schema is impractical. New PJSON writers prompt a warning. Reading or validating existing PJSON alone stays quiet. |
| json-pssz, json-result | Use typed binary arguments and selectable results. Do not serialize JSON into a string or byte field. |
| json-storage, json-storage-read | Store structured values or typed records. UI-only storage findings are warnings. Plugin or service findings block completion. |

Ordinary JSON confined to the UI, such as parsing a provider response, is allowed. A TypeScript import of an emitted .mjs module is valid. The language check ignores conventional build, generated and vendor directories. Tests receive language checks and are excluded from the JSON scan.

## Choosing a representation

Start with typed PSSZ fields. Optional fields, enums and versioned records handle ordinary evolution. A transfer with a known sender, recipient, amount and optional memo belongs in a typed record.

Reserve PJSON for genuinely self-describing values where the field names and types are determined at runtime and a type-safe interface is impractical. For example, a user-defined document can have a typed owner, revision and permissions while its open-ended content uses PJSON. Explain that boundary in the schema documentation. A packed representation allows zero-copy access through views. Where canonical bytes matter, use the appropriate canonical encoding or canonicalization step for the wire profile. Decoding an entire object may allocate.

A PJSON warning asks for a design review. It never permits a JSON text payload in a client plugin or service, nor does it recommend wrapping JSON text in PJSON.

## Coverage and limitations

PsiDE compares the original and proposed project roles in pside.json. It follows component paths and unit dependencies, including shared libraries. A service takes precedence over a plugin. The checker also looks for common paths and Rust attributes. Changing a library into a deployed component triggers inspection even when its source bytes are unchanged.

The worker checks Rust, C/C++, JavaScript and TypeScript. It masks comments and strings, recognizes JSON literals and follows simple local assignments. It compares occurrences in the same file and function. It can miss wrappers, dynamic behavior or flows across functions, and it can flag legitimate compatibility code. It cannot guarantee the absence of JSON. It never executes repository code to review a change.

Source that may contain secrets is reviewed locally. Only fixed diagnostics and locations for such source reach the worker. Credential files, unsupported paths and files exceeding 512 KiB are skipped. The scanner excludes recognized test-only fixtures and inline Rust tests from runtime data rules. The TypeScript rule still checks JavaScript test files. An assistant review is limited to 64 files, 4 MiB of combined text, 24 displayed findings and five seconds in the worker. The full project review runs in batches of up to 64 files and 4 MiB. It counts all findings and retains up to 10,000 details, prioritizing violations. The UI reports partial coverage and omitted details.

## Compare measurements

Open **Tests**, run a project and select **Performance** in the result summary. Run the same suites and cases again to compare with a previous run in project history. **Export JSON** saves counts and labels. In a live local service preview, use **Performance** beside the account controls. Choose **Baseline & restart** to start a second measurement window on the same preview. Restarting the preview discards the live baseline.

The disposable ledger measures encoded action arguments and query bodies before the harness turns data into hexadecimal. Schema downloads, scans, File operations and stored bytes have different counters. Database counts cover rows visited and returned by the VM's range scans. They do not measure unique records or point lookups. The live broker compares recent responses for exactly matching requests using a private per-session cache of at most 32 entries and 512 KiB. The JSON indicator checks a bounded prefix for plausible objects or arrays. A positive result is a reason to inspect types.

Browser-only suites can report the actual encoded Uint8Array buffers they use.

```js
const meter = globalThis.__psidePerf
meter?.action("tickets.issue", encodedArgs)
meter?.query("tickets", "/pql", requestBytes, responseBytes)
meter?.files("brochure", "read", rawBytes)
meter?.files("brochure", "write", rawBytes)
meter?.files("brochure", "stored", compressedBytes)
```

Use stable public operation labels. Counters retain no sampled contents. Browser fixtures are self-reported. Only record storage bytes when the actual stored representation is available. Empty runs are identified in the inspector. The byte figures exclude signatures, transaction envelopes and transport headers unless a signature is itself a field of the action arguments.


## Verify the CLI and browser entry points

The project test suite runs the scanner and the command parser inside PsiDE. The process and loopback checks also exercise the built CLI and its local HTTP server. From the source checkout with Node 22.18 or newer, point the tests at a built release.

```sh
PSIDE_CLI=/path/to/release/site/pside.mjs node --test tests/audit-cli.node.mts
```
