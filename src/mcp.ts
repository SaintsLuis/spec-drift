import { createInterface } from 'node:readline';
import { canonical } from './parse.js';
import { check, defaultBase, loadConfig, type Config, type Result } from './check.js';
import { text } from './report.js';

/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC), so coding agents can check drift and look up rules
 * while they work. Runs in the agent's working directory.
 */

const TOOLS = [
  {
    name: 'check_drift',
    description:
      'Check whether the specs (business rules, requirements) and the code drifted apart in the current changes: rules reworded without code changes, code changed under an unchanged rule, references to rules that do not exist. Run it before finishing a task that touched specs or code.',
    inputSchema: {
      type: 'object',
      properties: {
        base: { type: 'string', description: 'Git ref to compare against. Default: the main branch.' },
        all: { type: 'boolean', description: 'Also list rules with no code or tests (can be long). Default: false.' },
      },
    },
  },
  {
    name: 'get_rule',
    description: 'Look up a rule or requirement by id (e.g. BR-02, FR-001, cli-archive/task-completion-check): what it says, where it is defined, and which code and test files implement it.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
];

function checkDrift(root: string, cfg: Config, args: { base?: string; all?: boolean }) {
  const base = args.base ?? defaultBase(root);
  const r = check(root, cfg, base);
  const keep = (c: string) => args.all || c.endsWith('drift') || cfg.failOn.includes(c as never);
  const shown: Result = { ...r, findings: r.findings.filter((f) => keep(f.category)) };
  const hidden = r.findings.length - shown.findings.length;
  return text(shown, cfg) + (hidden ? `\n\n(${hidden} coverage findings hidden; pass all: true to list them)` : '') + (base ? '' : '\n\n(no main branch found: drift was not checked, only coverage)');
}

function getRule(root: string, cfg: Config, id: string) {
  const r = check(root, cfg);
  const want = canonical(id.trim());
  const rules = r.rules.filter((x) => x.key === want || x.key.endsWith(`/${want}`) || canonical(x.id) === want);
  if (!rules.length) return `No rule ${id} is defined in the specs.`;
  return rules
    .map((rule) => {
      const refs = r.refs.filter((x) => x.key === rule.key);
      const list = (test: boolean) => [...new Set(refs.filter((x) => x.test === test).map((x) => (x.via ? x.file : `${x.file}:${x.line}`)))].join(', ') || 'none';
      return `${rule.key} — ${rule.file}:${rule.line}\n${rule.text}\n\nCode: ${list(false)}\nTests: ${list(true)}`;
    })
    .join('\n\n---\n\n');
}

export function serve(root: string, configPath?: string) {
  const send = (msg: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  createInterface({ input: process.stdin }).on('line', (line) => {
    let req: { id?: number | string; method: string; params?: any };
    try { req = JSON.parse(line); } catch { return; }
    if (req.id === undefined) return; // notifications need no answer
    try {
      if (req.method === 'initialize') {
        send({ id: req.id, result: { protocolVersion: req.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'spec-drift', version: '0' } } });
      } else if (req.method === 'tools/list') {
        send({ id: req.id, result: { tools: TOOLS } });
      } else if (req.method === 'tools/call') {
        const { name, arguments: args = {} } = req.params ?? {};
        const cfg = loadConfig(root, configPath);
        let out: string;
        try {
          if (name === 'check_drift') out = checkDrift(root, cfg, args);
          else if (name === 'get_rule') out = getRule(root, cfg, String(args.id ?? ''));
          else throw new Error(`unknown tool: ${name}`);
          send({ id: req.id, result: { content: [{ type: 'text', text: out }] } });
        } catch (e) {
          const err = e as Error & { stderr?: string };
          send({ id: req.id, result: { content: [{ type: 'text', text: `spec-drift: ${err.stderr?.trim() || err.message}` }], isError: true } });
        }
      } else if (req.method === 'ping') {
        send({ id: req.id, result: {} });
      } else {
        send({ id: req.id, error: { code: -32601, message: `method not found: ${req.method}` } });
      }
    } catch (e) {
      send({ id: req.id, error: { code: -32603, message: (e as Error).message } });
    }
  });
}
