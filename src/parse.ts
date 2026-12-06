import { createHash } from 'node:crypto';
import { basename, dirname } from 'node:path';

/** A rule defined in a spec file. */
export interface Rule {
  /**
   * Canonical key used for matching: `BR-1` for `BR-01`, `capability/slug` for OpenSpec.
   * Ids in a `specs/<feature>/` folder are scoped (`001-login/FR-1`): Spec Kit restarts at FR-001 in every feature.
   */
  key: string;
  /** The id as written in the spec. */
  id: string;
  file: string;
  line: number;
  text: string;
  hash: string;
  /** Headings may elaborate a rule already defined in a table or list. */
  heading: boolean;
}

/** Glob -> RegExp. Supports `**`, `*`, `?` and `{a,b}`. Paths use `/`. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') { braces++; re += '(?:'; }
    else if (c === '}' && braces) { braces--; re += ')'; }
    else if (c === ',' && braces) re += '|';
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function matcher(globs: string[]): (path: string) => boolean {
  const res = globs.map(globToRegExp);
  return (p) => res.some((r) => r.test(p));
}

/** `BR-01` and `BR-1` are the same rule. */
export function canonical(id: string): string {
  const m = /^(.*?)-0*(\d+)$/.exec(id);
  return m ? `${m[1]}-${m[2]}` : id;
}

export function prefixOf(key: string): string | null {
  const m = /^([A-Za-z][A-Za-z0-9_]*)-\d+$/.exec(key);
  return m ? m[1] : null;
}

export const hashText = (t: string) => createHash('sha1').update(t.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
const slug = (s: string) => s.toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Finds rule definitions in a markdown spec. A definition is an id at the *start* of:
 * a table row (`| BR-01 | ... |`), a list item (`- **FR-001**: ...`), or a heading (`### BR-01 ...`).
 * OpenSpec `### Requirement: Name` headings become `capability/name-slug`.
 * Ids mentioned mid-sentence are references, not definitions.
 */
export function parseRules(file: string, content: string, idPattern: string): Rule[] {
  const ID = `\\**(${idPattern})\\**`;
  const tableRe = new RegExp(`^\\|\\s*${ID}\\s*\\|(.*)$`);
  const listRe = new RegExp(`^\\s*[-*+]\\s+${ID}\\s*[:.)\\-–—]\\s*(.*)$`);
  const headRe = new RegExp(`^(#{1,6})\\s+${ID}\\b\\s*[:.\\-–—]?\\s*(.*)$`);
  const reqRe = /^(#{1,6})\s+Requirement:\s*(.+)$/;
  const capability = basename(dirname(file));
  const scope = /(?:^|\/)specs\/([^/]+)\//.exec(file)?.[1];

  const lines = content.split(/\r?\n/);
  const rules: Rule[] = [];
  let fence = false;

  // Body of a heading: everything until the next heading of the same or higher level.
  const sectionBody = (start: number, level: number) => {
    const body = [];
    for (let j = start + 1; j < lines.length; j++) {
      const h = /^(#{1,6})\s/.exec(lines[j]);
      if (h && h[1].length <= level) break;
      body.push(lines[j]);
    }
    return body.join('\n');
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;

    let id: string | undefined, key: string | undefined, text: string | undefined, heading = false;
    let m: RegExpExecArray | null;
    if ((m = tableRe.exec(line))) {
      id = m[1]; text = m[2].replace(/\s*\|\s*$/, '');
    } else if ((m = listRe.exec(line))) {
      id = m[1]; text = m[2];
      // Wrapped list items: keep indented continuation lines that aren't new items.
      for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]) && !/^\s*[-*+]\s/.test(lines[j]); j++) text += '\n' + lines[j];
    } else if ((m = reqRe.exec(line))) {
      id = `${capability}/${slug(m[2])}`; key = id; heading = true;
      text = m[2] + '\n' + sectionBody(i, m[1].length);
    } else if ((m = headRe.exec(line))) {
      id = m[2]; heading = true;
      text = m[3] + '\n' + sectionBody(i, m[1].length);
    }
    if (!id || text === undefined) continue;
    rules.push({ key: key ?? (scope ? `${scope}/${canonical(id)}` : canonical(id)), id, file, line: i + 1, text: text.trim(), hash: hashText(text), heading });
  }
  return rules;
}
