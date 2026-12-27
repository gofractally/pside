# API reference

The API explorer shows parameter types, examples and return values. The descriptions in this reference apply to the schema versions bundled with this release.

## Reading the types

A question mark marks an optional value. In a GraphQL query, an exclamation mark means a value must be present. Square brackets describe a list. In a service signature, `u32` and `u64` are unsigned integers. Preserve all digits when passing a 64-bit ID through JavaScript.

## Client

### ai_status

`ai_status() → String`

Read models already shared with PsiDE through the AI app without opening a permission prompt.

**Returns**  JSON catalog with ready and models. Each available model has a connection identifier, provider, model name and supported formats. Capability, context and pricing data may be incomplete.

### ai_models

`ai_models() → String`

Refresh the model list after an explicit user action. AI can ask the user which models PsiDE may access.

**Returns**  JSON catalog with ready and models. Each available model has a connection identifier, provider, model name and supported formats. Capability, context and pricing data may be incomplete. Use the chosen connection in subsequent requests.

### ai_find_models

`ai_find_models(requirements: String) → String`

Filter already shared models locally without prompting or contacting a provider. Every condition must match a known value.

- **requirements**  JSON object. Set chat, tools, vision, structuredOutput or reasoning to booleans. minContextWindow, minInputTokens and minOutputTokens are positive token counts. maxInputPrice and maxOutputPrice are nonnegative USD per million tokens.

**Returns**  JSON with models matching all requirements and ready indicating whether any matched.

```
{"tools":true,"minContextWindow":32768,"maxInputPrice":3}
```

### ai

`ai(request: String) → String`

Ask AI for one completion and wait for the result. The provider credential stays outside PsiDE.

- **request**  JSON text up to 1 MiB with connection, purpose, provider, format and input. Use a shared model’s connection and supported format. For chat provide input.model and input.messages. For responses use input.model and input.input.

**Returns**  Provider reply as JSON text in the selected format. Parse it before inspecting messages or tool calls.

```
{"connection":"<shared connection>","purpose":"Review this test","provider":"local","format":"chat","input":{"model":"<shared model>","messages":[{"role":"user","content":"Suggest one boundary test for an empty list."}],"max_tokens":256}}
```

### ai_submit

`ai_submit(request: String) → String`

Submit a cancellable request to the AI app. This may require a user decision if the model has not been shared.

- **request**  JSON text up to 1 MiB with connection, purpose, provider, format and input. Use a shared model’s connection and supported format. For chat provide input.model and input.messages. For responses use input.model and input.input.

**Returns**  An opaque job ID to use with ai_poll or ai_cancel in the same account session.

```
{"connection":"<shared connection>","purpose":"Review this test","provider":"local","format":"chat","input":{"model":"<shared model>","messages":[{"role":"user","content":"Suggest one boundary test for an empty list."}],"max_tokens":256}}
```

### ai_poll

`ai_poll(id: String) → String`

Continue or check a request submitted by PsiDE.

- **id**  Job ID returned by ai_submit for this PsiDE session.

**Returns**  JSON with state queued, running, done or failed. On done, parse the reply string as JSON. On failure, check error.

```
{"state":"running"}
```

### ai_cancel

`ai_cancel(id: String)`

Stop tracking an outstanding AI request and ask the provider to abort work already in progress.

- **id**  Job ID returned by ai_submit for this PsiDE session.

**Returns**  No payload. The provider may have already processed some of the request.

### git_key

`git_key() → String`

Ask the Git app for the active account’s signing key. Git requires at least one repository shared with PsiDE.

**Returns**  OpenSSH public key line to pass as expected to git_sign.

### git_sign

`git_sign(repository: String, expected: String, payload: Vec<u8>) → String`

Request a Vault-approved signature for one commit in a repository shared with PsiDE for writing.

- **repository**  Exact repository name from Git, including any app prefix, such as pside/tickets.
- **expected**  Exact public key returned by git_key before the user reviewed this commit.
- **payload**  Bytes of the unsigned Git commit body, preserving all line endings. Exclude the object header and gpgsig field.

**Returns**  Armored SSH signature to fold into the commit’s gpgsig header. Compute the final object ID after adding it.

### live

`live(query: Vec<u8>) → Live`

Watch either local repositories shared with PsiDE or changes to GitHub access. Use a separate subscription for each provider.

- **query**  Prepared client PQL selection bytes. Include github(watch:true) to choose GitHub, or omit it for the local Git list.

**Returns**  Packed initial answer and subsequent changes for the active Home account. An account change ends the session.

```
Prepare { user repositories } for Git and { user github(watch:true) } for GitHub.
```

### git_repo

`git_repo(request: String) → String`

Send a repository request from the PsiDE view to Git. The Git app enforces the active account’s local read, write and creation permissions.

