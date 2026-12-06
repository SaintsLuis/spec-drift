#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { check, loadConfig } from './check.js';
import { json, markdown, text } from './report.js';

const HELP = `spec-drift — catch drift between your specs and your code

Usage: spec-drift [options]

  -b, --base <ref>      Also check drift against a git ref (e.g. origin/main)
  -f, --format <fmt>    text (default) | markdown | json
  -c, --config <file>   Config file (default: ./spec-drift.json)
  -C, --cwd <dir>       Repository root (default: current directory)
  -h, --help            Show this help

Exit codes: 0 ok · 1 findings in a "failOn" category · 2 error`;

try {
  const { values } = parseArgs({
    options: {
      base: { type: 'string', short: 'b' },
      format: { type: 'string', short: 'f', default: 'text' },
      config: { type: 'string', short: 'c' },
      cwd: { type: 'string', short: 'C', default: '.' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }
  const root = resolve(values.cwd!);
  const cfg = loadConfig(root, values.config && resolve(values.config));
  const result = check(root, cfg, values.base);
  const render = { text: () => text(result, cfg), markdown: () => markdown(result, cfg), json: () => json(result) }[values.format!];
  if (!render) throw new Error(`unknown format: ${values.format}`);
  console.log(render());
  process.exit(result.failed ? 1 : 0);
} catch (e) {
  const err = e as Error & { stderr?: string };
  console.error(`spec-drift: ${err.stderr?.trim() || err.message}`);
  process.exit(2);
}
