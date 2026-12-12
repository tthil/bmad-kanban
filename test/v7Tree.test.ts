import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadBmadConfig } from '../src/bmad/config.js';
import { childFolders, findV7Plan, listV7Folders, migrationNotice, readV7Tree, v7DetailPath, v7EntryText } from '../src/readers/v7Tree.js';

const root = path.join(import.meta.dirname, 'fixtures', 'v7');
const cfg = loadBmadConfig(root);
const store = path.join(root, 'store');
const checkout = path.join(store, 'initiative-checkout');
const story = (b: ReturnType<typeof readV7Tree>, id: string) => b.stories.find((s) => s.id === id);
const hasReduced = (b: ReturnType<typeof readV7Tree>) =>
  b.notices.some((n) => n.level === 'info' && n.text.includes('reduced fidelity'));

describe('listV7Folders', () => {
  it('lists initiatives, parent, pre-release and backlog, backlog last', () => {
    expect(listV7Folders(cfg).map((f) => [f.name, f.kind])).toEqual([
      ['initiative-checkout', 'initiative'],
      ['initiative-flat', 'initiative'],
      ['initiative-old', 'pre-release'],
      ['initiative-parent', 'parent'],
      ['backlog', 'backlog'],
    ]);
    expect(listV7Folders(cfg)[0].path).toBe(checkout);
  });

  it('skips backlog without .md files and returns [] for a missing output folder', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    fs.mkdirSync(path.join(tmp, 'backlog'));
    expect(listV7Folders({ ...cfg, outputFolder: tmp })).toEqual([]);
    expect(listV7Folders({ ...cfg, outputFolder: path.join(tmp, 'nope') })).toEqual([]);
    fs.rmSync(tmp, { recursive: true });
  });
});

describe('readV7Tree initiative with epics', () => {
  const board = readV7Tree(checkout, 'initiative', 'src1');

  it('has epics in tickets.toml order, including one without a folder', () => {
    expect(board.kind).toBe('v7-initiative');
    expect(board.label).toBe('initiative-checkout');
    expect(board.epics).toEqual([
      { id: '1', title: 'Pricing rules' },
      { id: '2', title: 'Cart rules' },
    ]);
  });

  it('maps plan statuses to columns', () => {
    expect(story(board, '1.1')).toMatchObject({ key: 'epic-pricing-rules/1', epicId: '1', column: 'review', rawStatus: 'built', type: 'story' });
    expect(story(board, '1.2')).toMatchObject({ column: 'in-progress', blocked: true });
    expect(story(board, '1.3')).toMatchObject({ type: 'spike', column: 'backlog', rawStatus: null });
    expect(story(board, '1.4')).toMatchObject({ column: 'dropped' });
  });

  it('uses leaf status only when no plan exists', () => {
    expect(story(board, '1.5')).toMatchObject({ column: 'done', rawStatus: 'done' });
    expect(story(board, '1.2')?.rawStatus).toBe('blocked');
  });

  it('keeps build order and notes reduced fidelity', () => {
    expect(board.stories.map((s) => s.id)).toEqual(['1.1', '1.2', '1.3', '1.4', '1.5']);
    expect(hasReduced(board)).toBe(true);
  });
});

