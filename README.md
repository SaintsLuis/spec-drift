# spec-drift

**Your spec says one thing. Your code does another. Nobody noticed.**

![spec-drift catching a pull request that changes the spec without the code](assets/demo.gif)

**See it live:** [the comment it leaves on a real pull request](https://github.com/SaintsLuis/spec-drift-example/pull/1).

`spec-drift` reads the rules in your spec (`BR-01`, `FR-001`, OpenSpec requirements…), finds the code and tests that reference them, and on every pull request tells you when the two drift apart.

A small online shop. Its spec says orders over $50 ship free, returns are accepted for 30 days, and so on. Then a pull request changes the spec to "$75" without touching the code, shortens the return window in code to 14 days without touching the spec, and references a rule nobody wrote:

```text
$ npx @saintsluis/spec-drift --base main

spec-drift: 5 rules · 80% with code · 60% with tests · diff vs 2ebb4cc2

✖ Rule reworded, code/tests untouched (1)
  BR-02 was reworded but its code and tests did not change  docs/rules.md:6

• Code changed, rule untouched (1)
  code for BR-04 changed but the rule text did not (still accurate?)  src/returns.ts:3

✖ References to undefined rules (1)
  BR-06 is referenced but not defined in any spec  src/returns.ts:8

• Rules with no code (1)
  BR-05 has no code that references it  docs/rules.md:9

• Rules with code but no tests (1)
  BR-04 has code but no test that references it  docs/rules.md:8
```

Run it yourself: `npm run build && bash examples/demo.sh` (the shop lives in [`examples/shop`](examples/shop)).

## Why

Spec-driven development is everywhere now: you (or your AI agent) write the spec, then the code. Tools like OpenSpec and Spec Kit are great at the *before*. Nothing checks the *after*. Specs get edited and the code stays put. Code gets "fixed" and the spec still describes the old behavior. Six months later the spec is fiction.

`spec-drift` is the missing check. Zero dependencies, no AI, no account. It runs in under a second.

## What it reports

| Category | Meaning | Fails CI by default |
|---|---|---|
| `spec-drift` | A rule's text changed in this PR, but the code or tests that reference it did not | ✅ |
| `orphan` | Code references a rule id that no spec defines (typo, deleted rule) | ✅ |
| `code-drift` | Code right under a rule reference changed, but the rule text did not. Is the spec still accurate? | |
| `duplicate` | The same id is defined twice | |
| `unimplemented` | A rule no code references | |
| `untested` | A rule with code but no test that references it | |

To upload findings to GitHub code scanning, save the report with `spec-drift --format sarif > spec-drift.sarif` and pass the file to `github/codeql-action/upload-sarif`. Categories in `failOn` appear as errors. The command still exits nonzero when those findings are present.

## How rules and references are found

**Rules** are ids at the *start* of a table row, list item or heading in your spec files:

```markdown
| BR-01 | Orders over $50 ship free |           ← table
- **FR-001**: System MUST create accounts      ← list (Spec Kit style)
### REQ-7 Export to CSV                        ← heading
### Requirement: Change Selection              ← OpenSpec → id `cli-archive/change-selection`
```

An id mentioned mid-sentence is a reference, not a definition. `BR-1` and `BR-01` are the same rule.

**References** are any mention of the id in your code. A comment works, and so does a test name:

```ts
// BR-03: one discount code per order
if (order.codes.length > 1) throw new Error('Discount codes cannot be combined');

test('BR-03: codes cannot be combined', ...)
```

Only prefixes your specs actually use count, so `SHA-256` or `UTF-8` in code are never "orphans". A reference "owns" the 30 lines below it. That is how a code change is tied to a rule.

### OpenSpec and Spec Kit: no tags needed

Projects built with OpenSpec or Spec Kit work without tagging anything. Both tools write one folder per change, and that folder already says which requirements the change is about and which files it edits:

```md
## ADDED Requirements                      ← openspec/changes/archive/2025-08-13-add-archive-command/specs/cli-archive/spec.md
### Requirement: Task Completion Check
- [x] 1.1 Create `src/core/archive.ts`     ← tasks.md in the same folder

- **FR-003**: A colour MUST be one ...     ← specs/007-vault-api/spec.md (Spec Kit)
- [X] T002 Create `app/Http/Resources/VaultResource.php`   ← tasks.md in the same folder
```

spec-drift links each requirement to every existing file its folder's `tasks.md`, `plan.md`, `proposal.md` or `design.md` mentions. A reworded requirement whose files did not change is flagged as spec drift.

| Repo | Requirements | Before (tags only) | Now |
|---|---|---|---|
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | 333 | 0% with code | 76% with code |
| [Monica](https://github.com/monicahq/monica) (Spec Kit, 219 features) | 4,274 | 4,214 false "duplicates" | 98% with code, 0 duplicates |

Spec Kit numbers requirements from FR-001 in every feature, so ids in `specs/<feature>/` are scoped to the feature (`007-vault-api/FR-3`). A plain `FR-003` in code counts when only one feature defines it. The links cover a whole change, and so are coarser than tags: every requirement of a Spec Kit feature shares its files. For the same reason they do not trigger code drift. Tags still work and are more precise.

## Use it in CI

```yaml
# .github/workflows/spec-drift.yml
on: pull_request
permissions: { contents: read, pull-requests: write }
jobs:
  spec-drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: SaintsLuis/spec-drift@v0
```

It posts a report on the PR (and updates it on each push) and fails the job on any `failOn` finding. Any other CI works too: `npx @saintsluis/spec-drift --base origin/main --format markdown`.

## Use it with coding agents

Agents write most spec-driven code now. They also leave the spec behind. spec-drift can stop that before the pull request exists.

**MCP server.** Gives the agent two tools. `check_drift` reports drift in the current changes, and `get_rule` answers "what does BR-02 say, and which files implement it?".

```sh
claude mcp add spec-drift -- npx -y @saintsluis/spec-drift mcp      # Claude Code
claude mcp add spec-drift -- cmd /c npx -y @saintsluis/spec-drift mcp   # Claude Code on Windows
```

```json
{ "mcpServers": { "spec-drift": { "command": "npx", "args": ["-y", "@saintsluis/spec-drift", "mcp"] } } }
```

The JSON goes in `.cursor/mcp.json` for Cursor. VS Code uses `.vscode/mcp.json`, with `servers` in place of `mcpServers`.

**Claude Code hook.** It won't let the agent finish with drift. If the agent's changes reword a rule without its code (or the reverse), the report goes back to the agent and it keeps working. Coverage gaps that were already there never block. Add this to `.claude/settings.json`:

```json
{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "npx -y @saintsluis/spec-drift hook" }] }] } }
```

**Any other agent.** Add one line to `AGENTS.md`: *Before finishing, run `npx @saintsluis/spec-drift --base main` and fix any drift it reports.*

## Specs in Google Docs

Your rules don't have to live in the repo. List the docs under `pull` in `spec-drift.json`:

```json
{ "pull": { "docs/rules.md": "https://docs.google.com/document/d/1AbC.../edit" } }
```

`npx @saintsluis/spec-drift pull` exports each doc as markdown into that path. Commit the file. From then on, every edit to the doc shows up as a diff in the pull request, and spec-drift checks it like any other spec.

- **Docs shared as "anyone with the link"** need no setup.
- **Private docs** need either a service account key (create one in Google Cloud, share the doc with its email, point `GOOGLE_APPLICATION_CREDENTIALS` at the key file) or any access token in `GOOGLE_ACCESS_TOKEN`, for example `gcloud auth print-access-token`.

In CI, set `pull: true` on the action. It pulls the docs before checking, so a doc edited since the last commit is compared against the committed copy:

```yaml
      - uses: SaintsLuis/spec-drift@v0
        with: { pull: true }
        env:  # private docs only
          GOOGLE_APPLICATION_CREDENTIALS: ${{ runner.temp }}/key.json
```

## Config

Optional `spec-drift.json` at the repo root:

```json
{
  "specs": ["docs/**/*.md"],
  "code": ["src/**"],
  "tests": ["**/*.spec.ts"],
  "idPattern": "(RN|FR)-\\d+",
  "ignore": "Pending|Rejected",
  "failOn": ["orphan", "spec-drift", "untested"]
}
```

| Key | Default |
|---|---|
| `specs` | `docs/**/*.md`, `openspec/specs/**/*.md`, `specs/**/*.md`, `SPEC*.md`, `REQUIREMENTS*.md`, `RULES*.md` |
| `code` | everything git tracks (minus markdown, lockfiles and binaries) |
| `tests` | `*.test.*`, `*.spec.*`, `test/`, `tests/`, `__tests__/`, `*_test.*`, `test_*.py` |
| `idPattern` | `[A-Z][A-Z0-9]*-\d+` |
| `ignore` | none. Rules whose text matches are not required to have code (e.g. pending or rejected rules) |
| `failOn` | `["orphan", "spec-drift"]` |
| `pull` | none. Repo path → Google Doc URL, fetched by `spec-drift pull` |

`.gitignore` is respected for code. Spec files are read even if ignored.

## CLI

```text
spec-drift [--base <ref>] [--format text|markdown|json|sarif] [--config <file>] [--cwd <dir>]
spec-drift pull     # copy the Google Docs listed under "pull" into the repo
spec-drift mcp      # MCP server for coding agents
spec-drift hook     # Claude Code Stop hook
```

Exit codes: `0` ok · `1` findings in a `failOn` category · `2` error. Uncommitted changes count, so you can run it locally before pushing.

## Roadmap

- [ ] AI check (bring your own key): "does this function actually do what BR-38 says?"
- [x] Link OpenSpec requirements to code without manual tags
- [x] The same for Spec Kit
- [x] MCP server and Claude Code hook for coding agents
- [ ] `pull` from Notion and Confluence
- [ ] Function-level ownership instead of the 30-line window

## License

MIT
