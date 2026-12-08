import { CATEGORIES, type Category, type Config, type Finding, type Result } from './check.js';

const TITLES: Record<Category, string> = {
  'spec-drift': 'Rule reworded, code/tests untouched',
  'code-drift': 'Code changed, rule untouched',
  orphan: 'References to undefined rules',
  duplicate: 'Rules defined twice',
  unimplemented: 'Rules with no code',
  untested: 'Rules with code but no tests',
};
const ORDER: Category[] = ['spec-drift', 'code-drift', 'orphan', 'duplicate', 'unimplemented', 'untested'];

function stats(r: Result) {
  const withCode = new Set(r.refs.filter((x) => !x.test).map((x) => x.key));
  const withTest = new Set(r.refs.filter((x) => x.test).map((x) => x.key));
  const total = r.rules.length;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const code = r.rules.filter((x) => withCode.has(x.key)).length;
  const tested = r.rules.filter((x) => withTest.has(x.key)).length;
  return { total, code, tested, codePct: pct(code), testPct: pct(tested) };
}

const group = (r: Result) => ORDER.map((c) => [c, r.findings.filter((f) => f.category === c)] as const).filter(([, fs]) => fs.length);
const where = (f: Finding) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '');

export function text(r: Result, cfg: Config): string {
  const s = stats(r);
  const out = [`spec-drift: ${s.total} rules · ${s.codePct}% with code · ${s.testPct}% with tests${r.base ? ` · diff vs ${r.base.slice(0, 8)}` : ''}`];
  for (const [cat, fs] of group(r)) {
    out.push('', `${cfg.failOn.includes(cat) ? '✖' : '•'} ${TITLES[cat]} (${fs.length})`);
    for (const f of fs) out.push(`  ${f.message}  ${where(f)}`);
  }
  if (!r.findings.length) out.push('', '✔ no findings');
  return out.join('\n');
}

export function markdown(r: Result, cfg: Config): string {
  const s = stats(r);
  const out = [
    '<!-- spec-drift -->',
    `### ${r.failed ? '❌' : '✅'} spec-drift`,
    '',
    `**${s.total}** rules · **${s.code}** with code (${s.codePct}%) · **${s.tested}** with tests (${s.testPct}%)`,
  ];
  for (const [cat, fs] of group(r)) {
    const blocking = cfg.failOn.includes(cat);
    const lines = fs.map((f) => `- ${f.message} — \`${where(f)}\``);
    // Drift is what a reviewer needs to see; coverage lists can be long, so fold them.
    if (cat === 'spec-drift' || cat === 'code-drift' || blocking) out.push('', `#### ${blocking ? '🚫' : '⚠️'} ${TITLES[cat]} (${fs.length})`, '', ...lines);
    else out.push('', `<details><summary>${TITLES[cat]} (${fs.length})</summary>`, '', ...lines, '', '</details>');
  }
  return out.join('\n') + '\n';
}

export function json(r: Result): string {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, r.findings.filter((f) => f.category === c).length]));
  return JSON.stringify({ ...stats(r), base: r.base, failed: r.failed, counts, findings: r.findings, rules: r.rules.map(({ hash, text, ...rest }) => rest) }, null, 2);
}

export function sarif(r: Result, cfg: Config): string {
  return JSON.stringify({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'spec-drift',
          rules: CATEGORIES.map((id) => ({ id, shortDescription: { text: TITLES[id] } })),
        },
      },
      results: r.findings.map((f) => ({
        ruleId: f.category,
        level: cfg.failOn.includes(f.category) ? 'error' : 'warning',
        message: { text: f.message },
        ...(f.file ? {
          locations: [{
            physicalLocation: {
              artifactLocation: { uri: f.file.split('/').map(encodeURIComponent).join('/') },
              ...(f.line ? { region: { startLine: f.line } } : {}),
            },
          }],
        } : {}),
      })),
    }],
  }, null, 2);
}