describe('readV7Tree other kinds', () => {
  it('reads a flat initiative without epics', () => {
    const b = readV7Tree(path.join(store, 'initiative-flat'), 'initiative', 's');
    expect(b.epics).toEqual([]);
    expect(b.stories).toHaveLength(1);
    expect(b.stories[0]).toMatchObject({ key: 'initiative-flat/1', id: '1', epicId: null, column: 'in-progress' });
    expect(hasReduced(b)).toBe(true);
  });

  it('reads the backlog', () => {
    const b = readV7Tree(path.join(store, 'backlog'), 'backlog', 's');
    expect(b.kind).toBe('v7-backlog');
    expect(b.label).toBe('Backlog');
    expect(b.stories).toHaveLength(1);
    expect(b.stories[0]).toMatchObject({
      key: 'backlog/bug-checkout-total',
      type: 'bug',
      title: 'Checkout total ignores codes',
      column: 'ready',
      epicId: null,
    });
    expect(hasReduced(b)).toBe(false);
  });

  it('reports the pre-release layout', () => {
    const b = readV7Tree(path.join(store, 'initiative-old'), 'pre-release', 's');
    expect(b.stories).toEqual([]);
    expect(b.notices).toContainEqual({ level: 'warn', text: expect.stringContaining('bmad migrate method') });
    expect(hasReduced(b)).toBe(false);
  });

  it('reads a parent with its children', () => {
    const b = readV7Tree(path.join(store, 'initiative-parent'), 'parent', 's');
    expect(b.kind).toBe('v7-parent');
    expect(b.children?.map((c) => c.label)).toEqual(['initiative-checkout', 'initiative-flat']);
    expect(b.children?.map((c) => c.sourceId)).toEqual(['v7:initiative-checkout', 'v7:initiative-flat']);
    expect(b.children?.[0].stories).toHaveLength(5);
    expect(hasReduced(b)).toBe(true);
  });

  it('does not recurse into a self-referencing or nested parent', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    const dir = path.join(tmp, 'initiative-loop');
    fs.mkdirSync(path.join(dir, 'tickets'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'tickets', 'tickets.toml'),
      '[[initiative]]\nid = 1\nslug = "initiative-loop"\ntitle = "Loop"\n',
    );
    const b = readV7Tree(dir, 'parent', 's');
    expect(b.children).toEqual([]);
    expect(b.notices.some((n) => n.level === 'warn' && n.text.includes('parent'))).toBe(true);
    fs.rmSync(tmp, { recursive: true });
  });

  it('turns a malformed tickets.toml into an error notice', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    const dir = path.join(tmp, 'initiative-bad');
    fs.mkdirSync(path.join(dir, 'tickets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tickets', 'tickets.toml'), '[[entry\nid = ');
    const b = readV7Tree(dir, 'initiative', 's');
    expect(b.stories).toEqual([]);
    expect(b.notices.some((n) => n.level === 'error')).toBe(true);
    fs.rmSync(tmp, { recursive: true });
  });
});

describe('plan and detail lookups', () => {
  const epicTickets = path.join(checkout, 'tickets', 'epic-pricing-rules', 'tickets');

  it('finds a plan by ticket id', () => {
    expect(findV7Plan(epicTickets, '2')).toBe(path.join(epicTickets, 'story-tax-rules-plan.md'));
    expect(findV7Plan(epicTickets, '3')).toBeNull();
    expect(findV7Plan(path.join(store, 'nope'), '1')).toBeNull();
  });

  it('resolves detail paths plan first, then leaf file, else null', () => {
    expect(v7DetailPath(checkout, 'epic-pricing-rules/2')).toBe(path.join(epicTickets, 'story-tax-rules-plan.md'));
    expect(v7DetailPath(checkout, 'epic-pricing-rules/5')).toBe(path.join(epicTickets, 'story-legacy.md'));
    expect(v7DetailPath(checkout, 'epic-pricing-rules/3')).toBeNull();
    expect(v7DetailPath(path.join(store, 'initiative-flat'), 'initiative-flat/1')).toMatch(/story-only-story-plan\.md$/);
    expect(v7DetailPath(path.join(store, 'backlog'), 'backlog/bug-checkout-total')).toBe(
      path.join(store, 'backlog', 'bug-checkout-total.md'),
    );
  });

  it('rejects unsafe keys', () => {
    for (const k of ['../x/1', 'epic-pricing-rules/../../x', 'epic-pricing-rules\\2', '.hidden/1', 'epic-pricing-rules/.x', '', 'epic-pricing-rules', '/etc/passwd']) {
      expect(v7DetailPath(checkout, k)).toBeNull();
      expect(v7EntryText(checkout, k)).toBeNull();
    }
  });

  it('returns entry text when no file exists', () => {
    const t = v7EntryText(checkout, 'epic-pricing-rules/3');
    expect(t).toContain('Finds out whether rounding');
    expect(t).toContain('Verify: A short note states');
    expect(v7EntryText(checkout, 'epic-pricing-rules/99')).toBeNull();
  });
});

