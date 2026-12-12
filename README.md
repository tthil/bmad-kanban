# bmad-kanban

A read-only Kanban board for [BMAD Method](https://github.com/bmad-code-org/BMAD-METHOD) projects, both BMAD v6 and BMAD v7 (see [BMAD versions](#bmad-versions)). It runs locally, reads your project's BMAD files, and shows stories as cards in Backlog, Ready, In progress, Review and Done columns, with optional epic swimlanes. It updates live when files change. Cards with a file icon have a story file: click one to read it; hover a card and click **Copy** to put its id and title (e.g. `1.2 Tax rules`) on the clipboard, ready to paste into your BMAD agent.

![The board in columns view, with cards in Backlog, Ready, In progress, Review and Done](https://raw.githubusercontent.com/tthil/bmad-kanban/main/docs/screenshots/board-columns.png)

It never writes to your project. Remove a project from the sidebar and only the board's own list changes; your folder is not touched.

> **Note:** for BMAD v7 projects the board runs the project's own `_bmad/method/scripts/tickets.py` (through `uv`) to read ticket state. That script comes from the project, so opening a project you don't trust runs its code. Use `--no-scripts` for those projects.

## Usage

Run it inside a BMAD project:

```sh
npx bmad-kanban
```

Or point it at a folder:

```sh
npx bmad-kanban ~/code/my-project
```

Options (`bmad-kanban --help`):

- `--port N`: port to listen on (default 4310)
- `--browser NAME`: open the board in this browser: `chrome`, `brave`, `firefox`, `edge`, `safari`, `orca` (a tab in Orca's built-in browser, in the workspace Orca is showing), or any installed app name (e.g. `Arc`). Set `BMAD_KANBAN_BROWSER` to make it your default; the flag wins over the variable.
- `--no-open`: do not open a browser; the address to open is printed instead
- `--no-scripts`: never run the project's own BMAD scripts; v7 boards are read from the files directly
- `[path]`: project folder (default: current directory)

If a board is already running, the new project is added to it instead of starting a second server. `--no-scripts` refuses to use a running board that runs scripts; stop that one first.

Once the board is running, open http://localhost:4310 in any browser. It only listens on your own machine, and websites you visit cannot use it.

Projects you add with the `bmad-kanban` command are *trusted*: for v7 they run the project's own script. Projects added from the board's sidebar in a browser are read from their files only and never run a script, so nothing on your machine can make the board run code from a folder you didn't choose. Run `bmad-kanban <path>` once to trust such a project. (The command proves itself to the board with a token kept in the config directory, readable only by you.)

Requirements: Node 22 or newer. `uv` is needed for full BMAD v7 fidelity (the board calls v7's own scripts through it). Without `uv` the board falls back to reading the files directly and shows a "reduced fidelity" notice.

The project list is stored in a per-user config directory. Set `BMAD_KANBAN_CONFIG_DIR` to use a different one. Use the × next to a project in the sidebar to remove it from the list.

## Views

Group cards by epic with the swimlanes view, which shows each epic's progress. The board follows your system's light or dark setting. The sidebar header shows the bmad-kanban version you're running.

![The swimlanes view, with one row per epic and a progress bar for each](https://raw.githubusercontent.com/tthil/bmad-kanban/main/docs/screenshots/board-swimlanes.png)

![The columns view in dark mode](https://raw.githubusercontent.com/tthil/bmad-kanban/main/docs/screenshots/board-dark.png)

## BMAD versions

The board reads both BMAD v6 and BMAD v7 projects, and projects that hold both (typically halfway through a migration). It works out which layouts a project has and gives each one its own entry in the sidebar.

| | BMAD v6 | BMAD v7 |
|---|---|---|
| Tested with | 6.x, up to 6.12.4 | 7.2.1 |
| Where cards come from | `sprint-status.yaml`, story files, spec files | `tickets.toml`, ticket files and plan files in initiative, epic and backlog folders |
| How it's read | from the files | through the project's own `tickets.py` (needs `uv`), or from the files with `--no-scripts` |
| Version shown next to the project in the sidebar | `_bmad/_config/manifest.yaml` | `bmod-method/bmod.toml` in the project's skill folder |

### BMAD v6

- **Sprint**: `sprint-status.yaml` plus story files in the implementation artifacts folder.
  - A story's own spec file (`spec-2-1-*.md`, as BMAD 6.12 writes them) opens as that story.
  - Other `spec-*.md` files in that folder are quick-flow changes outside the sprint. They show on the same board in a "Quick specs" lane, as tinted cards, and their frontmatter `status` sets the column.
- **Spec**: a spec folder with story files that have a `status` in their frontmatter.

### BMAD v7

The board reads a v7 project the same way BMAD 7.2's own `tickets.py` does.

![A BMAD v7 initiative in the swimlanes view: one lane per epic, with a blocked ticket in progress, a spike in Ready and finish times on the Done cards](https://raw.githubusercontent.com/tthil/bmad-kanban/main/docs/screenshots/board-v7.png)

- **Initiatives and epics**: an `initiative-*` folder shows as one board, with one swimlane per epic.
  - A folder counts when it holds its own `<name>.md`, with or without a `tickets.toml`.
  - Inside an initiative, an `epic-*` folder counts when it holds `<name>.md` or `tickets/tickets.toml`.
  - Each card is a ticket, and its plan file (`*-plan.md`) sets its status.
- **Programs**: a `program-*` folder (or a folder whose own file says `type: program`) shows its child initiatives nested under it in the sidebar.
  - Children are looked up in `<program>/tickets/` first.
  - A parent initiative (one with `[[initiative]]` tables) does the same, and also finds older sibling folders.
- **Backlog**: the `backlog` folder shows as its own board.
- **Full or reduced view**: with `uv` installed, the board runs the project's `tickets.py`, which also applies tracker status. Without `uv`, or with `--no-scripts`, it reads the files directly and says so on the board.

A top-level `epic-*` folder that holds its own file also shows as a board of its own.

### Migrating from v6 to v7

During a migration a project can hold both layouts. Each source keeps its own sidebar entry, and nothing is merged across them.

- While `{output_folder}/migration-v6-v7/migration-v6-v7.md` (with `type: migration`) has a `status` other than `done`, every board shows a warning that the migration is in progress and the board may be incomplete.
- An `initiative-*` or `program-*` folder that has a `tickets/` folder but no `<name>.md` yet is listed with an empty board and an error naming the missing file. BMAD's `tickets.py` won't read it either until that file exists.
- Once the v7 skills are installed, the version shown is the v7 one, even while v6 boards are still in use.

## Columns

| Column | v6 sprint | v6 spec (frontmatter) | v7 `status` |
|---|---|---|---|
| Backlog | `backlog`, no status | none, `draft`, `backlog` | none, `draft` |
| Ready | `ready-for-dev` (+ legacy `drafted`) | `ready-for-dev` | `ready-for-dev` |
| In progress | `in-progress` (+ legacy `contexted`) | `in-progress` | `in-progress`, `blocked` (red marker) |
| Review | `review` | `review`, `in-review` | `in-review`, `built` |
| Done | `done` | `done` | `done` |
| (hidden) | none | none | `dropped`, behind a "show dropped" switch |

An unknown status goes to Backlog with an "unknown status: X" badge.

A Done card whose own status is `done` shows when it was finished. BMAD doesn't record that time, so the board reads it from git: the author date of the newest commit that set the card's status line to `done` (in `sprint-status.yaml`, or in the frontmatter of its spec, story or plan file). If that `done` isn't committed yet, the card shows a "not committed" hint instead. Outside a git repo, or for files git ignores, nothing is shown. Done times need `git` on your PATH and use the commit's author date (not the committer date, which a rebase rewrites). The board only reads git history and never changes the repo.

The Done column has a sort menu: **Newest first** (the default), **Oldest first** or **Build order**. Newest first puts "not committed" cards at the top; Oldest first puts them after the dated cards. Cards without a time always come last, in build order. The choice is saved per project and applies to both views.

<img src="https://raw.githubusercontent.com/tthil/bmad-kanban/main/docs/screenshots/done-column.png" alt="The Done column with its sort menu, finish times on the cards and a 'not committed' badge" width="191">

## Development

```sh
npm install
npm test          # unit tests (vitest)
npm run typecheck
npm run build     # dist/cli.js and dist/web
npx playwright install chromium  # once, for the two commands below
npm run test:e2e  # Playwright smoke test; run the build first
npm run screenshots  # after UI changes: rebuild and regenerate the images in docs/screenshots (needs uv)
```

### Releasing

1. `npm version <patch|minor|major>` and `git push --follow-tags`.
2. Create a GitHub release for the new tag (`gh release create vX.Y.Z`).

3. Approve the staged version on npmjs.com (or `npm stage list` then `npm stage approve <id>`); this asks for your 2FA.

Publishing the release runs `.github/workflows/release.yml`, which tests the package and *stages* it on npm through trusted publishing, so there is no npm token to manage. A staged version is not public until a maintainer approves it, so nothing reaches npm without the maintainer's 2FA. Don't run `npm publish` locally.

## Contributing

Contributions are welcome as pull requests. CI must pass, and the maintainer reviews and merges every change; releases to npm are made by the maintainer only.

## Acknowledgements

Inspired by [vscode-bmad-kanban](https://github.com/RianKhanafi/vscode-bmad-kanban) by RianKhanafi.

## License

MIT
