import fs from 'node:fs';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import type { BmadConfig } from '../bmad/config.js';
import { FrontmatterError, readFrontmatter } from '../bmad/frontmatter.js';
import type { Board, Epic, Notice, Story } from '../model.js';
import { mapStatus } from '../status.js';

/** `broken`: an initiative or program folder with a `tickets/` folder but no `<name>.md` of its own. */
export type V7FolderKind = 'initiative' | 'parent' | 'backlog' | 'pre-release' | 'broken';
export interface V7Folder {
  path: string;
  name: string;
  kind: V7FolderKind;
}
export interface V7Child {
  slug: string;
  path: string;
  kind: V7FolderKind;
}

type Obj = Record<string, unknown>;
type LeafType = 'story' | 'spike' | 'bug';

const BREAKDOWN = 'tickets.toml';
const TICKETS = 'tickets';
const LEAF_TYPES: readonly string[] = ['story', 'spike', 'bug'];
export const REDUCED =
  'Read directly from the ticket files (reduced fidelity): prerequisites, "next" ordering and tracker status are not applied. Install uv and the BMad method scripts for the full view.';

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDir(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function listDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function firstLine(err: unknown): string {
  return err instanceof Error ? err.message.split('\n')[0] : String(err);
}

/** Parse a tickets.toml; `null` doc when the file is absent, `error` when it is malformed. */
function readBreakdown(dir: string): { doc: Obj | null; error?: string } {
  const text = readText(path.join(dir, BREAKDOWN));
  if (text === null) return { doc: null };
  try {
    const doc = parseToml(text);
    return { doc: isObj(doc) ? doc : {} };
  } catch (err) {
    return { doc: null, error: firstLine(err) };
  }
}

function tables(doc: Obj | null, kind: string): Obj[] {
  const rows = doc !== null && Object.hasOwn(doc, kind) ? doc[kind] : undefined;
  return Array.isArray(rows) ? rows.filter(isObj) : [];
}

const present = (v: unknown): boolean => v !== null && v !== undefined && String(v) !== '';

/** A container's own file, `<folder>/<name>.md`. */
function ownFile(folder: string): string {
  return path.join(folder, `${path.basename(folder)}.md`);
}

const hasOwnFile = (folder: string): boolean => isFile(ownFile(folder));

/** The `type` in a container's own file, or null when there is none or it can't be read. */
function ownType(folder: string): string | null {
  const text = readText(ownFile(folder));
  if (text === null) return null;
  try {
    const t = readFrontmatter(text).data.type;
    return typeof t === 'string' ? t : null;
  } catch {
    return null;
  }
}

/** A container's breakdown folder, as tickets.py's `tickets_dir`: `<folder>/tickets` for a folder with its own
 * file or a `tickets/` folder, else the folder itself (backlog). */
function ticketsDirOf(folder: string): string {
  const t = path.join(folder, TICKETS);
  return isDir(t) || hasOwnFile(folder) ? t : folder;
}

function safeSegment(s: string): boolean {
  return s !== '' && !s.startsWith('.') && !s.includes('/') && !s.includes('\\') && !s.includes('\0');
}

interface Leaf {
  file: string;
  stem: string;
  fm: Obj;
}
interface Plan {
  file: string;
  ticket: string;
  status: unknown;
}

function scanDir(dir: string, notices?: Notice[]): { leaves: Leaf[]; plans: Plan[] } {
  const leaves: Leaf[] = [];
  const plans: Plan[] = [];
  const names = listDir(dir)
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name)
    .sort();
  for (const name of names) {
    const file = path.join(dir, name);
    let fm: Obj;
    try {
      fm = readFrontmatter(readText(file) ?? '').data;
    } catch (err) {
      if (!(err instanceof FrontmatterError)) throw err;
      notices?.push({ level: 'warn', text: `${name}: ${err.message}` });
      continue;
    }
    if (typeof fm.type === 'string' && LEAF_TYPES.includes(fm.type)) {
      leaves.push({ file, stem: name.slice(0, -3), fm });
    } else if (name.endsWith('-plan.md') && present(fm.ticket)) {
      plans.push({ file, ticket: String(fm.ticket), status: fm.status });
    }
  }
  return { leaves, plans };
}

export function findV7Plan(ticketsDir: string, id: string): string | null {
  return scanDir(ticketsDir).plans.find((p) => p.ticket === id)?.file ?? null;
}

