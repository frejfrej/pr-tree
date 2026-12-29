# CLAUDE.md - AI Assistant Guide

What the code cannot tell: where things are, how to work on them, the conventions, and the mistakes already made once. What each module does is in its header comment; read it before changing the module.

## Project

**Bitbucket Pull-Requests Tree** is a localhost dashboard of the open Bitbucket pull requests of the repositories selected, among those tracked, as a tree of stacked pull requests per repository, with their Jira issues, sprints, fix versions, epics and stories, reviewers, commit counts and conflicts (SYNC), the Jira issues in review without a pull request, and filters over all of it; an admin page chooses the tracked repositories and Jira projects, and keeps each person's setup (the Git tool). Single user, developer workstation, not meant for production.

- **Backend**: Node.js 20.11 or later (22.5 for `npm run test:coverage`), ES modules (`.mjs`), Express 5, node-cache, the built-in `fetch`; `config.js` is CommonJS
- **Frontend**: vanilla ES modules in `public/`, no framework, no build step; Font Awesome and Marked.js (the help modal renders README.md) vendored in `public/vendor/`, so the page loads nothing from another origin (server.test.mjs checks it)
- **Tests**: `node:test`, no test dependency, no DOM (fake elements where a DOM write is tested)
- **APIs**: Bitbucket 2.0, Jira REST 3 (`/search/jql`), Jira Agile 1.0 (boards, sprints)

## Where things are

