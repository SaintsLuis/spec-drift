import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonical, hashText, matcher, parseRules, prefixOf, type Rule } from './parse.js';

export const CATEGORIES = ['unimplemented', 'untested', 'orphan', 'duplicate', 'spec-drift', 'code-drift'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Config {
  /** Markdown files that define rules. */
  specs: string[];
  /** Files scanned for references (spec files are always excluded). */
  code: string[];
  /** Subset of scanned files that count as tests. */
  tests: string[];
  /** Regex for a rule id. Default matches `BR-01`, `FR-001`, `REQ-7`. */
  idPattern: string;
  /** Rules whose text matches this regex are tracked but not required to have code/tests (e.g. "pending"). */
  ignore?: string;
  /** Categories that make the run exit with code 1. */
  failOn: Category[];
  /** Specs kept outside the repo: repo path -> Google Doc URL, fetched by `spec-drift pull`. */
  pull?: Record<string, string>;
}

export const DEFAULT_CONFIG: Config = {
  specs: ['docs/**/*.md', 'openspec/specs/**/*.md', 'specs/**/*.md', '{SPEC,SPECS,REQUIREMENTS,RULES}*.md'],
  code: ['**/*'],
  tests: ['**/*.{test,spec}.*', '**/{test,tests,__tests__,spec}/**', '**/*_test.*', '**/test_*.py'],
  idPattern: '[A-Z][A-Z0-9]*-\\d+',
  failOn: ['orphan', 'spec-drift'],
};

/** Binary-ish or generated files never hold references worth reporting. */
const SKIP = matcher(['**/*.{png,jpg,jpeg,gif,webp,ico,pdf,zip,gz,woff,woff2,ttf,lock,min.js,map}', '**/package-lock.json', '**/*.md']);

export interface Ref {
  key: string; id: string; file: string; line: number; test: boolean;
  /** Set when the link comes from an OpenSpec change folder rather than an id written in the file. */
  via?: string;
}

export interface Finding { category: Category; key: string; message: string; file?: string; line?: number }

export interface Result {
  rules: Rule[];
  refs: Ref[];
  findings: Finding[];
  /** Merge base the drift was computed against, if any. */
  base?: string;
  failed: boolean;
}

const git = (root: string, args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

export function loadConfig(root: string, path?: string): Config {
  const file = path ?? join(root, 'spec-drift.json');
  if (!existsSync(file)) {
    if (path) throw new Error(`config not found: ${path}`);
    return DEFAULT_CONFIG;
  }
  const user = JSON.parse(readFileSync(file, 'utf8')) as Partial<Config>;
  const bad = (user.failOn ?? []).filter((c) => !CATEGORIES.includes(c));
  if (bad.length) throw new Error(`unknown failOn categories: ${bad.join(', ')} (valid: ${CATEGORIES.join(', ')})`);
  return { ...DEFAULT_CONFIG, ...user };
}

/** Tracked + untracked-but-not-ignored files, so `.gitignore` is respected. */
function listFiles(root: string): string[] {
  return git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean);
}

/**
 * Specs are named explicitly in the config, so read them even if git ignores them (some teams keep docs out of git).
 * Only the literal folder of each glob is listed, to avoid walking node_modules.
 */
function ignoredSpecs(root: string, globs: string[]): string[] {
  const dirs = globs.map((g) => g.slice(0, g.search(/[*?{]/) + 1 || g.length)).map((p) => p.slice(0, p.lastIndexOf('/') + 1)).filter(Boolean);
  if (!dirs.length) return [];
  return git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...new Set(dirs)]).split('\0').filter(Boolean);
}

function collectRules(files: { path: string; content: string }[], cfg: Config) {
  const rules: Rule[] = [];
  const dups: Rule[] = [];
  const seen = new Map<string, Rule>();
  for (const f of files) {
    for (const r of parseRules(f.path, f.content, cfg.idPattern)) {
      const first = seen.get(r.key);
      if (!first) { seen.set(r.key, r); rules.push(r); }
      else if (r.heading && first.file === r.file) {
        // `#### BR-05: details` under a table row is more text for BR-05, not a second definition.
        first.text += '\n' + r.text;
        first.hash = hashText(first.text);
      } else dups.push(r);
    }
  }
  return { rules, dups };
}