interface Row {
  id: string;
  entry: Obj | null;
  leaf: Leaf | null;
  plan: Plan | null;
}

/** Entries in order, joined to leaf files by `id`, then unlisted leaves; plans join by `ticket`. */
function buildRows(dir: string, entries: Obj[], notices: Notice[], backlog: boolean): Row[] {
  const { leaves, plans } = scanDir(dir, notices);
  const rows: Row[] = [];
  const byId = new Map<string, Row>();
  for (const e of entries) {
    if (!present(e.id)) {
      notices.push({ level: 'warn', text: `Skipped an entry without an id in ${path.basename(path.dirname(dir))}/${BREAKDOWN}` });
      continue;
    }
    const id = String(e.id);
    if (byId.has(id)) {
      notices.push({ level: 'warn', text: `Duplicate entry id ${id} in ${path.basename(path.dirname(dir))}/${BREAKDOWN}` });
      continue;
    }
    const row: Row = { id, entry: e, leaf: null, plan: null };
    byId.set(id, row);
    rows.push(row);
  }
  const unlisted: { row: Row; lid: string | null }[] = [];
  for (const leaf of leaves) {
    const lid = present(leaf.fm.id) ? String(leaf.fm.id) : null;
    const hit = !backlog && lid !== null ? byId.get(lid) : undefined;
    if (hit) {
      hit.leaf ??= leaf;
    } else {
      unlisted.push({ row: { id: backlog || lid === null ? leaf.stem : lid, entry: null, leaf, plan: null }, lid });
    }
  }
  // tickets.py's order: leaves with a numeric id, then a lettered id, then those without an id in file order
  const rank = (lid: string | null): number => (lid === null ? 2 : /^\d+$/.test(lid) ? 0 : 1);
  unlisted.sort((a, b) => {
    const ra = rank(a.lid);
    const rb = rank(b.lid);
    if (ra !== rb || ra === 2) return ra - rb;
    if (ra === 0) return Number(a.lid) - Number(b.lid);
    return a.lid! < b.lid! ? -1 : a.lid! > b.lid! ? 1 : 0;
  });
  rows.push(...unlisted.map((u) => u.row));
  for (const plan of plans) {
    const row = rows.find((r) => r.id === plan.ticket) ?? rows.find((r) => r.leaf?.stem === plan.ticket);
    if (row && row.plan === null) row.plan = plan;
  }
  return rows;
}

function toStory(row: Row, slug: string, epicId: string | null, backlog: boolean): Story {
  const raw = row.plan !== null ? row.plan.status : row.leaf?.fm.status;
  const rawStatus = raw === null || raw === undefined ? null : String(raw);
  const m = mapStatus('v7', rawStatus);
  const typeRaw = row.entry?.type ?? row.leaf?.fm.type;
  const type: LeafType = typeof typeRaw === 'string' && LEAF_TYPES.includes(typeRaw) ? (typeRaw as LeafType) : 'story';
  const leafTitle = row.leaf !== null && present(row.leaf.fm.title) ? String(row.leaf.fm.title) : null;
  const entryTitle = row.entry !== null && present(row.entry.title) ? String(row.entry.title) : null;
  const story: Story = {
    key: `${slug}/${row.id}`,
    id: epicId !== null && !backlog ? `${epicId}.${row.id}` : row.id,
    title: leafTitle ?? entryTitle ?? row.id,
    epicId,
    column: m.column,
    rawStatus,
    type,
  };
  if (m.blocked) story.blocked = true;
  if (m.unknownStatus !== undefined) story.unknownStatus = m.unknownStatus;
  return story;
}

const CONTAINER_RE = /^(?:program|initiative|epic)-./;
const TOP_RE = /^(?:program|initiative)-./;

/** A program or parent initiative: a `program-*` folder, an own file of `type: program`, or `[[initiative]]` tables. */
function isParentFolder(dir: string): boolean {
  if (path.basename(dir).startsWith('program-') || ownType(dir) === 'program') return true;
  return tables(readBreakdown(path.join(dir, TICKETS)).doc, 'initiative').length > 0;
}

function folderKind(dir: string): V7FolderKind | null {
  const name = path.basename(dir);
  const own = hasOwnFile(dir);
  if (TOP_RE.test(name) && !own && isDir(path.join(dir, TICKETS))) return 'broken';
  if (isFile(path.join(dir, TICKETS, BREAKDOWN))) return isParentFolder(dir) ? 'parent' : 'initiative';
  if (isFile(path.join(dir, BREAKDOWN))) return 'pre-release';
  if (CONTAINER_RE.test(name) && own) return isParentFolder(dir) ? 'parent' : 'initiative';
  if (name === 'backlog' && listDir(dir).some((e) => e.isFile() && e.name.endsWith('.md'))) return 'backlog';
  return null;
}

