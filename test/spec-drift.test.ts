import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { check, DEFAULT_CONFIG } from '../src/check.js';
import { sarif } from '../src/report.js';
import { globToRegExp, parseRules } from '../src/parse.js';
import { docId, unescape } from '../src/pull.js';

test('glob', () => {
  assert.ok(globToRegExp('docs/**/*.md').test('docs/a/b/c.md'));
  assert.ok(globToRegExp('docs/**/*.md').test('docs/c.md'));
  assert.ok(!globToRegExp('docs/*.md').test('docs/a/c.md'));
  assert.ok(globToRegExp('**/*.{test,spec}.*').test('src/x/a.spec.ts'));
  assert.ok(globToRegExp('**/{test,__tests__}/**').test('src/__tests__/a.ts'));
  assert.ok(!globToRegExp('**/*.{test,spec}.*').test('src/a.ts'));
});

test('parses table, list, heading and OpenSpec rules; ignores mentions and code fences', () => {
  const md = [
    '| BR-01 | Orders over $50 ship free |',
    '| Flag big orders (BR-13) | Ops |',
    '- **FR-001**: System MUST create accounts',
    '  across two lines',
    '- FR-002: System MUST log in',
    'As described in BR-01, nothing here is a definition.',
    '```',
    '- BR-99: inside a code block',
    '```',
    '## REQ-7 Export',
    'Body of req 7',
    '### Requirement: Change Selection',
    'The command SHALL select changes.',
    '#### Scenario: x',
    '- **WHEN** y',
  ].join('\n');
  const rules = parseRules('openspec/specs/cli-archive/spec.md', md, DEFAULT_CONFIG.idPattern);
  assert.deepEqual(rules.map((r) => r.key), ['cli-archive/BR-1', 'cli-archive/FR-1', 'cli-archive/FR-2', 'cli-archive/REQ-7', 'cli-archive/change-selection']);
  assert.match(rules[1].text, /across two lines/);
  assert.match(rules[4].text, /Scenario/);
  assert.match(rules[3].text, /Change Selection/); // REQ-7 section runs until a heading of the same or higher level
});

// --- end to end on a throwaway git repo ---

function repo(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'spec-drift-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  g('config', 'core.autocrlf', 'false');
  const write = (fs: Record<string, string>) => {
    for (const [p, c] of Object.entries(fs)) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), c);
    }
  };
  write(files);
  g('add', '-A');
  g('commit', '-qm', 'init');
  return { dir, write, commit: () => { g('add', '-A'); g('commit', '-qm', 'change'); } };
}

const SPEC = [
  '| ID | Rule |',
  '|---|---|',
  '| BR-01 | Customers must pay before an order ships |',
  '| BR-02 | Returns are accepted within 30 days |',
  '| BR-03 | Pending: not decided yet |',
].join('\n');

const CODE = Array.from({ length: 80 }, (_, i) => (i === 0 ? '// BR-01: hold shipping until paid' : i === 50 ? '// BR-02 return window' : `const x${i} = ${i};`)).join('\n');

test('coverage: unimplemented, untested, orphan, ignore; hashes like SHA-256 are not orphans', () => {
  const r = repo({
    'docs/rules.md': SPEC + '\n\n#### BR-02: details\nMore text for BR-02, not a duplicate.\n',
    'src/orders.ts': CODE + '\n// see BR-09\n// uses SHA-256 and UTF-8\n',
    'src/orders.spec.ts': "it('BR-01: holds unpaid orders', () => {})",
  });
  const res = check(r.dir, { ...DEFAULT_CONFIG, ignore: 'Pending' });
  const by = (c: string) => res.findings.filter((f) => f.category === c).map((f) => f.key);
  assert.deepEqual(by('untested'), ['BR-2']);
  assert.deepEqual(by('unimplemented'), []); // BR-3 ignored as pending
  assert.deepEqual(by('orphan'), ['BR-9']);
  assert.deepEqual(by('duplicate'), []);
  assert.equal(res.failed, true); // orphan is in failOn by default
});