describe('v7.2 trees', () => {
  const root2 = path.join(import.meta.dirname, 'fixtures', 'v7-2');
  const cfg2 = loadBmadConfig(root2);
  const out = cfg2.outputFolder;

  it('lists containers by their own file, programs as parents', () => {
    expect(listV7Folders(cfg2).map((f) => [f.name, f.kind])).toEqual([
      ['initiative-plain', 'initiative'],
      ['initiative-shop', 'initiative'],
      ['program-org', 'parent'],
      ['backlog', 'backlog'],
    ]);
  });

  it('reads an initiative without tickets.toml: epics keyed by slug, only folders that count', () => {
    const b = readV7Tree(path.join(out, 'initiative-plain'), 'initiative', 's');
    expect(b.epics).toEqual([
      { id: 'epic-alpha', title: 'Alpha' },
      { id: 'epic-beta', title: 'Beta' },
    ]);
    expect(b.stories.map((s) => [s.key, s.id, s.column])).toEqual([
      ['epic-alpha/1', 'epic-alpha.1', 'done'],
      ['epic-alpha/2', 'epic-alpha.2', 'backlog'],
      ['epic-beta/1', 'epic-beta.1', 'ready'],
      ['epic-beta/2', 'epic-beta.2', 'backlog'],
      ['epic-beta/10', 'epic-beta.10', 'in-progress'],
      ['epic-beta/A', 'epic-beta.A', 'backlog'],
      ['epic-beta/b', 'epic-beta.b', 'done'],
      ['epic-beta/story-no-id', 'epic-beta.story-no-id', 'ready'],
    ]);
  });

  it('keeps a listed epic with only its own file, and sets columns from plans', () => {
    const b = readV7Tree(path.join(out, 'initiative-shop'), 'initiative', 's');
    // epic-later's [[epic]] has no title: it comes from epic-later.md
    expect(b.epics).toEqual([
      { id: '1', title: 'Cart' },
      { id: '2', title: 'Work for later' },
    ]);
    expect(b.stories.map((s) => [s.key, s.id, s.column, s.rawStatus])).toEqual([
      ['epic-cart/1', '1.1', 'done', 'done'],
      ['epic-cart/2', '1.2', 'in-progress', 'in-progress'],
      ['epic-cart/3', '1.3', 'backlog', null],
    ]);
  });

  it('finds a program\'s nested children, listed and unlisted, and skips one without its own file', () => {
    const prog = path.join(out, 'program-org');
    expect(childFolders(prog)).toEqual([
      { slug: 'initiative-ops', path: path.join(prog, 'tickets', 'initiative-ops'), kind: 'initiative' },
      { slug: 'initiative-infra', path: path.join(prog, 'tickets', 'initiative-infra'), kind: 'initiative' },
    ]);
    const b = readV7Tree(prog, 'parent', 's');
    expect(b.kind).toBe('v7-parent');
    expect(b.children?.map((c) => [c.sourceId, c.stories.length])).toEqual([
      ['v7:initiative-ops', 2],
      ['v7:initiative-infra', 1],
    ]);
    expect(b.notices.filter((n) => n.level !== 'info')).toEqual([]);
  });

  it('opens a nested child\'s plan', () => {
    const ops = path.join(out, 'program-org', 'tickets', 'initiative-ops');
    expect(v7DetailPath(ops, 'initiative-ops/1')).toBe(path.join(ops, 'tickets', 'story-nightly-backup-plan.md'));
  });

  it('a non-program parent still falls back to legacy sibling children', () => {
    expect(childFolders(path.join(store, 'initiative-parent')).map((c) => c.path)).toEqual([
      checkout,
      path.join(store, 'initiative-flat'),
    ]);
  });

  it('a program never falls back to a sibling folder', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    const prog = path.join(tmp, 'program-p');
    fs.mkdirSync(path.join(prog, 'tickets'), { recursive: true });
    fs.writeFileSync(path.join(prog, 'program-p.md'), '---\ntype: program\n---\n');
    fs.writeFileSync(path.join(prog, 'tickets', 'tickets.toml'), '[[initiative]]\nid = 1\nslug = "initiative-c"\n');
    fs.mkdirSync(path.join(tmp, 'initiative-c', 'tickets'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'initiative-c', 'initiative-c.md'), '---\ntype: initiative\n---\n');
    expect(childFolders(prog)).toEqual([]);
    const b = readV7Tree(prog, 'parent', 's');
    expect(b.notices).toContainEqual({ level: 'warn', text: 'Child initiative initiative-c has no folder yet' });
    fs.rmSync(tmp, { recursive: true });
  });

  it('counts a listed child that holds its own file, whatever its name', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    const prog = path.join(tmp, 'program-p');
    fs.mkdirSync(path.join(prog, 'tickets', 'ops-team'), { recursive: true });
    fs.writeFileSync(path.join(prog, 'program-p.md'), '---\ntype: program\n---\n');
    fs.writeFileSync(path.join(prog, 'tickets', 'tickets.toml'), '[[initiative]]\nid = 1\nslug = "ops-team"\n');
    fs.writeFileSync(path.join(prog, 'tickets', 'ops-team', 'ops-team.md'), '---\ntype: initiative\n---\n');
    expect(childFolders(prog)).toEqual([{ slug: 'ops-team', path: path.join(prog, 'tickets', 'ops-team'), kind: 'initiative' }]);
    const b = readV7Tree(prog, 'parent', 's');
    expect(b.children?.map((c) => c.sourceId)).toEqual(['v7:ops-team']);
    expect(b.notices.filter((n) => n.level === 'warn')).toEqual([]);
    fs.rmSync(tmp, { recursive: true });
  });

  it('treats an own file of type program as a parent', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    const dir = path.join(tmp, 'initiative-group');
    fs.mkdirSync(path.join(dir, 'tickets', 'initiative-c', 'tickets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'initiative-group.md'), '---\ntype: program\n---\n');
    fs.writeFileSync(path.join(dir, 'tickets', 'initiative-c', 'initiative-c.md'), '---\ntype: initiative\n---\n');
    expect(listV7Folders({ ...cfg2, outputFolder: tmp }).map((f) => [f.name, f.kind])).toEqual([['initiative-group', 'parent']]);
    expect(readV7Tree(dir, 'parent', 's').children?.map((c) => c.sourceId)).toEqual(['v7:initiative-c']);
    fs.rmSync(tmp, { recursive: true });
  });
});