```
index.mjs              Express server: routes, logs, wiring of the modules below, fixture-mode guard
request-guard.mjs      Which requests are answered: Host check (DNS rebinding), cross-site /api refused
security-headers.mjs   Content-Security-Policy, nosniff, no Referer, on every answer
log-file.mjs           A log file: each line appended at once, rotated at 10 MB, never crashing the server
page-build.mjs         Hash of the files of public/ at start-up, sent in the X-Page-Build header of every /api answer
atlassian-fetch.mjs    Wrapper of every Atlassian request: the origins allowed (Bitbucket's API, the Jira site), the 10-minute pause after a 429, failure messages
project-data.mjs       Bitbucket and Jira fetchers, the /api/pull-requests response of a selection
project-assembly.mjs   Pure post-processing of a selection's data, shared with the fixture generator
review-comments.mjs    The risk levels of a pull request's review comments (#168): the pure count, and the reader (again only when the listing moved or after an hour, reads in flight shared)
sync-statuses.mjs      SYNC computation of a selection (diffstats, patches, limiter, sync-cache.json)
conflicts.mjs          Pure conflict rule from the patches of both sides; conflictRuleVersion
sync-cache.mjs         Conflict results on disk (sync-cache.json), keyed by rule version; the fresh ones exported, an import's merged
cache.mjs              node-cache wrapper: TTLs, builds in flight shared per key, TTLs raised during a pause, the repository and boards entries a build reads, the selection entry capped by them, the catalogue (an hour)
limiter.mjs            Concurrency limit of the Bitbucket request bursts (SYNC computations, commit counts, review comments, the repository listings of a selection)
config.js.default      Template of config.js (git-ignored, credentials); its comments say which token goes where
tracked.mjs            tracked.json, or memory in fixture mode: the tracked sets (changed by the admin page's Save), the mappings grown by the builds, dated by the scans and merged by an import, the names a request may carry
catalogue.mjs          The workspace's repositories and the site's Jira projects for the admin page, joined with the tracked set
migration.mjs          The export document and the reading of an import against the catalogue (pure)
durable-file.mjs       A file replaced durably (fsync, rename) and the file and memory documents, shared by sync-cache.mjs, tracked.mjs and setup.mjs
setup.mjs              setup.json, or memory in fixture mode: the person's setup (a table of fields), its refusals
fixtures/generate.mjs  Deterministic data modelled on the real projects (volumes, the 24-deep SECOLLAB stack)
fixtures/index.mjs     Fixture-mode options, config replacement, data source
public/index.html      App shell: banner, filter sidebar, tree pane, help modal
public/theme-bootstrap.js      Theme and sidebar state before the first paint (a classic script, not a module)
public/styles.css      Styles and colour tokens, light and dark themes
public/app.js          State, data loading, URL and history, periodic refresh, wiring of the other modules
public/app-render.js   The tree and the orphaned issues as HTML strings (pure), popovers
public/app-filter.js   Filter index, pure evaluation, the single-pass filter walk and counters
public/app-sync.js     SYNC statuses: on-demand load, badges, SYNC controls
public/app-url.js      The filters and the selected row as URL parameters (pure); the selection's parameters are selection.js's
public/page-updated.js apiFetch, the one way to /api: a tab whose server serves another page reads no more answers; banner reload button
public/page-build-header.mjs   The X-Page-Build header name, shared with page-build.mjs
public/atlassian-pause.js      The Atlassian pause on the page: 503 of a selection load, pause end, banner indicator
public/admin.html      The admin page: two tabs, Tracked (the catalogue, the tick lists, scans, Save) and Your setup
public/admin.js        The tabs and the Tracked tab: state, drawing, scans, Save (back to the dashboard), Export and Import
public/admin-setup.js  The Your setup tab: the Git tool, Claude, the prompt and the clones, its own Save
public/admin-parts.js  What both tabs use: DOM helpers, the answer's JSON, the message region
public/setup-model.js  The setup's pure parts: the clone of a repository, the edits, the unsaved summary, the confirmation (shared with the dashboard)
public/setup-rules.mjs  The setup's defaults and the path rule of a clone (.mjs: the server imports it too)
public/admin-model.js  The admin page's pure parts (linked ticks, groups, scan candidates, unsaved summary)
public/app-shell.js    Banner, sidebar, theme, help, keyboard shortcuts, tab title
public/filter-registry.js      The five multi-select filters (key, element, URL parameter) and the single-value ones (Work, Hide drafts, SYNC: default, URL form, control property), defaultFilters()
public/issue-links.js        The Jira issue links shown under an issue: the rule (ticked phrases, done never), the options of the Links setting, its stored selection and default
public/pull-request-status.js  Status band, reviewers and SYNC key of a pull request, for render and index alike
public/pull-request-key.mjs    Keys naming the repository: pull request "repository/id", root branch "repository:branch" (.mjs: the server imports it)
public/copy-branch.js  The branch actions of a pull request: copy the branch name, copy `git fetch` + `git switch` + `git pull --ff-only --no-rebase`, quoted for POSIX shells and PowerShell alike (feedback, status region), the Sourcetree link; the row has one of the last two, as the setup's Git tool is
public/claude-link.js  The Claude links of a pull request: the plain branch name, the prompt filled in, the link; the sync of its stack, on the behind badge (pure)
public/tree-toggle.js  Collapse/expand, the tree pane's one click handler, toggle states across re-renders and, in one localStorage entry, across reloads
public/local-storage.js        localStorage read and written without throwing (theme, sidebar, collapse state) and, in the tab's sessionStorage, the dashboard view the admin page's ← Dashboard goes back to, and the confirmation a Save leaves for it
public/tree-keyboard.js        The tree keys (arrows, j, k, o, i, c, b, a, Enter, Space, x) over the rows of the last filter pass (branch headers included), the selected row, focus kept across re-renders
public/selection.js    The selection of the view: URL forms, linked ticks, names (pure)
public/selection-panel.js      The banner panel choosing the repositories and Jira projects (draft, Apply, Cancel)
public/multi-select.js Multi-select dropdown component (builds its own markup)
public/counter-utils.js        filtered/total counter display
public/escape-html.js  The one HTML escape of the page (tree, orphaned issues, filter options)
public/vendor/         Font Awesome (CSS, woff2 fonts) and Marked (ES module, imported when the help opens), as published on npm, with their licenses
test/                  One *.test.mjs per module; server.test.mjs runs the fixture server; fake-dom.mjs, a small element tree for the tests walking the rendered tree
docs/superpowers/      Design record: one spec (specs/) and one plan (plans/) per change, dated
README.md              User documentation and the changelog (served to the help modal)
PRD.md                 Product requirements (F1-F9 features, F4.x filters, NFRs); kept up to date
```

**docs/superpowers is the design record.** Each change is designed in a spec (`specs/YYYY-MM-DD-<topic>-design.md`) and implemented from a plan (`plans/YYYY-MM-DD-<topic>.md`); the decisions and the alternatives turned down are there, not in this file. Read the spec of an area before redesigning it; write one for a new change.