test('drift: reworded rule with untouched code/tests, and code change under an unchanged rule', () => {
  const r = repo({
    'docs/rules.md': SPEC,
    'src/orders.ts': CODE,
    'src/orders.spec.ts': "it('BR-01', () => {}); it('BR-02', () => {})",
  });
  // Reword BR-01, and edit the code right under the BR-02 comment.
  r.write({
    'docs/rules.md': SPEC.replace('must pay before an order ships', 'must pay in full before an order ships'),
    'src/orders.ts': CODE.replace('const x55 = 55;', 'const x55 = 56;'),
  });
  r.commit();
  const res = check(r.dir, DEFAULT_CONFIG, 'HEAD~1');
  const drift = res.findings.filter((f) => f.category.endsWith('drift')).map((f) => `${f.category}:${f.key}`);
  // BR-01's code file changed (orders.ts) but its test did not -> tests flagged. BR-02 code changed, rule did not.
  assert.deepEqual(drift.sort(), ['code-drift:BR-2', 'spec-drift:BR-1']);
  assert.match(res.findings.find((f) => f.category === 'spec-drift')!.message, /tests did not change/);
});

test('drift: an edit far from any reference is not attributed to a rule', () => {
  const r = repo({ 'docs/rules.md': SPEC, 'src/orders.ts': CODE, 'src/orders.spec.ts': "it('BR-01 BR-02', () => {})" });
  r.write({ 'src/orders.ts': CODE.replace('const x40 = 40;', 'const x40 = 41;') });
  const res = check(r.dir, DEFAULT_CONFIG, 'HEAD'); // uncommitted changes count too
  assert.deepEqual(res.findings.filter((f) => f.category.endsWith('drift')), []);
});

test('OpenSpec: change folders link requirements to the files their tasks name, no tags needed', () => {
  const spec = '## Requirements\n### Requirement: Task Check\nThe command SHALL check tasks.\n### Requirement: Undocumented\nNo change names files for this.\n';
  const r = repo({
    'openspec/specs/cli-archive/spec.md': spec,
    'openspec/changes/archive/2025-01-01-add-archive/specs/cli-archive/spec.md': '## ADDED Requirements\n### Requirement: Task Check\nx\n### Requirement: Since Removed\ny\n',
    'openspec/changes/archive/2025-01-01-add-archive/tasks.md': '- [x] Create `src/archive.ts`\n- [x] Test in test/archive.test.ts\n- [x] Mentions src/missing.ts too\n',
    'src/archive.ts': 'export const archive = 1;\n',
    'test/archive.test.ts': 'archive\n',
  });
  const res = check(r.dir, DEFAULT_CONFIG);
  const by = (c: string) => res.findings.filter((f) => f.category === c).map((f) => f.key);
  assert.deepEqual(by('unimplemented'), ['cli-archive/undocumented']);
  assert.deepEqual(by('untested'), []);
  assert.deepEqual(by('orphan'), []); // "Since Removed" is no longer in the specs: not linked, not an orphan

  r.write({ 'openspec/specs/cli-archive/spec.md': spec.replace('check tasks.', 'check tasks and skip drafts.'), 'src/other.ts': '1' });
  r.commit();
  const drift = check(r.dir, DEFAULT_CONFIG, 'HEAD~1').findings.filter((f) => f.category.endsWith('drift'));
  assert.deepEqual(drift.map((f) => `${f.category}:${f.key}`), ['spec-drift:cli-archive/task-check']);

  r.write({ 'src/archive.ts': 'export const archive = 2;\n' });
  assert.deepEqual(check(r.dir, DEFAULT_CONFIG, 'HEAD').findings.filter((f) => f.category === 'code-drift'), []); // whole-file links skip code-drift
});

test('pull: Google Doc ids and markdown escapes from the export', () => {
  assert.equal(docId('https://docs.google.com/document/d/1mffMF9FaUJ3WwRmKNJGMBxfnxA4SmOFG2oQ7CcToUMw/edit?tab=t.0'), '1mffMF9FaUJ3WwRmKNJGMBxfnxA4SmOFG2oQ7CcToUMw');
  assert.equal(docId('https://example.com/x'), null);
  // What Google's export looks like: escaped punctuation; `\|` inside a cell must survive.
  const md = unescape(String.raw`| **BR\-01** | Free shipping over $50\! \| no codes |
\- BR\-02: Returns within 30 days\.`);
  assert.equal(md, String.raw`| **BR-01** | Free shipping over $50! \| no codes |
- BR-02: Returns within 30 days.`);
  assert.deepEqual(parseRules('docs/rules.md', md, DEFAULT_CONFIG.idPattern).map((r) => r.key), ['BR-1', 'BR-2']);
});

