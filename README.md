# spec-drift

**Your spec says one thing. Your code does another. Nobody noticed.**

![spec-drift catching a pull request that changes the spec without the code](assets/demo.gif)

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

`.gitignore` is respected for code. Spec files are read even if ignored.

## CLI

```text
spec-drift [--base <ref>] [--format text|markdown|json] [--config <file>] [--cwd <dir>]
```

Exit codes: `0` ok · `1` findings in a `failOn` category · `2` error. Uncommitted changes count, so you can run it locally before pushing.

## Roadmap

- [ ] AI check (bring your own key): "does this function actually do what BR-38 says?"
- [ ] Link OpenSpec requirements to code without manual tags
- [ ] Function-level ownership instead of the 30-line window

## License

MIT