- **request**  JSON text up to 512 KiB. Use list to discover shared names, request with access create, read or write, or create with an unqualified project name. Use refs, has, get, put and advance with the exact returned name.

**Returns**  JSON specific to the operation. refs includes name, refs, bytes and write. get reads a base64 object chunk from a byte offset. put accepts chunks up to 192 KiB and validates the final object ID.

```
{"op":"request","access":"write","name":"tickets"}
After approval, send {"op":"refs","name":"tickets"}.
```

### github_status

`github_status(repo: String) → String`

Check PsiDE’s access without prompting. An exact repository grant takes precedence over a broader one.

- **repo**  GitHub owner/repo, such as gofractally/tickets, or "*" for all repositories visible to the token. Names are normalized to lowercase.

**Returns**  JSON with ready and state. When ready, grant identifies the current permission, scope is its actual coverage and write controls push access. Other states are missing, changed, expired and exhausted. Unshared connections appear missing.

```
{"ready":false,"state":"missing"}
```

### github_authorize

`github_authorize(repo: String, write: bool) → String`

Ask the user to share GitHub access with PsiDE. A named request can use the owner’s broader connection while sharing just that repository.

- **repo**  GitHub owner/repo, such as gofractally/tickets, or "*" for all repositories visible to the token. Names are normalized to lowercase.
- **write**  False requests fetch access. True also requests permission to push, subject to the token’s GitHub permissions.

**Returns**  A request ID valid for ten minutes. Open the GitHub approval view with this ID, then call github_poll. A new request from the same app for this scope supersedes the earlier one.

```
{"repo":"gofractally/tickets","write":false}
```

### github_poll

`github_poll(id: String) → String`

Check an approval request made by PsiDE. A final answer can be collected only once.

- **id**  Request ID from github_authorize for the current account and requesting app.

**Returns**  JSON with pending:true while waiting, state:declined if refused, or the current github_status result after approval. Save the grant for github_execute.

```
{"ready":false,"pending":true}
```

### github_release

`github_release(repo: String)`

Give up PsiDE’s permission and cancel pending requests at the selected scope. The owner’s Vault connection remains intact.

- **repo**  Exact grant scope to release. Use "*" for the broad grant. A separate named grant can survive, and vice versa.

**Returns**  No payload. Check github_status again to see whether a different grant still permits access.

### github_execute

`github_execute(repo: String, grant: String, job: String, operation: String) → String`

Run one supported GitHub operation with PsiDE’s current grant. Replaced or revoked grants invalidate in-flight replies. An already submitted write may still take effect.

- **repo**  Use "*" only for repository discovery. For all other operations supply a concrete owner/repo, even with a broad grant.
- **grant**  Current grant identifier from github_status or a successful github_poll. Refresh after access changes.
- **job**  A unique job ID of 32 lowercase hexadecimal characters generated by the caller. Retain it to cancel the request.
- **operation**  JSON text, at most 12 MiB. Use repositories with page for "*". For owner/repo use repository, branches, branch, ref, history, compare, commit, tree or blob. Pages start at 1. Object IDs are 40 lowercase hex characters. With write access use putBlob (base64 content), putTree (tree entries and optional base_tree), putCommit (tree, parents, message and optional author, committer or signature), createBranch or advanceBranch (branch and sha). Branch updates forbid force pushes.

**Returns**  JSON text with numeric status, body as a string and headers, optionally including link for pagination. Parse a successful JSON body separately. Unsuccessful HTTP responses have an empty body. Repository discovery limits entries to full_name and private.

```
For repo "gofractally/git", pass operation as the JSON string {"op":"ref","branch":"main"}. For repo "*", use {"op":"repositories","page":1}.
```

### github_cancel

`github_cancel(repo: String, job: String)`

Ask Supervisor to stop PsiDE’s outstanding GitHub operation.

- **repo**  Same repository or discovery scope as the original execute call.
- **job**  Original 32-character lowercase hexadecimal job ID.

**Returns**  No payload. Cancellation cannot reverse a change already accepted by GitHub.

### cmd_templates

`cmd_templates() → Progress`

List starter projects bundled with PsiDE. This works without a network connection.

**Returns**  One line for each template. react supplies a web app, while rust and cpp include a Wasm module and React interface.

```
clpsi pside templates
```

### cmd_new

`cmd_new(name: String, template: Option<String>) → Progress`

Generate the named starter as a ZIP archive and save it to a user-selected location.

- **name**  App name of up to 24 lowercase letters, digits or single hyphens. Start with a letter, avoid the x- prefix and finish with a letter or digit.
- **template**  react by default. Use rust or cpp to include a Wasm source module.

**Returns**  Terminal output indicating the saved archive or that the user cancelled. Extract the archive to open the project.

```
clpsi pside new demo --template rust -o demo.zip
```

### cmd_test