test('Spec Kit: FR ids are scoped per feature, linked through tasks.md, checklists are not duplicates', () => {
  const r = repo({
    'specs/001-login/spec.md': '- **FR-001**: Users MUST log in with email\n- **FR-002**: Lock after 5 failed attempts\n',
    'specs/001-login/tasks.md': '- [X] T001 [US1] Create `src/login.ts`\n- [X] T002 [US1] Test in `tests/login.test.ts`\n',
    'specs/001-login/checklists/requirements.md': '- FR-001: covered\n',
    'specs/002-export/spec.md': '- **FR-001**: Users MUST export to CSV\n',
    'specs/002-export/tasks.md': '- [ ] T001 Create src/export.ts\n',
    'src/login.ts': '1', 'tests/login.test.ts': '1', 'src/export.ts': '1',
    'src/audit.ts': '// FR-002: lockout is audited\n// FR-001 is ambiguous: two features define it\n',
  });
  const res = check(r.dir, DEFAULT_CONFIG);
  const by = (c: string) => res.findings.filter((f) => f.category === c).map((f) => f.key);
  assert.deepEqual(by('duplicate'), []);
  assert.deepEqual(by('orphan'), []);
  assert.deepEqual(by('unimplemented'), []);
  assert.deepEqual(by('untested'), ['002-export/FR-1']);
  assert.ok(res.refs.some((x) => x.key === '001-login/FR-2' && x.file === 'src/audit.ts')); // unambiguous written id resolves to its feature
  assert.ok(!res.refs.some((x) => x.file === 'src/audit.ts' && x.key.endsWith('FR-1')));
});

test('mcp: an agent can check drift and look up a rule over stdio', () => {
  const r = repo({ 'docs/rules.md': SPEC, 'src/orders.ts': CODE, 'src/orders.spec.ts': "it('BR-01 BR-02', () => {})" });
  r.write({ 'docs/rules.md': SPEC.replace('must pay before', 'must pay in full before') });
  const call = (id: number, name: string, args: object) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const input = [JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }), call(2, 'check_drift', { base: 'HEAD' }), call(3, 'get_rule', { id: 'BR-1' })].join('\n') + '\n';
  const cli = join(import.meta.dirname, '../src/cli.js');
  const out = execFileSync(process.execPath, [cli, 'mcp'], { cwd: r.dir, input, encoding: 'utf8' }).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(out[0].result.serverInfo.name, 'spec-drift');
  assert.match(out[1].result.content[0].text, /BR-01 was reworded/);
  assert.equal(out[2].result.content[0].text.split('\n')[1], 'Customers must pay in full before an order ships'); // no trailing table pipe
  assert.match(out[2].result.content[0].text, /Code: src\/orders\.ts:1\nTests: src\/orders\.spec\.ts:1/);
});

test('SARIF locates shop findings and follows the configured severity', () => {
  const { dir } = repo({
    'docs/checkout rules.md': '- BR-01: Orders over $50 ship free\n',
    'src/checkout.ts': '// BR-02: an undefined shipping rule\n',
  });
  const result = check(dir, DEFAULT_CONFIG);
  const report = JSON.parse(sarif(result, DEFAULT_CONFIG));
  assert.equal(report.version, '2.1.0');
  assert.equal(report.runs.length, 1);
  const [run] = report.runs;
  assert.equal(run.tool.driver.name, 'spec-drift');
  const orphan = run.results.find((finding: { ruleId: string }) => finding.ruleId === 'orphan');
  const missing = run.results.find((finding: { ruleId: string }) => finding.ruleId === 'unimplemented');
  assert.ok(run.tool.driver.rules.some((rule: { id: string }) => rule.id === orphan.ruleId));
  assert.equal(orphan.level, 'error');
  assert.equal(missing.level, 'warning');
  assert.deepEqual(orphan.locations[0].physicalLocation, {
    artifactLocation: { uri: 'src/checkout.ts' },
    region: { startLine: 1 },
  });
  assert.equal(missing.locations[0].physicalLocation.artifactLocation.uri, 'docs/checkout%20rules.md');
});
