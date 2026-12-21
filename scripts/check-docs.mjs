import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import GithubSlugger from 'github-slugger';
import MarkdownIt from 'markdown-it';
import { parseDocument } from 'yaml';

const root = realpathSync(process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url)));
const catalogFile = 'docs/primitives.yaml';
const decisionsDir = path.join(root, 'docs', 'decisions');
const markdown = new MarkdownIt({ html: true });
const docs = new Map();
const problems = [];

function insideRoot(target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function existsInRepo(target) {
  return insideRoot(target) && existsSync(target) && insideRoot(realpathSync(target));
}

function* markdownFiles(dir, recursive) {
  if (!existsInRepo(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (recursive && entry.isDirectory()) {
      yield* markdownFiles(target, true);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      yield target;
    }
  }
}

function document(file) {
  if (!docs.has(file)) {
    const env = {};
    const tokens = markdown.parse(readFileSync(file, 'utf8'), env);
    docs.set(file, { tokens, env });
  }
  return docs.get(file);
}

function headingText(tokens) {
  return tokens
    .map(token => {
      if (token.children) {
        return headingText(token.children);
      }
      if (['text', 'code_inline', 'emoji'].includes(token.type)) {
        return token.content;
      }
      if (token.type === 'softbreak' || token.type === 'hardbreak') {
        return ' ';
      }
      return '';
    })
    .join('');
}

function headingAnchors(file) {
  const page = document(file);
  if (!page.anchors) {
    const slugger = new GithubSlugger();
    page.anchors = new Set();
    page.tokens.forEach((token, index) => {
      if (token.type === 'heading_open') {
        page.anchors.add(slugger.slug(headingText(page.tokens[index + 1].children)));
      }
    });
  }
  return page.anchors;
}

function localLink(page, href) {
  if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
    return null;
  }
  const hash = href.indexOf('#');
  const pathname = decodeURIComponent((hash === -1 ? href : href.slice(0, hash)).split('?')[0]);
  const anchor = hash === -1 ? '' : decodeURIComponent(href.slice(hash + 1));
  const target = pathname.startsWith('/')
    ? path.resolve(root, pathname.slice(1))
    : pathname
      ? path.resolve(path.dirname(page), pathname)
      : page;
  return { target, anchor };
}

function checkLink(page, location, href) {
  try {
    const link = localLink(page, href);
    if (!link) {
      return;
    }
    const { target, anchor } = link;
    if (!existsInRepo(target)) {
      problems.push(`${location}: missing or out-of-repo local target "${href}"`);
    } else if (anchor && target.endsWith('.md') && statSync(target).isFile() && !headingAnchors(target).has(anchor)) {
      problems.push(`${location}: missing heading anchor in "${href}"`);
    }
  } catch (error) {
    problems.push(`${location}: invalid link destination "${href}" (${error.message})`);
  }
}

function checkLinks(page) {
  const { tokens, env } = document(page);
  const relative = path.relative(root, page);
  const checked = new Set();
  let line = 1;
  for (const token of tokens) {
    if (token.map) {
      line = token.map[0] + 1;
    }
    for (const child of token.children ?? []) {
      const href = child.attrGet(child.type === 'image' ? 'src' : 'href');
      if (href !== null) {
        checkLink(page, `${relative}:${line}`, href);
        checked.add(href);
      }
    }
  }
  for (const reference of Object.values(env.references ?? {})) {
    if (!checked.has(reference.href)) {
      checkLink(page, relative, reference.href);
    }
  }
}

function readStatuses(page) {
  const { tokens, env } = document(page);
  const statuses = [];
  tokens.forEach((token, index) => {
    const previous = tokens[index - 1];
    if (token.type !== 'inline' || previous?.type !== 'paragraph_open' || previous.level !== 0) {
      return;
    }
    token.content.split('\n').forEach((line, lineIndex) => {
      if (!/^\s*(\*\*|__)Status:\1/.test(line)) {
        return;
      }
      const children = markdown
        .parseInline(line, env)[0]
        .children.filter(node => !(node.type === 'text' && !node.content.trim()))
        .filter(node => !(node.type === 'html_inline' && node.content.startsWith('<!--')));
      statuses.push({ line: token.map[0] + lineIndex + 1, values: children.slice(3) });
    });
  });
  return statuses;
}

function checkDecision(page, decisions) {
  const relative = path.relative(root, page);
  const statuses = readStatuses(page);
  if (statuses.length !== 1) {
    problems.push(`${relative}: expected exactly one **Status:** line`);
    return;
  }
  const { line, values } = statuses[0];
  const [text, link, label, end] = values;
  const status = text?.type === 'text' && text.content.trim();
  if (status === 'Accepted' && values.length === 1) {
    return;
  }
  const location = `${relative}:${line}`;
  if (status !== 'Superseded by' || values.length !== 4 || link?.type !== 'link_open' || end?.type !== 'link_close') {
    problems.push(`${location}: expected Accepted or Superseded by followed by a link to the replacement ADR`);
    return;
  }

  const href = link.attrGet('href');
  if (!href) {
    problems.push(`${location}: replacement link is missing a destination`);
    return;
  }
  try {
    const destination = localLink(page, href);
    const replacement = destination && decisions.get(destination.target);
    if (replacement && label.type === 'text' && label.content === replacement && replacement > decisions.get(page)) {
      return;
    }
  } catch {
    // Report invalid destinations with the required ADR link format.
  }
  problems.push(`${location}: replacement link must name and point to a higher-numbered local ADR: "${href}"`);
}

function checkDecisions(pages) {
  const decisions = new Map();
  for (const page of pages) {
    const filename = path.basename(page);
    if (path.dirname(page) === decisionsDir && filename !== '0000-template.md' && /^\d{4}-.+\.md$/.test(filename)) {
      decisions.set(page, filename.slice(0, 4));
    }
  }
  for (const page of decisions.keys()) {
    checkDecision(page, decisions);
  }
  return decisions.size;
}

const isMapping = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = value => typeof value === 'string' && value.trim().length > 0;

function catalogProblem(message) {
  problems.push(`${catalogFile}: ${message}`);
}

function checkFields(entry, fields, location) {
  for (const key of Object.keys(entry)) {
    if (!fields.includes(key)) {
      catalogProblem(`${location} has unexpected field "${key}"`);
    }
  }
}

function indexEntries(entries, kind, fields, textFields) {
  const indexed = new Map();
  if (!Array.isArray(entries)) {
    catalogProblem(`expected a list for ${kind}`);
    return indexed;
  }
  entries.forEach((entry, index) => {
    const location = `${kind} entry ${index + 1}`;
    if (!isMapping(entry) || !isText(entry.id)) {
      catalogProblem(`${location} requires a non-empty ID`);
      return;
    }
    const name = `${kind} "${entry.id}"`;
    checkFields(entry, fields, name);
    for (const field of textFields) {
      if (!isText(entry[field])) {
        catalogProblem(`${name} requires non-empty ${field} text`);
      }
    }
    if (indexed.has(entry.id)) {
      catalogProblem(`duplicate ID "${entry.id}" in ${kind}`);
    } else {
      indexed.set(entry.id, entry);
    }
  });
  return indexed;
}

function checkCatalogPaths(id, field, paths) {
  if (!Array.isArray(paths)) {
    catalogProblem(`primitive "${id}" must list its ${field} paths`);
    return;
  }
  for (const value of paths) {
    if (
      !isText(value) ||
      path.isAbsolute(value) ||
      path.win32.isAbsolute(value) ||
      value.includes('\\') ||
      !existsInRepo(path.resolve(root, value))
    ) {
      catalogProblem(`primitive "${id}" has a missing or invalid ${field} path "${value}"`);
    }
  }
}

function checkCatalog() {
  const file = path.resolve(root, catalogFile);
  if (!existsInRepo(file) || !statSync(file).isFile()) {
    catalogProblem('missing catalog');
    return;
  }
  let catalog;
  try {
    const parsed = parseDocument(readFileSync(file, 'utf8'), { schema: 'core', strict: true, uniqueKeys: true });
    const issues = [...parsed.errors, ...parsed.warnings];
    if (issues.length) {
      for (const issue of issues) {
        catalogProblem(issue.message);
      }
      return;
    }
    catalog = parsed.toJS();
  } catch (error) {
    catalogProblem(error.message);
    return;
  }

  if (!isMapping(catalog)) {
    catalogProblem('expected a mapping');
    return;
  }
  checkFields(catalog, ['version', 'groups', 'primitives'], 'catalog');
  if (catalog.version !== 1) {
    catalogProblem('expected schema version 1');
  }
  const paths = ['code', 'tests', 'docs'];
  const groups = indexEntries(catalog.groups, 'groups', ['id', 'name'], ['name']);
  const primitives = indexEntries(
    catalog.primitives,
    'primitives',
    ['id', 'group', 'name', 'summary', ...paths],
    ['group', 'name', 'summary']
  );
  for (const [id, primitive] of primitives) {
    if (!groups.has(primitive.group)) {
      catalogProblem(`primitive "${id}" refers to unknown group "${primitive.group}"`);
    }
    for (const field of paths) {
      checkCatalogPaths(id, field, primitive[field]);
    }
  }
}

const pages = [
  ...markdownFiles(root, false),
  ...markdownFiles(path.join(root, 'docs'), true),
  ...markdownFiles(path.join(root, '.github'), true),
].sort();
for (const page of pages) {
  checkLinks(page);
}
const decisions = checkDecisions(pages);
checkCatalog();
if (problems.length) {
  console.error(`Documentation checks failed:\n${problems.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`Checked ${pages.length} Markdown files, ${decisions} ADR statuses and ${catalogFile}.`);
}
