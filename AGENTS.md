# AGENTS.md

This file is the working agreement for everyone (human or agent) changing this repository.

## Product

`mdexplorer` ("Repo Viewer") is a read-only VS Code extension for browsing a repository as
rendered documentation. Opening the viewer must not require switching a Markdown file into
preview mode: one tab contains the document tree, the rendered page, and an outline of the
current page.

Success means:

- internal links, anchors, images and cross-document navigation work predictably;
- back/forward restore both the page and the reading position;
- Mermaid and PlantUML diagrams render next to their source, with a per-diagram
  "Code / Diagram" switch;
- errors are actionable and never leave the user with a blank panel.

### Non-goals for 1.x

- Editing Markdown in the viewer, full-text search, graph view, git integration.
- Local PlantUML rendering through Java. PlantUML is rendered by an HTTP server.
- Arbitrary raw HTML, Mermaid click handlers, or PlantUML `!include` expansion.

## Architecture

- TypeScript, bundled with esbuild. Extension host code runs in Node; webview code runs in
  the browser sandbox and must not import Node modules.
- `src/extension.ts` — activation, commands, panel serializer.
- `src/viewer/` — panel lifecycle, message protocol handling, navigation history, PlantUML
  orchestration and privacy notice.
- `src/repo/` — workspace index and Markdown file tree.
- `src/markdown/` — rendering, heading anchors, link/asset resolution, outline extraction.
- `src/diagrams/` — PlantUML HTTP client and source guard.
- `src/shared/` — types shared by extension and webview (types only, no runtime imports).
- `src/webview/` — UI, diagram cards, Mermaid rendering, zoom overlay, styles.
- `test/unit/` — Vitest tests for pure logic and the PlantUML client.

Dependencies are bundled into `dist/`. The packaged extension has no runtime `node_modules`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm ci` | Install locked dependencies |
| `npm run check` | TypeScript typecheck + ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run build` | Production bundles into `dist/` |
| `npm run package` | Build and create `artifacts/mdexplorer.vsix` |

`npm ci` requires network access once. CI runs `check`, `test`, `build` and `package`; none of
the CI steps may depend on a real PlantUML server.

## GitHub workflow

- `main` is protected: no direct pushes. Every change goes through an issue and a pull request.
- Use short-lived branches: `feat/<issue>-<slug>`, `fix/<issue>-<slug>`, `docs/<issue>-<slug>`,
  `chore/<issue>-<slug>`.
- Commits follow Conventional Commits (`feat(viewer): ...`, `fix(links): ...`). Keep commits
  focused; do not mix refactoring with behaviour changes.
- Open PRs with `gh pr create`, link the issue (`Closes #N`), and include: what changed, why,
  how it was verified, UI screenshots for visible changes, risks/rollout notes.
- Required checks are `check`, `test`, `build` and `package`. A PR is merged only when CI is
  green. Unless the user explicitly asks to ship, leave the PR open for review; do not merge it
  on your own.
- Merge with squash merge. Delete the branch after merge.
- Releases use SemVer tags `vX.Y.Z` and GitHub Releases with the built `.vsix` attached.
  Marketplace publishing is not configured; do not add publisher tokens to the repository.
- Work under the authenticated user's GitHub account (`gh auth login` or configured git
  credentials). Never print, commit or pass tokens into webview code. Do not add agent
  `Co-authored-by` trailers.

## Engineering rules

- Keep the viewer read-only. Files are read in the extension host; paths must stay inside the
  workspace root after percent-decoding and normalization.
- Resolve links before opening: relative Markdown links stay in the viewer, non-Markdown files
  open in VS Code (with `#L10` / `#L10-L20` line selection), external URLs open in the browser,
  missing targets produce a visible error. Never navigate the webview away from the extension.
- Heading ids use `github-slugger` (GitHub-compatible). Anchors are matched after safe
  percent-decoding and with a case-insensitive fallback.
- Navigation history is owned by the extension host and persisted through the webview panel
  serializer. The webview reports its scroll position before navigating.
- Diagram source is never interpolated into HTML. It travels as data, is rendered to SVG, and
  is displayed as an image (`blob:` URL). Diagram cards are hydrated by the webview.
- PlantUML requests go only to the configured `mdexplorer.plantuml.serverUrl`. An empty value
  disables rendering. HTTPS is required except for loopback hosts. Custom servers receive the
  raw document as POST `<serverUrl>/svg`. Public `plantuml.com` uses its working GET endpoint
  `/plantuml/svg/<deflate+PlantUML-encoded document>` because its POST endpoint is broken
  behind the CDN. Cross-origin redirects and 307/308 redirects are rejected; same-origin
  301/302/303 redirects are followed with GET only (rewriting `/uml/<encoded>` to `/svg/...`).
- `!include*`, `!import*` and `%getenv*` are rejected before any PlantUML request is sent.
- Add tests for resolver, anchor, history and PlantUML client changes. Mock HTTP servers are
  allowed in tests; real `plantuml.com` calls are not part of CI.
- Preserve existing behaviour unless the issue explicitly changes it. Update `README.md` and
  `CHANGELOG.md` when user-visible behaviour changes.

## Security and privacy

PlantUML source leaves the machine to the configured server. The first PlantUML render against
the default public `plantuml.com` server shows a one-time notice in each workspace with a link
to settings. The UI shows which server rendered a diagram. The webview runs under a strict CSP:
scripts only from the extension bundle with a nonce, images from the webview origin plus
`https:`, `data:` and `blob:`, no network connections from the webview itself. Raw Markdown HTML
is disabled. Mermaid runs locally with `securityLevel: 'strict'` and without HTML labels or
click handlers.

Never weaken these controls without documenting the reason in the PR.

## UX rules

- UI copy is Russian; code, comments, commits and docs are English (README may be Russian).
- Use VS Code theme variables and the user's font settings; support light, dark and high
  contrast themes. Mermaid follows the theme, PlantUML is shown on a light canvas.
- Controls are keyboard accessible and have visible focus. Diagram switches are per diagram and
  use labelled buttons with `aria-pressed`.
- Prefer actionable errors: show source, error text and a retry action. No blank states.
- Manual smoke scenario for UI changes: open viewer, follow three Markdown links including an
  anchor, go back twice, verify reading position, toggle two diagrams to code and back, resize
  the panel, reload the window.

## Definition of Done

- Acceptance criteria of the issue are met; no out-of-scope changes.
- `npm run check`, `npm test` and `npm run build` pass locally; PR CI is green.
- Tests cover new pure logic; UI changes have a manual smoke note with screenshots.
- Docs/changelog updated; no secrets, tokens, generated artifacts or `node_modules` committed.
