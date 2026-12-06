import { createSign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Copies specs that live outside the repo (Google Docs) into markdown files inside it,
 * so they get history, show up in pull request diffs, and can be checked like any other spec.
 */

export const docId = (url: string) => /\/document\/d\/([\w-]{20,})/.exec(url)?.[1] ?? (/^[\w-]{20,}$/.test(url) ? url : null);

/** Google escapes punctuation in its markdown export (`etc\!`, `BR\-01`). Keep `\|` and `\\`: they matter in tables. */
export const unescape = (md: string) => md.replace(/\\([-.!+#()_[\]*`~>])/g, '$1');

/** Access token from GOOGLE_ACCESS_TOKEN, or a service account key in GOOGLE_APPLICATION_CREDENTIALS. Null = public docs only. */
async function token(): Promise<string | null> {
  if (process.env.GOOGLE_ACCESS_TOKEN) return process.env.GOOGLE_ACCESS_TOKEN;
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!file) return null;
  const key = JSON.parse(readFileSync(file, 'utf8'));
  if (key.type !== 'service_account') throw new Error(`${file} is not a service account key; set GOOGLE_ACCESS_TOKEN instead`);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/drive.readonly', aud: key.token_uri, iat: now, exp: now + 3600 })}`;
  const jwt = `${body}.${createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url')}`;
  const res = await fetch(key.token_uri, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  if (!res.ok) throw new Error(`google token: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

async function fetchDoc(id: string, auth: string | null): Promise<string> {
  const res = auth
    ? await fetch(`https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=text/markdown`, { headers: { authorization: `Bearer ${auth}` } })
    : await fetch(`https://docs.google.com/document/d/${id}/export?format=md`);
  // A private doc fetched without auth redirects to an HTML sign-in page instead of failing.
  if (!res.ok || /text\/html/.test(res.headers.get('content-type') ?? '')) {
    const hint = auth ? 'share the doc with the account behind the token' : 'share it as "anyone with the link", or set GOOGLE_APPLICATION_CREDENTIALS / GOOGLE_ACCESS_TOKEN';
    throw new Error(`could not read Google Doc ${id} (${res.status}): ${hint}`);
  }
  return res.text();
}

/** `pull` maps a repo path to a Google Doc URL. Returns the paths written. */
export async function pull(root: string, sources: Record<string, string>): Promise<string[]> {
  const entries = Object.entries(sources);
  if (!entries.length) throw new Error('nothing to pull: add "pull": { "docs/rules.md": "https://docs.google.com/document/d/…" } to spec-drift.json');
  const auth = await token();
  for (const [path, url] of entries) {
    const id = docId(url);
    if (!id) throw new Error(`not a Google Doc URL: ${url}`);
    const md = unescape(await fetchDoc(id, auth)).replace(/\r\n/g, '\n').trimEnd();
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), `<!-- Pulled from ${url} by spec-drift pull. Edit the Google Doc, not this file. -->\n\n${md}\n`);
  }
  return entries.map(([p]) => p);
}