`cmd_test(suite: String, report: Option<String>) → Progress`

Run a scripted scenario against the local test chain. The script can exercise multiple actors without submitting live transactions.

- **suite**  tickets runs the bundled suite. file reads one user-selected, nonempty UTF-8 JSON script up to 2 MiB.
- **report**  Use text for readable steps and a digest, or json for one machine-readable report. Defaults to text.

**Returns**  Terminal output with test steps and results. A failed assertion reports an error.

```
clpsi pside test file test/chain.json --report json
```

### cmd_verify

`cmd_verify(sdk: Option<String>, report: Option<String>) → Progress`

Direct the CLI to verify a bundle locally with a trusted SDK. The plugin itself refuses verification so an app cannot certify its own output.

- **sdk**  Path to a trusted local PsiDE SDK in the host command.
- **report**  Optional host output format. Use json for a machine-readable report.

**Returns**  The plugin returns an error directing users to a compatible clpsi or the editor’s Verify command. Only the local host produces a verification report.

```
clpsi pside verify demo.zip --sdk /path/to/trusted/PsiDE --report json
```

### cmd_help

`cmd_help() → Progress`

Show PsiDE command-line usage.

**Returns**  Usage lines for templates, project creation, local test scripts and trusted verification.

```
clpsi pside help
```

### stage

`stage(account: String, name: String, path: String, bytes: Vec<u8>, total: u64)`

Write one assembled release file to Files under /apps/pside and record its digest. Stage files sequentially. Retrying identical bytes is safe. Use a new folder for a changed build.

- **account**  Target app account, which must match the signed-in Home account.
- **name**  Single release folder name without a .br suffix. Use the same name for every file in the build.
- **path**  Release-relative path up to 512 bytes, such as site/index.html. Avoid hidden components, parent traversal and .br suffixes.
- **bytes**  Complete file contents, up to 1 MiB. Supply raw bytes.
- **total**  Sum of all release file sizes in bytes. Keep this positive value unchanged across calls.

**Returns**  No payload. Files may ask the user for storage permission. The build becomes publishable only after the staged bytes match the declared total.

```
For two files of 3,120 and 4,096 bytes, pass total 7216 on both calls.
```

### publish

`publish(account: String, name: String) → String`

Publish the exact staged folder without changing its listing. Accounts reviews the code and site entry. Files checks the folder CID against the build, activates the site and retains it in the same transaction.

- **account**  Target app account, which must match the signed-in Home account.
- **name**  Exact release folder name used when staging this build on this device.

**Returns**  The release CID after the approved transaction is submitted. A changed folder or incomplete build stops publication.

```
{"account":"demo","name":"demo-v2"}
```

### publishListing

`publishListing(account: String, name: String, title: String, summary: String, category: String) → String`

Publish a staged build and its listing in one transaction. Accounts reviews the code and site entry, Files activates and retains the site, and App Store reviews the card. Its fields must match the staged profile.json. A rejected listing rolls back the transaction.

- **account**  Target app account, which must match the signed-in Home account.
- **name**  Exact release folder name used when staging this build on this device.
- **title**  Public app title matching profile.json’s name exactly.
- **summary**  Short description matching the staged profile’s summary exactly.
- **category**  App Store category matching the staged profile’s category exactly.

**Returns**  The approved release CID after transaction submission. A mismatched profile, changed folder or declined approval prevents publication.

## Queries

### github

`github(watch: Boolean!): String!`

Watch this app’s grant changes in the GitHub connector.

- **watch**  True subscribes to GitHub instead of Git. False keeps the local repository subscription.

**Returns**  An opaque revision in GitHub mode, otherwise an empty string. Refresh permissions when it changes. This value cannot authorize a fetch.

```
{ user github(watch:true) }
```

### repositories

`repositories: [String!]!`

Watch local repositories shared by Git with the active PsiDE account.

**Returns**  Names PsiDE can read, including writable repositories. The list is empty when this subscription is in GitHub mode.

```
{ user repositories }
```

### user

`user: String!`

Identify the Home account associated with this subscription.

**Returns**  The signed-in Psibase account name. A session change requires a new subscription.

## Client types

### Live

`{ block: u32, pending: bool, followed: bool, answer: Vec<u8> }`

One live query result. Decode answer with the same prepared PQL selection used to make the request.

**Returns**  block is the source block number, zero for a local answer. pending marks unconfirmed changes. followed indicates automatic updates. answer holds the packed result bytes.

### Progress

`{ lines: Vec<String>, done: bool }`

One batch of terminal output from a command.

**Returns**  Print lines in order. A true done flag ends the command. Otherwise wait for the next batch.

## Schema versions

The paired JSON reference is in `docs/api-reference.json`. Each entry is associated with a specific schema digest. Edit the descriptions alongside any API change, then rebuild and verify the release.