function findRefs(root: string, files: string[], rules: Rule[], cfg: Config): Ref[] {
  const isTest = matcher(cfg.tests);
  // Only ids whose prefix is used by some rule count, so `SHA-256` or `UTF-8` in code are not "orphans".
  const prefixes = [...new Set(rules.map((r) => prefixOf(r.key)).filter((p): p is string => !!p))];
  const literals = rules.filter((r) => !prefixOf(r.key)).map((r) => r.key);
  const parts = [];
  if (prefixes.length) parts.push(`(?<![A-Za-z0-9_-])(?:${prefixes.join('|')})-\\d+(?![0-9])`);
  for (const l of literals) parts.push(l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!parts.length) return [];
  const re = new RegExp(parts.join('|'), 'g');

  const refs: Ref[] = [];
  for (const file of files) {
    let content: string;
    try { content = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    if (content.includes('\0')) continue;
    const test = isTest(file);
    content.split(/\r?\n/).forEach((text, i) => {
      for (const m of text.matchAll(re)) refs.push({ key: canonical(m[0]), id: m[0], file, line: i + 1, test });
    });
  }
  return refs;
}

/**
 * OpenSpec links requirements to code without tags: a change folder (`openspec/changes/<name>/`, archived or not)
 * holds delta specs naming the requirements it touches, and its tasks/proposal/design usually name the files it edits.
 * Every requirement in the change is linked to every existing code file the change mentions.
 */
function openspecLinks(root: string, all: string[], codeFiles: Set<string>, cfg: Config): Ref[] {
  const isTest = matcher(cfg.tests);
  const pathRe = /[\w.@-]+(?:\/[\w.@-]+)+\.\w+/g;
  const changes = new Map<string, string[]>();
  for (const f of all) {
    const m = /^((?:.*\/)?openspec\/changes\/(?:archive\/)?[^/]+)\/specs\/[^/]+\/spec\.md$/.exec(f);
    if (m) changes.set(m[1], [...(changes.get(m[1]) ?? []), f]);
  }
  const refs: Ref[] = [];
  for (const [dir, deltas] of changes) {
    const files = new Set<string>();
    for (const doc of ['tasks.md', 'proposal.md', 'design.md']) {
      let text: string;
      try { text = readFileSync(join(root, dir, doc), 'utf8'); } catch { continue; }
      for (const p of text.matchAll(pathRe)) if (codeFiles.has(p[0])) files.add(p[0]);
    }
    if (!files.size) continue;
    const keys = new Set(deltas.flatMap((d) => parseRules(d, readFileSync(join(root, d), 'utf8'), cfg.idPattern).map((r) => r.key)));
    for (const key of keys) for (const file of files) refs.push({ key, id: key, file, line: 1, test: isTest(file), via: dir });
  }
  return refs;
}

/** Changed line numbers (new side) per file, from a zero-context diff against `base`. */
function changedLines(root: string, base: string): Map<string, Set<number> | 'all'> {
  const out = new Map<string, Set<number> | 'all'>();
  let file = '';
  for (const line of git(root, ['diff', '-U0', '--no-color', '--no-renames', base]).split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line === '+++ /dev/null' ? '' : line.slice(6);
      if (file && !out.has(file)) out.set(file, new Set());
    } else if (file && line.startsWith('@@')) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(line)!;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      const set = out.get(file) as Set<number>;
      for (let n = start; n < start + count; n++) set.add(n);
      if (count === 0) set.add(start); // pure deletion: mark the spot
    }
  }
  for (const f of git(root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0').filter(Boolean)) out.set(f, 'all');
  return out;
}

// ponytail: a reference "owns" the next N lines (the comment usually sits above the code it explains).
// Upgrade path: map refs to the enclosing function via a parser if this proves too coarse.
const OWNED_LINES = 30;

export function check(root: string, cfg: Config, baseRef?: string): Result {
  const all = listFiles(root);
  const isSpec = matcher(cfg.specs);
  const isCode = matcher(cfg.code);
  const specFiles = [...new Set([...all.filter(isSpec), ...ignoredSpecs(root, cfg.specs)])].filter(isSpec);
  const codeFiles = all.filter((f) => !isSpec(f) && !SKIP(f) && isCode(f));

  const specs = specFiles.map((path) => ({ path, content: readFileSync(join(root, path), 'utf8') }));
  const { rules, dups } = collectRules(specs, cfg);
  const byKey = new Map(rules.map((r) => [r.key, r]));
  const written = findRefs(root, codeFiles, rules, cfg);
  // A requirement a change once named may since have been renamed or removed: only link live ones.
  const linked = openspecLinks(root, all, new Set(codeFiles), cfg).filter((x) => byKey.has(x.key) && !written.some((w) => w.key === x.key && w.file === x.file));
  const refs = [...written, ...linked];
  const ignore = cfg.ignore ? new RegExp(cfg.ignore) : null;
  const findings: Finding[] = [];
  const refsOf = (key: string) => refs.filter((r) => r.key === key);

  for (const d of dups) {
    const first = byKey.get(d.key)!;
    findings.push({ category: 'duplicate', key: d.key, file: d.file, line: d.line, message: `${d.id} is already defined in ${first.file}:${first.line}` });
  }
  for (const r of rules) {
    if (ignore?.test(r.text)) continue;
    const own = refsOf(r.key);
    if (!own.some((x) => !x.test)) findings.push({ category: 'unimplemented', key: r.key, file: r.file, line: r.line, message: `${r.id} has no code that references it` });
    else if (!own.some((x) => x.test)) findings.push({ category: 'untested', key: r.key, file: r.file, line: r.line, message: `${r.id} has code but no test that references it` });
  }
  for (const ref of refs) {
    if (!byKey.has(ref.key)) findings.push({ category: 'orphan', key: ref.key, file: ref.file, line: ref.line, message: `${ref.id} is referenced but not defined in any spec` });
  }

  let base: string | undefined;
  if (baseRef) {
    base = git(root, ['merge-base', baseRef, 'HEAD']).trim();
    const changed = changedLines(root, base);

    // Rule text at the base, to see which rules were reworded.
    const tracked = new Set(all);
    const before = specFiles.flatMap((path) => {
      // A spec git doesn't track can't have changed in this diff: compare against itself.
      if (!tracked.has(path)) return specs.filter((s) => s.path === path);
      try { return [{ path, content: git(root, ['show', `${base}:${path}`]) }]; } catch { return []; }
    });
    const oldRules = new Map(collectRules(before, cfg).rules.map((r) => [r.key, r]));

    const touched = (ref: Ref) => {
      const c = changed.get(ref.file);
      if (!c) return false;
      if (c === 'all') return true;
      for (let n = ref.line; n < ref.line + OWNED_LINES; n++) if (c.has(n)) return true;
      return false;
    };

    for (const r of rules) {
      const old = oldRules.get(r.key);
      const own = refsOf(r.key);
      if (old && old.hash !== r.hash && own.length) {
        const code = own.filter((x) => !x.test);
        const tests = own.filter((x) => x.test);
        const missing = [
          code.length && !code.some((x) => changed.has(x.file)) ? 'code' : '',
          tests.length && !tests.some((x) => changed.has(x.file)) ? 'tests' : '',
        ].filter(Boolean);
        if (missing.length) findings.push({ category: 'spec-drift', key: r.key, file: r.file, line: r.line, message: `${r.id} was reworded but its ${missing.join(' and ')} did not change` });
      }
      if (old && old.hash === r.hash) {
        // ponytail: linked refs own a whole file, so any edit would flag every requirement linked to it; skipped for code-drift.
        const hit = own.find((x) => !x.test && !x.via && touched(x));
        if (hit) findings.push({ category: 'code-drift', key: r.key, file: hit.file, line: hit.line, message: `code for ${r.id} changed but the rule text did not (still accurate?)` });
      }
    }
  }

  return { rules, refs, findings, base, failed: findings.some((f) => cfg.failOn.includes(f.category)) };
}