export function listV7Folders(cfg: BmadConfig): V7Folder[] {
  const out: V7Folder[] = [];
  for (const e of listDir(cfg.outputFolder)) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const p = path.join(cfg.outputFolder, e.name);
    const kind = folderKind(p);
    if (kind !== null) out.push({ path: p, name: e.name, kind });
  }
  return out.sort((a, b) => {
    if ((a.kind === 'backlog') !== (b.kind === 'backlog')) return a.kind === 'backlog' ? 1 : -1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

export function epicTitleFromFile(epicFolder: string, slug: string): string {
  const text = readText(path.join(epicFolder, `${slug}.md`));
  if (text !== null) {
    try {
      const t = readFrontmatter(text).data.title;
      if (present(t)) return String(t);
    } catch {
      // fall back to the slug
    }
  }
  return slug;
}

/** An epic folder counts when it holds its own file or a `tickets/tickets.toml` (tickets.py's `epic_folders`). */
function isEpicFolder(dir: string): boolean {
  return isDir(dir) && (hasOwnFile(dir) || isFile(path.join(dir, TICKETS, BREAKDOWN)));
}

function readInitiative(folder: string, sourceId: string): Board {
  const name = path.basename(folder);
  const notices: Notice[] = [{ level: 'info', text: REDUCED }];
  const epics: Epic[] = [];
  const stories: Story[] = [];
  const board: Board = { sourceId, kind: 'v7-initiative', label: name, epics, stories, notices };

  const tdir = ticketsDirOf(folder);
  const { doc, error } = readBreakdown(tdir);
  if (error !== undefined) {
    notices.push({ level: 'error', text: `Could not parse ${BREAKDOWN} in ${name}: ${error}` });
    return board;
  }

  const listed: { id: string; slug: string; title: string }[] = [];
  for (const t of tables(doc, 'epic')) {
    if (typeof t.slug !== 'string' || !safeSegment(t.slug) || !present(t.id)) {
      notices.push({ level: 'warn', text: `Skipped an epic without a usable id or slug in ${name}/${BREAKDOWN}` });
      continue;
    }
    if (listed.some((l) => l.slug === t.slug || l.id === String(t.id))) {
      notices.push({ level: 'warn', text: `Duplicate epic ${String(t.id)} (${t.slug}) in ${name}/${BREAKDOWN}` });
      continue;
    }
    listed.push({
      id: String(t.id),
      slug: t.slug,
      title: present(t.title) ? String(t.title) : epicTitleFromFile(path.join(tdir, t.slug), t.slug),
    });
  }
  const unlistedSlugs = listDir(tdir)
    .filter((e) => e.isDirectory() && e.name.startsWith('epic-') && !listed.some((l) => l.slug === e.name))
    .map((e) => e.name)
    .filter((slug) => isEpicFolder(path.join(tdir, slug)))
    .sort();
  const all = [
    ...listed,
    ...unlistedSlugs.map((slug) => ({ id: slug, slug, title: epicTitleFromFile(path.join(tdir, slug), slug) })),
  ];

  if (all.length === 0) {
    for (const row of buildRows(tdir, tables(doc, 'entry'), notices, false)) stories.push(toStory(row, name, null, false));
    return board;
  }
  for (const ep of all) {
    epics.push({ id: ep.id, title: ep.title });
    const epicFolder = path.join(tdir, ep.slug);
    if (!isEpicFolder(epicFolder) || !inside(folder, epicFolder)) continue;
    const edir = ticketsDirOf(epicFolder);
    const eb = readBreakdown(edir);
    if (eb.error !== undefined) {
      notices.push({ level: 'error', text: `Could not parse ${BREAKDOWN} in ${ep.slug}: ${eb.error}` });
    }
    for (const row of buildRows(edir, tables(eb.doc, 'entry'), notices, false)) {
      stories.push(toStory(row, ep.slug, ep.id, false));
    }
  }
  return board;
}

function readBacklog(folder: string, sourceId: string): Board {
  const notices: Notice[] = [];
  const stories = buildRows(folder, [], notices, true).map((r) => toStory(r, path.basename(folder), null, true));
  return { sourceId, kind: 'v7-backlog', label: 'Backlog', epics: [], stories, notices };
}

export interface ChildRow {
  slug: string;
  path: string | null;
  kind: V7FolderKind | null;
}

/** A program's or parent initiative's children, as tickets.py's `_parent_data`: the `[[initiative]]` slugs in
 * order (at `<parent>/tickets/<slug>`, or for a parent that is no program and not itself nested, the legacy sibling
 * `../<slug>`), then unlisted `tickets/initiative-*` folders holding their own file. A listed child without a
 * folder has `path` null. */
export function childRows(parent: string): { rows: ChildRow[]; notices: Notice[] } {
  const name = path.basename(parent);
  const notices: Notice[] = [];
  const rows: ChildRow[] = [];
  const { doc, error } = readBreakdown(path.join(parent, TICKETS));
  if (error !== undefined) {
    notices.push({ level: 'error', text: `Could not parse ${BREAKDOWN} in ${name}: ${error}` });
    return { rows, notices };
  }
  const td = path.join(parent, TICKETS);
  const program = path.basename(parent).startsWith('program-') || ownType(parent) === 'program';
  const allowSibling = !program && path.basename(path.dirname(parent)) !== TICKETS;
  const kindOf = (dir: string, base: string): V7FolderKind | null => {
    if (!isDir(dir) || !inside(base, dir)) return null;
    if (path.resolve(dir) === path.resolve(parent)) return 'parent'; // names itself: never recurse
    if (!hasOwnFile(dir) && !isFile(path.join(dir, TICKETS, BREAKDOWN))) return null;
    const kind = folderKind(dir);
    // as tickets.py's `_child_container_target`, any child holding its own file counts, whatever its name
    if (kind === null || kind === 'backlog') return hasOwnFile(dir) ? (isParentFolder(dir) ? 'parent' : 'initiative') : null;
    return kind;
  };
  const seen = new Set<string>();
  for (const t of tables(doc, 'initiative')) {
    if (typeof t.slug !== 'string' || !safeSegment(t.slug)) {
      notices.push({ level: 'warn', text: `Skipped a child initiative without a usable slug in ${name}/${BREAKDOWN}` });
      continue;
    }
    if (seen.has(t.slug)) continue;
    seen.add(t.slug);
    const nested = path.join(td, t.slug);
    const nestedHere = isDir(nested) || !allowSibling;
    const dir = nestedHere ? nested : path.join(path.dirname(parent), t.slug);
    const kind = kindOf(dir, nestedHere ? parent : path.dirname(parent));
    rows.push({ slug: t.slug, path: kind === null ? null : dir, kind });
  }
  const unlisted = listDir(td)
    .filter((e) => e.isDirectory() && e.name.startsWith('initiative-') && !seen.has(e.name))
    .map((e) => e.name)
    .sort();
  for (const slug of unlisted) {
    const dir = path.join(td, slug);
    if (!hasOwnFile(dir)) continue; // as tickets.py, a child without its own file is skipped
    const kind = kindOf(dir, parent);
    if (kind !== null) rows.push({ slug, path: dir, kind });
  }
  return { rows, notices };
}

/** The child folders of a program or parent initiative that exist, with their kind (a child may itself be a parent). */
export function childFolders(parent: string): V7Child[] {
  return childRows(parent).rows.flatMap((r) => (r.path !== null && r.kind !== null ? [{ slug: r.slug, path: r.path, kind: r.kind }] : []));
}

/** Warnings for children a parent board leaves out: missing folders and nested parents. */
export function childNotice(row: { slug: string; kind: V7FolderKind | null }): Notice | null {
  if (row.kind === null) return { level: 'warn', text: `Child initiative ${row.slug} has no folder yet` };
  if (row.kind === 'parent') {
    return { level: 'warn', text: `Child ${row.slug} is itself a parent initiative; a parent holds initiatives, not other parents` };
  }
  return null;
}

function readParent(folder: string, sourceId: string): Board {
  const name = path.basename(folder);
  const notices: Notice[] = [{ level: 'info', text: REDUCED }];
  const children: Board[] = [];
  const board: Board = { sourceId, kind: 'v7-parent', label: name, epics: [], stories: [], notices, children };
  const { rows, notices: found } = childRows(folder);
  notices.push(...found);
  for (const row of rows) {
    const n = childNotice(row);
    if (n !== null) notices.push(n);
    else if (row.path !== null && row.kind !== null) children.push(readV7Tree(row.path, row.kind, `v7:${row.slug}`));
  }
  return board;
}

/** The board of an initiative or program folder that has a `tickets/` folder but no `<name>.md`. */
export function brokenBoard(folder: string, sourceId: string): Board {
  const name = path.basename(folder);
  return {
    sourceId,
    kind: 'v7-initiative',
    label: name,
    epics: [],
    stories: [],
    notices: [
      {
        level: 'error',
        text: `${name}: no ${name}.md. BMAD's tickets.py reads no tickets in ${name}/${TICKETS}/ until the folder has its own file.`,
      },
    ],
  };
}

const MIGRATION = path.join('migration-v6-v7', 'migration-v6-v7.md');

/** The warning every board gets while a v6→v7 migration is recorded but not done. */
export function migrationNotice(cfg: BmadConfig): Notice | null {
  const text = readText(path.join(cfg.outputFolder, MIGRATION));
  if (text === null) return null;
  let fm: Obj;
  try {
    fm = readFrontmatter(text).data;
  } catch {
    return null;
  }
  if (fm.type !== 'migration') return null;
  const status = present(fm.status) ? String(fm.status) : 'not set';
  if (status === 'done') return null;
  return {
    level: 'warn',
    text: `A BMAD v6→v7 migration is in progress (status: ${status}); this board may be incomplete until it finishes.`,
  };
}

export function readV7Tree(folder: string, kind: V7FolderKind, sourceId: string): Board {
  const name = path.basename(folder);
  switch (kind) {
    case 'backlog':
      return readBacklog(folder, sourceId);
    case 'parent':
      return readParent(folder, sourceId);
    case 'broken':
      return brokenBoard(folder, sourceId);
    case 'pre-release':
      return {
        sourceId,
        kind: 'v7-initiative',
        label: name,
        epics: [],
        stories: [],
        notices: [
          {
            level: 'warn',
            text: `${name} uses the pre-release ticket layout; run "bmad migrate method" to move it into tickets/ folders.`,
          },
        ],
      };
    default:
      return readInitiative(folder, sourceId);
  }
}

/** Resolve a story key to its breakdown folder and the row id/stem inside it. */
function locate(folder: string, storyKey: string): { dir: string; rest: string; entries: Obj[] } | null {
  if (!storyKey.includes('/')) return null;
  const idx = storyKey.indexOf('/');
  const slug = storyKey.slice(0, idx);
  const rest = storyKey.slice(idx + 1);
  if (!safeSegment(slug) || !safeSegment(rest)) return null;
  const base = path.resolve(folder);
  const dir = slug === path.basename(base) ? ticketsDirOf(base) : ticketsDirOf(path.join(ticketsDirOf(base), slug));
  if (slug !== path.basename(base) && !isDir(path.join(ticketsDirOf(base), slug))) return null;
  if (!inside(base, dir)) return null;
  return { dir, rest, entries: tables(readBreakdown(dir).doc, 'entry') };
}

function inside(base: string, target: string): boolean {
  try {
    const b = fs.realpathSync(base);
    const t = fs.realpathSync(target);
    return t === b || t.startsWith(b + path.sep);
  } catch {
    return false;
  }
}

export function v7DetailPath(folder: string, storyKey: string): string | null {
  const loc = locate(folder, storyKey);
  if (loc === null) return null;
  const { leaves, plans } = scanDir(loc.dir);
  const leaf = leaves.find((l) => present(l.fm.id) && String(l.fm.id) === loc.rest) ?? leaves.find((l) => l.stem === loc.rest);
  const plan = plans.find((p) => p.ticket === loc.rest) ?? (leaf ? plans.find((p) => p.ticket === leaf.stem) : undefined);
  const found = plan?.file ?? leaf?.file ?? null;
  return found !== null && inside(path.resolve(folder), found) ? found : null;
}

export function v7EntryText(folder: string, storyKey: string): string | null {
  const loc = locate(folder, storyKey);
  if (loc === null) return null;
  const entry = loc.entries.find((e) => present(e.id) && String(e.id) === loc.rest);
  if (!entry) return null;
  const parts: string[] = [];
  if (present(entry.description)) parts.push(String(entry.description));
  if (present(entry.verify)) parts.push(`Verify: ${String(entry.verify)}`);
  return parts.length > 0 ? parts.join('\n\n') : null;
}