## Workflows

### Setup
`npm ci` (never `npm install`), copy `config.js.default` to `config.js` and fill it in (Bitbucket: the account e-mail and a scoped API token; Jira: the e-mail and an unscoped API token; app passwords are gone), `npm start` (`tracked.json` is written at the first start with nothing tracked: open the admin page, the gear icon, to choose the repositories and Jira projects), open http://localhost:3000.

### Without Atlassian access
`npm run start:fixtures` (or `node index.mjs --fixtures`) serves the six tracked repositories and three Jira projects from generated data, no config.js needed, and reads and writes no tracked.json (the admin page works on a fixture catalogue, a Save held in memory); `--fixture-scale=3` multiplies the volumes, `--fixture-chain-depth=8` shortens the deepest stack (default 24). The SECOLLAB selection (`?repository=products.secollab&repository=products.secollab.client&repository=products.secollab.packaging&repository=products.web.oslc&jira=PRDOSLC&jira=SECOLLAB&jira=WEBCMN`) has the volumes and tree shape of the real project: use it for UI work and performance checks.

### Tests
- `npm test`: every `test/*.test.mjs`. The server modules take `fetch`, the clock and the logs as parameters, so they are tested against fakes answering by URL (`project-data`, `sync-statuses`, `atlassian-fetch`); the frontend modules are pure or tested on fake elements; `server.test.mjs` starts the fixture server on `PORT=0` and checks what it serves; `copy-branch-shells.test.mjs` pastes the copied `git fetch`/`git switch` command in every shell installed (sh, bash, zsh, dash, fish, PowerShell; on Windows, Windows PowerShell 5.1 and Git Bash) against a temporary repository, and reports the missing shells as skipped: run it on Windows after changing `switchCommand`.
- `npm run test:coverage`: the same with coverage. The include patterns are listed in package.json (a `--require` preload in `NODE_OPTIONS` would show up otherwise), so a new source directory needs a pattern there. A file no test loads (`public/app.js`) is absent from the table, not at 0%. `index.mjs` is covered through the spawned fixture server, which exits normally on SIGTERM so V8 writes its coverage.
- Performance: fixture server, the SECOLLAB selection's URL (above), time a filter change in the browser console (`performance.now()` around a multi-select checkbox `.click()`); a pass stays around a millisecond.
- UI: manual, in the browser, in both themes; test every filter after a change to the filters.

### Release
Bump `version` and `releaseDate` in package.json (the UI shows them through `/api/version`) and add a changelog entry at the top of README.md's "Changelog" section. PRD.md gets a requirement line for a new feature.

## Common tasks

**Add a repository or a Jira project**: the admin page (the gear icon of the banner): tick it, scan it if its mapping is unknown, Save.

**Add a multi-select filter**:
1. The data in the `/api/pull-requests` response: project-data.mjs, project-assembly.mjs, and the fixture generator
2. One row `{ key, elementId, urlParam }` in `multiSelectFilters` (filter-registry.js): the state, the URL parameter, the control wiring, the restore from the URL and the active-filter count follow
3. An empty `<div class="multi-select" id="<elementId>">` in index.html with its visible label in an element with the id `<elementId>Label`
4. In `buildFilterIndex` (app-filter.js): the option list under `key` (`{ value, label }[]`, display order) and the set of values under `key` on each pull-request entry and each orphaned-issue entry; `matchesIssueFilters` does the rest
5. Tests in app-filter, app-url and filter-registry (which checks the element ids exist in index.html)

**Add a single-value filter** (a select or a checkbox): one row in `singleValueFilters` (filter-registry.js: `key`, `elementId`, `urlParam`, `defaultValue`, `property`, `fromUrl`, `toUrl`, `requires`), its element in index.html, its test in `evaluatePullRequest` (app-filter.js); the state, the URL, the listener, Clear filters, the restore, the count and the `requires` dependency (control disabled, value reset) follow. Tests: the key list and the URL round trip in filter-registry, the URL order in app-url, the count and the evaluation in app-filter. A rule over app state (SYNC only while its statuses are loaded) stays in app.js.

