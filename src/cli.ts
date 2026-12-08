#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { check, defaultBase, loadConfig } from './check.js';
import { serve } from './mcp.js';
import { pull } from './pull.js';
import { json, markdown, sarif, text } from './report.js';

const HELP = `spec-drift — catch drift between your specs and your code

Usage: spec-drift [options]
       spec-drift pull [options]   Copy Google Docs listed under "pull" in the config into the repo
       spec-drift mcp              MCP server for coding agents (tools: check_drift, get_rule)
       spec-drift hook             Claude Code Stop hook: send the agent back if its changes drifted

  -b, --base <ref>      Also check drift against a git ref (e.g. origin/main)
  -f, --format <fmt>    text (default) | markdown | json | sarif
  -c, --config <file>   Config file (default: ./spec-drift.json)
  -C, --cwd <dir>       Repository root (default: current directory)
  -h, --help            Show this help

Exit codes: 0 ok · 1 findings in a "failOn" category · 2 error`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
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
  if (positionals[0] === 'pull') {
    for (const p of await pull(root, cfg.pull ?? {})) console.log(`pulled ${p}`);
    process.exit(0);
  }
  if (positionals[0] === 'mcp') serve(root, values.config && resolve(values.config));
  else if (positionals[0] === 'hook') {
    // Claude Code passes stop_hook_active when the agent is already continuing because of this hook: let it stop.
    const input = process.stdin.isTTY ? {} : JSON.parse(readFileSync(0, 'utf8') || '{}');
    const base = values.base ?? defaultBase(root);
    if (input.stop_hook_active || !base) process.exit(0);
    const result = check(root, cfg, base);
    // Only drift blocks: coverage gaps and old orphans were there before the agent started.
    const drift = result.findings.filter((f) => f.category.endsWith('drift'));
    if (!drift.length) process.exit(0);
    console.error(`${text({ ...result, findings: drift }, cfg)}\n\nUpdate the code or the spec so they agree, or explain why the rule text is still accurate.`);
    process.exit(2); // exit 2 = Claude Code sends stderr back to the agent instead of stopping
  } else if (positionals.length) throw new Error(`unknown command: ${positionals[0]}`);
  else {
    const result = check(root, cfg, values.base);
    const render = { text: () => text(result, cfg), markdown: () => markdown(result, cfg), json: () => json(result), sarif: () => sarif(result, cfg) }[values.format!];
    if (!render) throw new Error(`unknown format: ${values.format}`);
    console.log(render());
    process.exit(result.failed ? 1 : 0);
  }
} catch (e) {
  const err = e as Error & { stderr?: string };
  console.error(`spec-drift: ${err.stderr?.trim() || err.message}`);
  // In a hook, exit 2 would trap the agent on our own error: 1 is a non-blocking error.
  process.exit(process.argv.includes('hook') ? 1 : 2);
}