describe('a half-done migration', () => {
  const rootM = path.join(import.meta.dirname, 'fixtures', 'v7-midmigration');
  const cfgM = loadBmadConfig(rootM);

  it('lists an initiative without its own file as broken, with an error naming the file', () => {
    const folders = listV7Folders(cfgM);
    expect(folders.map((f) => [f.name, f.kind])).toEqual([['initiative-x', 'broken']]);
    const b = readV7Tree(folders[0].path, 'broken', 'v7:initiative-x');
    expect(b).toMatchObject({ kind: 'v7-initiative', label: 'initiative-x', stories: [], epics: [] });
    expect(b.notices).toEqual([{ level: 'error', text: expect.stringContaining('no initiative-x.md') }]);
  });

  it('warns while the migration is not done', () => {
    expect(migrationNotice(cfgM)).toEqual({
      level: 'warn',
      text: 'A BMAD v6→v7 migration is in progress (status: approved); this board may be incomplete until it finishes.',
    });
    expect(migrationNotice(loadBmadConfig(path.join(import.meta.dirname, 'fixtures', 'v7-2')))).toBeNull();
    expect(migrationNotice(cfg)).toBeNull();
  });

  it('ignores a migration file whose type is not migration', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v7-'));
    fs.mkdirSync(path.join(tmp, 'migration-v6-v7'));
    fs.writeFileSync(path.join(tmp, 'migration-v6-v7', 'migration-v6-v7.md'), '---\ntype: notes\nstatus: approved\n---\n');
    expect(migrationNotice({ ...cfgM, outputFolder: tmp })).toBeNull();
    fs.rmSync(tmp, { recursive: true });
  });
});