**Add a Jira field**: the `fields` of the request in `fetchJiraIssuesDetails` (project-data.mjs, and `fetchInReviewIssuesWithoutPR` if orphaned issues need it), the fixture generator, the rendering in app-render.js through `escapeHtml`; it reaches the hash through `calculateHash` (project-assembly.mjs) since the details are hashed whole. A custom field has a different id on every site: its id goes in config.js's `jira` block, passed to `createProjectData`, and the fetcher renames it so the page and the fixtures never see the id (the approvers of the orphaned issues, `approvalFields`, #146).

**Add a setup field**: a row in setup.mjs's `fields`, its default in setup-rules.mjs, its name in the unsaved summary in setup-model.js, its control in admin-setup.js and admin.html.

**Add or change an endpoint**: route in index.mjs, cache in cache.mjs if it calls Atlassian, `try`/`catch` with `log(message, errorLogStream)` and a 500, a `performanceLogStream` line for anything slow, every Atlassian request through `atlassianFetch`; a route that changes state takes `writeGuards` (index.mjs: JSON only, the page's build, 100 kB; `importGuards` the same with 2 MB) and matches every name of its body against the catalogue or the tracked set through a `Set` (`PUT /api/setup` has no name of the catalogue: setup.mjs validates each field and refuses any other, the names of `clonePaths` matched against the repository-name pattern); a test of each refusal; a test in server.test.mjs; PRD.md section 7.5.

**Update a vendored library**: `npm pack <package>@<version>` (npm checks the tarball against the registry's hash), copy the same files over the ones in `public/vendor/` (the version is in each file's header; Font Awesome: `css/all.min.css` and the three `webfonts/*.woff2`, the only format a current browser fetches), check the help modal and the icons in the browser, then a changelog entry.

**Debug performance**: performance.log (a line per repository listed, one per build for its commit counts, one for its review comments), `/api/cache/stats` (its entries: each key and its expiry), the Network tab for repeated calls, whether `dataHash` stays stable (the page re-renders only when it changes; a pull request's commit counts are fetched again only when one of its commits moves).

## Conventions

- `import`/`export` in `.mjs` and `public/`; `async`/`await`; `const` unless reassigned; arrow functions for callbacks; template literals
- camelCase for functions, variables and constants (no UPPER_CASE); kebab-case for CSS classes and API routes
- A module opens with a header comment saying what it is for and what it does not do (index.mjs, cache.mjs and app.js predate the habit and comment per function); few inline comments otherwise; JSDoc on exported functions where the signature is not obvious
- Server modules never read config.js or call `fetch` themselves: `create*({ fetch, ..., log })` factories, wired once in index.mjs, so they are testable against fakes
- Frontend modules touch no DOM at import time, so their pure parts are imported by node tests
- API errors: JSON for API answers, 500 with a log line on failure, 503 with `rateLimitedUntil` during a rate-limit pause; the client checks `response.ok`
- Commit messages `type: description` (`fix:`, `feat:`, `refactor:`, `docs:`, `test:`); branches `claude/<topic>`; stacked pull requests are common (see the user's global notes on retargeting before merging)

## Pitfalls (each one happened)

1. **Security**: only `public/` and `README.md` (its own route) are served; never mount a static middleware on the project directory, it served config.js, the logs and the sources before 2.5.2 (server.test.mjs checks it). `sync-cache.json`, `setup.json` and the logs are git-ignored; `setup.json` is written by `PUT /api/setup` only, never served. The server listens on 127.0.0.1 and ::1 (`PR_TREE_HOST` opens it) and `request-guard.mjs`, first in the chain, refuses unknown `Host` names and cross-site `/api` requests (3.1.0); a new route needs nothing, but never put a middleware before it. `tracked.json` is written at the first start, by `PUT /api/tracked` (a Save) and by the mapping writes (builds, scans, `POST /api/import`) only, never served; `sync-cache.json` by the SYNC loads and `POST /api/import`.
2. **Untrusted text**: anyone with Jira write access can put `<script>` in a summary. app-render.js and multi-select.js escape every Bitbucket and Jira text they interpolate with the one `escapeHtml` (`public/escape-html.js`), the issue popover uses `textContent`, the main-pane messages and the selection panel's options are DOM nodes, their names through `textContent` (selection-panel.js); keep it that way, never put such a text, nor a repository or Jira project name, through `innerHTML` (NFR-SEC7). A branch name also goes into a prompt Claude acts on (claude-link.js): `isPlainBranchName` before anything else, since a name may close a backtick or run a command. The only HTML shown as HTML is Bitbucket's rendered pull-request title and description in the popover, safe only as far as Bitbucket's renderer is, and README.md in the help.
3. **Rate limits**: every Atlassian request goes through `atlassianFetch` (index.mjs). After any 429 from Bitbucket or Jira nothing is sent for 10 minutes after the last 429, every cache TTL is raised to cover the pause, responses built meanwhile carry `rateLimited: true`, and an uncached endpoint answers 503. A fetcher that tolerates failures must still rethrow a `RateLimitError` (`rethrowRateLimit` in project-data.mjs), or a response missing its parents, sprints or counts is cached for the whole pause. A tolerated non-429 Jira failure records its part in the build's `gaps` (the response's `incomplete`): cache.mjs then keeps the response 30 seconds, and the page shows "Partial data" and keeps the URL values of the filters a gap feeds (`filtersKeptOverGaps`; 3.0.0, #91).
4. **Jira search paging**: `/rest/api/3/search/jql` has no `total` and ignores `startAt`; page with `nextPageToken` until `isLast` (`searchIssuePages`). Reading `total` truncated sprints to 100 issues and the orphaned issues to 50 before 2.7.2.
5. **Deep stacks**: SECOLLAB has a 24-deep stack of pull requests. Anything recursive over the tree visits each pull request once; never re-select descendants (`querySelectorAll('.pull-request')`) inside a recursion: a pull request at depth d was visited 2^d times, 16 million visits per filter change.
6. **The filter pass reads nothing from the DOM**: the status band, the reviewers and the SYNC key come from pull-request-status.js through the index; attention is `computeAttention` on the index entry, never a rendered style. The render and the index call the same functions so the band painted and the band filtered on cannot diverge.
7. **Conflicts**: never merge file contents on the event loop (a 30,000-line lock file blocked every request for five minutes, 2.7.0); conflicts come from the patches of both sides. Results live in `sync-cache.json` for good, so a change to `parseUnifiedDiff`, `conflictingFiles`, `decideFromDiffstat` (conflicts.mjs) or to `computeConflicts`, `checkPatch`, the diffstat mapping or `maxFilesToCheck` (sync-statuses.mjs) that can change a decision must bump `conflictRuleVersion`; the old entries are then never read and are dropped at the next write. Check a rule change against `git merge-file` or `git merge-tree` on generated cases. Known approximations are listed in the header of conflicts.mjs.
8. **SYNC is on demand only**: `/api/sync-statuses?repository=…` is called by the load button, never automatically; the response is not cached outside a rate-limit pause (#49); only complete and over-limit results are stored in sync-cache.json (a failure, or a result partial after a failure, is retried at the next load). On a page load the SYNC filter is not restored from the URL (no statuses yet); every other filter is.
9. **Late responses**: a load and a check compare `loadGeneration`, bumped by every selection change, and drop a late answer; `loadSyncStatuses` compares the generation `resetSyncStatuses` bumps. Any new fetch that paints something must do the same (Back/Forward make quick switches easy), and go through `apiFetch` (`public/page-updated.js`), never `fetch`: a tab left open across an upgrade must not render answers its code no longer reads (#125). `apiFetch` sends a write's `X-Page-Build`: a server serving another page answers 409.
10. **History**: the page follows the URL, never the other way round. A filter change pushes one entry, typing in the search box replaces it, a selection change (Apply) pushes once, keeping the filters and `selected=`; a name no longer tracked is dropped from the URL by a replace, the one write of the URL a check can make (#157), a load or Back/Forward replaces the URL after the render with the filters kept; nothing in the Back/Forward path pushes. `restoreFiltersFromUrl` is the only path from the URL to the filters and their controls. The selected row (`selected=`) is not a filter: `loadSelection` from the URL and `handlePopState` read it, a refresh never does; only a selection by the user writes it (replacing the entry, 250 ms after the keys rest).
11. **Grouping**: the tree groups pull requests per repository, then by destination branch (`pullRequestsByDestination` in app-render.js); the API sends each pull request once. Two repositories sharing a branch name (`master`) used to show each other's pull requests. Bitbucket numbers pull requests per repository: a pull request is known by `pullRequestKey`, "destination repository/id" (`public/pull-request-key.mjs`, imported by the server and the page), never by its id alone (`jiraIssuesMap`, the filter index, the `data-id` of a row); a root branch's collapse state is kept by `data-root-branch-key`, `rootBranchKey`, "repository:branch" (same module; git forbids `:` in a branch name) (#103); two fixture repositories of a selection share ids so fixture mode shows it (3.1.0, #99). A pull request from a deleted fork has a null `source.repository` (and `source.commit`): it goes under its destination repository, nothing stacks on its branch, and it has no commit counts, SYNC status nor command (#173); read a source repository with that in mind.
12. **Jira hierarchy**: only `issueLevel`, `epicOf` and `storyOf` (app-filter.js) read `issuetype` and `parent`; a sub-task reaches its epic through its parent story. Parent-only issues have no status; a parent that is itself an orphaned issue is looked up among the orphaned issues, not in `jiraIssuesDetails`.
13. **Orphaned issues section**: a `.repository.orphaned-issues` block so the toggles apply, skipped by the repository loop of the filter walk; its rows are `.orphaned-issue`, never `.pull-request`.
14. **Module boundaries**: app-render.js knows no filter state; setup-rules.mjs is shared with the server; app-sync.js never imports app.js (it gets accessors), so there is no circular import; nothing is put on `window`, the tree has no inline handler (one listener on the pane: `handleCopyClick`, then `handleTreeClick`). The Content-Security-Policy (security-headers.mjs, 3.1.0) blocks any inline script, `on…=` attribute, `<style>` element, `javascript:` URL, eval, and any script, stylesheet or font from another origin: put a script in a file, a style in styles.css (classes, or `element.style`; `style=` attributes are allowed only for Bitbucket's rendered HTML); server.test.mjs scans the page and the scripts for the common cases, not for every way to break it. The theme bootstrap (theme-bootstrap.js) copies app-shell.js's storage keys; app-shell.test.mjs checks them. `admin.js` imports the pure modules, app-shell.js's theme and help, admin-setup.js and admin-parts.js, never app.js; admin-setup.js and admin-parts.js import neither app.js nor admin.js.
15. **Colours**: never hard-code a colour in styles.css; add a token to both the `:root` and `:root[data-theme="dark"]` blocks. Text in `--on-accent-text` needs 4.5:1 with its fill in both themes, and status text or a status icon needs 4.5:1 with the surface: use the strong tokens (`--success-strong`, `--error-strong`, `--attention-strong`, `--warning-strong`, `--neutral-strong`) for both. A border needs 3:1 with the colours on both sides: the plain warning and success colours miss it in the light theme, so the status bands use `--warning-border` and `--success-border` and the warnings box `--error-strong`; two bands should differ in lightness, not only in hue. test/styles.test.mjs checks the token ratios against the white surface, the `background-color` of the rules whose `color` is `--on-accent-text`, the `color` declarations, the `.status-*` borders and the warnings box; a strong token on another background, a `background` shorthand or an inherited text colour is for the review to check. The focus ring is the primary colour: a surface painted in it overrides `outline-color`.
16. **Accessibility**: every filter control is named by its visible label (`<label for>`, or `aria-labelledby` the `<id>Label` element for a multi-select), every icon-only button or link by an `aria-label`; an icon is `aria-hidden`, or `role="img"` with an `aria-label` when it alone says something (a review status); server.test.mjs checks the page, app-render.test.mjs the tree. Never `outline: none` on a control: the 2px `:focus-visible` outline is the only focus indicator (styles.test.mjs checks it); the help is a `<dialog>` opened with `showModal()` (#109).
17. **Line endings**: `.gitignore`, `cache.mjs`, `index.mjs`, `package-lock.json` and `public/multi-select.js` are CRLF; edit them with tools that keep the line endings, and restore CRLF after npm rewrites the lock file.
