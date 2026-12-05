# Repositories instead of projects

**Date:** 2026-12-05
**Issue:** #157 (topic), one sub-issue per pull request (§9)
**Target version:** the owner's call at release (relay.md). PR 2 changes the routes and the URL, so 4.0.0 is my proposal.

Shaped with the owner on 2026-12-05 (§7 lists their rulings). They chose
the direction (no projects: tracked repositories and Jira projects, an
admin page, per-repository caches, grouped requests), answered three
questions (unticking stops fetching, the URL carries the selection, the
tracked set in a server file, no named views), picked two linked lists
for the Jira projects of the view (A), and approach 1 (§5). They then
asked to proceed unattended. What follows from §6 on and is not one of
their rulings was **decided in an autonomous session, without a review
round**, and is marked *My call* where it was a real choice. A builder
check ran on this document before it was committed (§8 lists what it
settled).

## 1. Intent

`projects.js` is a hand-written list: a project names its repositories,
its Jira projects and a regex of its issue keys. It drifts. SECOLLAB's
regex extracts `WEBOSLC-` keys that its `jiraProjects` then drops. It also
hides everything else the tokens can see: 267 repositories and 279 Jira
projects. The owner wants no projects at all:
- choose, in an admin page, the repositories and Jira projects to follow;
- let the mapping between them come from the data;
- show any subset of them, with unticked ones costing no request;
- spend fewer Atlassian requests. Bitbucket's 1,000 requests per hour per
  user is the limit that bites. A repository is fetched once, whatever
  views show it, and Jira queries cover a whole selection at once.

## 2. What Atlassian gives (checked 2026-12-05)

- The Bitbucket token (`read:repository`, `read:pullrequest`) lists the
  workspace's 267 repositories in 26 Bitbucket projects
  (`/2.0/repositories/{workspace}`, `project` and `updated_on` included);
  `/2.0/workspaces/{workspace}/projects` answers too. The Jira token
  lists 279 projects (`/rest/api/3/project/search`).
- Bitbucket projects do not match the dashboard's: SECOLLAB is 3 of
  SEC_CORE's 9 repositories plus `products.web.oslc` from SEC_EILD_OSLC.
- **No mapping is readable.** Bitbucket Cloud's "Linked Jira projects"
  is UI-only, with no public API on either side. The usable mapping is
  the issue keys in pull-request titles and source branches, the rule
  `createJiraIssuesMap` already applies.
- **No grouped Bitbucket listing.** No endpoint returns the open pull
  requests of several repositories (the workspace one lists one author's).
  One request per repository per 50 pull requests is the floor.
- A user API token gets no `X-RateLimit-*` headers and the base limit of
  1,000 requests per hour. Scaled limits are for access tokens and Forge
  apps.
- Jira queries group across projects (`project in (…)`, `issueKey in
  (…)`, `sprint in (…)`).

## 3. Goals, non-goals, anti-goals

Goals:
1. Each repository's open pull requests are fetched and cached once, for
   every view and tab that shows it; the commit counts are kept per
   repository (PR 1).
2. Jira requests are grouped per selection, and the slow-changing ones
   (a Jira project's boards) are kept longer (PR 1).
3. The view shows a selection of tracked repositories and tracked Jira
   projects, carried by the URL; a repository not selected is not
   fetched (PR 2).
4. The tracked set and the mapping live in `tracked.json`, git-ignored,
   built from `projects.js` at the first start (PR 2). They are edited
   in an admin page listing everything the tokens see (PR 3).
5. `projects.js` is gone (PR 3).

Non-goals:
- Anything cheaper than one Bitbucket request per repository per 50
  pull requests, webhooks, or polling `updated_on` to skip unchanged
  repositories. A repository's `updated_on` does not follow approvals
  and comments.
- Named views or presets: a bookmarked URL replaces `?project=` (the
  owner's ruling 3). #117 (saved filter presets) stays open as it is.
- Defining "in review without a pull request" through Jira's
  development panel (`development[pullrequests]` in JQL). It would make
  the orphaned issues independent of the selection, but whether the
  site has the Bitbucket integration connected is unknown. That's a
  possible follow-up, not filed.
- Forks (#127), other workspaces, other Jira sites.
- Any change to the SYNC rule or to `sync-cache.json`, which is already
  keyed by repository and commits.

Anti-goals (any of these makes it a failure, even if it works):
- More Bitbucket requests per hour than today for the same repositories
  shown.
- A repository fetched although no open view selects it. The admin's
  scan is the one exception: it runs on demand and says how many requests
  it will send.
- Folds lost by unticking a repository and ticking it again.
- A filter pass slower than about a millisecond on the fixture data, or
  one that reads the DOM (pitfall 6).
- A repository or Jira project name, from the URL or a request body,
  reaching an Atlassian URL without being matched against the tracked
  set or the catalogue.
- A Bitbucket or Jira name put through `innerHTML` unescaped (NFR-SEC7):
  the admin lists 546 names from Atlassian.
- `tracked.json` written by a cross-site request.

## 4. Constraints

- CLAUDE.md pitfalls 1 (only `public/` and README served: `tracked.json`
  never), 2 (one `escapeHtml`), 3 (every request through
  `atlassianFetch`, `RateLimitError` rethrown by every tolerant fetcher,
  nothing partial cached for a pause), 9 (late responses dropped,
  `apiFetch` only), 10 (the page follows the URL), 11 (keys name the
  repository), 14 (CSP: the admin page has no inline script, style or
  handler), 15 (colour tokens), 16 (labels), 17 (`cache.mjs`,
  `index.mjs`, `public/multi-select.js` and `.gitignore` are CRLF).
- Server modules take `fetch`, the clock and the logs as parameters
  (`create*({ … })`); frontend modules touch no DOM at import.
- Fixture mode sends nothing to Atlassian and needs no `config.js`.

## 5. Approaches

1. **Bitbucket per repository, Jira per selection: picked by the owner.**
   Each repository's open pull requests are a cache entry of their own.
   A selection's response joins those entries with one grouped set of
   Jira queries, and is cached per selection with its hash. Two
   selections or tabs sharing a repository share its Bitbucket requests.
   `cache.mjs` works as is, with new keys.
2. **Everything in the smallest pieces:** Jira per issue and per Jira
   project as well. Jira requests would be shared between selections
   too, but each build needs more of them (one orphaned-issues query per
   Jira project). One response would also mix pieces of different ages,
   which makes the hash and "Partial data" harder. It saves on the limit
   that does not bite.
3. **One build of everything tracked**, each view a slice. It has the
   fewest Jira queries, but it fetches repositories nobody looks at,
   against ruling 1, and costs the most as the tracked set grows.

## 6. Design

### 6.1 The repository entry and the commit counts (PR 1)

- `cache.mjs` gains a `repository_<name>` entry: the open pull requests
  of one repository, every page, as `fetchPullRequests` reads them today.
  It has the default TTL (120 s), raised during a pause like every
  entry, and concurrent builds share it through `getOrBuild`.
- The commit counts stay out of the entry. *My call*: the counts of a
  build are fetched alongside its Jira requests, as today, instead of
  delaying them. What changes is the memory of known counts:
  `commitCountsByProject` becomes per repository (repository →
  `destHash..sourceHash` → counts). It is replaced, per repository, by
  the counts of that repository's pull requests in the build, so a
  merged pull request's counts go. Two selections showing a repository
  share its counts.
- A failed page of a repository fails the build that asked for it, as
  today; a `RateLimitError` is rethrown.
- The project build of PR 1 (`buildProjectData`) takes each of its
  repositories from these entries, then runs the commit counts and the
  Jira part together, as today. The `project_<name>` entry, the routes
  and the response are unchanged. **Nothing visible changes in PR 1.**

### 6.2 Jira grouping (PR 1, used by PR 2's selections)

- **Boards:** the scrum boards of a Jira project
  (`/rest/agile/1.0/board?projectKeyOrId=…&type=scrum`) get a cache entry
  per Jira project, kept one hour (*My call*: boards rarely change, and a
  new one shows within the hour). A failed request records the `sprints`
  gap and is not cached. Active sprints per board are still fetched at
  each build.
- **Sprint issues:** one search `sprint in (<active sprint ids>) AND
  project in (<Jira projects>)`, every page, instead of one search per
  sprint. Each issue goes to the active sprints its sprint field lists.
  The sprint field's id differs per site: it is the field of
  `/rest/api/3/field` whose `schema.custom` is
  `com.pyxis.greenhopper.jira:gh-sprint`, looked up once per server life.
  When it is not found, or the lookup fails (logged, not a gap), the
  build falls back to one search per sprint, as today. A failed page
  records the `sprints` gap, as today.
- Issue details (`issueKey in` batches of 50), orphaned issues and
  parents are already grouped and stay as they are.

### 6.3 The tracked set: `tracked.json` (PR 2)

- A git-ignored file in the project directory, read at start, written
  atomically (fsync, then rename, as `sync-cache.mjs` does). A write
  failure is logged and never crashes the server. Its shape:
  ```json
  {
    "version": 1,
    "repositories": ["products.oslc", "products.secollab"],
    "jiraProjects": ["PRDOSLC", "SECOLLAB", "WEBCMN"],
    "mappings": { "products.secollab": { "jiraProjects": ["SECOLLAB", "WEBCMN"], "updatedAt": "2026-12-05T10:00:00Z" } }
  }
  ```
  `repositories` and `jiraProjects` are the tracked sets. `mappings`
  gives, per repository (tracked or only scanned, PR 3), the Jira
  projects its open pull requests mention.
- **First start without the file:** the tracked sets are the union of
  `projects.js`'s repositories and `jiraProjects`. The mappings start
  empty and fill at the first build of each repository (*My call*:
  `projects.js` maps projects, not repositories; it would map
  `products.web.oslc` to SECOLLAB).
- **The issue-key rule** replaces the per-project regexes: the keys of
  the tracked Jira projects, matched as today (case-insensitive, no word
  boundary, upper-cased). Keys are escaped when the regex is built.
- **The mapping grows from the builds:** each build of a repository adds
  the Jira projects of the keys its pull requests mention, and the file
  is written only when something was added. Only a scan (PR 3) replaces
  a repository's mapping. *My call*: a repository with no open pull
  request keeps its mapping, so ticking it still ticks its Jira projects.
- **Between PR 2 and PR 3** (no admin yet; *My call*, settled after the
  builder check): the tracked sets are read at start only. To add or
  remove a repository or a Jira project, edit `tracked.json` and
  restart; README and CLAUDE.md say so in PR 2. A mapping write reads
  the file again and adds its mappings to what is there, so a hand edit
  made while the server runs is not overwritten; it takes effect at the
  next start. `projects.js` is read only when `tracked.json` is missing.
- Fixture mode never reads nor writes `tracked.json`. Its tracked set
  and mappings come from the generator: its six repositories, its Jira
  projects and `repositoryJiraProjects`.
- In PR 3, a start with neither `tracked.json` nor `projects.js` tracks
  nothing, and the page points to the admin.

### 6.4 Routes (PR 2)

- `GET /api/tracked` → `{ repositories: [{ name, jiraProjects }],
  jiraProjects: [key] }`, sorted. It replaces `/api/projects`.
- `GET /api/pull-requests?repository=a&repository=b&jira=X`: repeated
  parameters, the page's convention. *My call*: the owner was told
  `repositories=`, and the house convention is singular and repeated.
  - Every name must be in the tracked set, matched exactly through a
    null-prototype lookup (#105). An unknown name gets a 404
    `{ error: 'Not tracked', name }`. No name at all gets a 400.
  - The response has today's shape and hash. It is cached per selection
    under the sorted names (`selection_<repositories>|<jira>`), for
    120 s, or 30 s when partial.
- **What a selection's response holds:**
  - `pullRequests`: the selected repositories' entries.
  - `jiraIssuesDetails`: every key those pull requests mention that
    belongs to a tracked Jira project, **whether or not its Jira project
    is selected** (*My call*: an issue of a pull request shown always
    shows; the Jira-project selection decides the sprints and the
    orphaned issues only).
  - `orphanedIssues`: "In Review" issues of the selected Jira projects,
    minus the keys the selected repositories' pull requests mention.
    This is today's rule; unticking a repository can make its issues
    look orphaned when their Jira project stays selected. The README
    says so.
  - `sprints`, `sprintIssues`: those of the selected Jira projects.
  - A selection with Jira projects and no repository is valid: its
    sprints and orphaned issues.
- `GET /api/sync-statuses?repository=…`: the SYNC of the selected
  repositories' pull requests, taken from their entries (no Jira). It is
  kept only during a pause, as today (#49).
- `/api/pull-requests/:project`, `/api/sync-statuses/:project` and
  `/api/projects` are removed. A tab left open across the upgrade gets
  the reload banner (#125).

### 6.5 The page (PR 2)

- **Controls:** the project `<select>` gives way to two multi-selects,
  "Repositories" and "Jira projects", built with `multi-select.js`. They
  select data, they are not filters: "Clear filters" leaves them alone
  and the filter badge does not count them. Where they go (banner or
  sidebar) and how they look is decided on **mockups at PR 2's plan
  stage, the owner's stop**. My default is the banner, where the project
  was.
- **Linked lists (ruling 4):**
  - ticking a repository ticks the tracked Jira projects its mapping
    names;
  - unticking it unticks those that no other ticked repository maps to;
  - a Jira project ticks and unticks alone, with no effect on the
    repositories.

  *My call* on that last point: the owner's use, hiding a Jira project's
  sprints, would otherwise untick its repositories. The admin keeps the
  owner's "vice versa" (§6.6).
- **URL** (*My call*, settled after the builder check; one URL always
  means one selection, pitfall 10):
  - **Bare** (neither `repository` nor `jira`): everything tracked. A
    selection equal to everything tracked is written bare, so the link
    follows later changes to the tracked set.
  - **Explicit** (either parameter present): the URL lists the
    selection, and a list that is absent means none of that kind.
    `?repository=a` is repository a with no Jira project. Its issues
    still show their details (§6.4), without sprints or orphaned issues.
    `?jira=X` is X's sprints and orphaned issues only.
  - **Nothing selected** is written `?repository=` (one empty value)
    and shows the empty state ("Choose repositories"). The page sends
    no request then.
  - A change of the selection pushes one history entry, like a filter
    change.
  - Names no longer tracked are dropped and the entry is replaced. When
    no name is left, the entry becomes `?repository=` (the empty state),
    so a stale bookmark says so instead of opening everything.
  - An old `project=` is dropped, replacing the entry, and everything
    tracked opens. *My call*: no translation, since the owner
    re-bookmarks once.
- **A selection change keeps the filters** (*My call*: adding a
  repository is not starting over). A value no longer offered goes as
  after a refresh (pitfall 10). It loads like a project switch today:
  the SYNC statuses reset, and a late response is dropped by comparing
  the selection key (the sorted names) captured before the fetch
  (pitfall 9).
- **Collapse state:** one localStorage entry, `prTree.collapsed`, for
  every selection. Its keys already name the repository. At the first
  load, the old `prTree.collapsed.<project>` entries are merged into it
  and removed. The pruning after a render drops only the pull-request
  keys **of the repositories rendered** that are not rendered any more:
  a repository unticked keeps its folds.
- **Title and messages:** the repository's name when one is selected,
  "N repositories" otherwise ("Loading 4 repositories…"). The tab
  title follows the same rule (*My call*; text only, never markup).
- The partial-data indicator, the pause, the reload banner, the tree,
  the filters and the keyboard are unchanged.

### 6.6 Catalogue and admin (PR 3)

- **Catalogue** (`catalogue.mjs`, a `createCatalogue({ fetch, … })`
  factory): the workspace's repositories (name, Bitbucket project key
  and name, `updated_on`) and the site's Jira projects (key, name), paged
  (about three requests each). It is cached one hour, and a refresh
  button in the admin bypasses the cache. `GET /api/catalogue`.
- **Scan:** `POST /api/scan` with up to 100 repository names, each in
  the catalogue. It sends one request per repository: the first page of
  its open pull requests, `fields=values.title,values.source.branch.name`.
  The keys are matched against **every** Jira project of the catalogue,
  and the repository's mapping is replaced with what it found and dated.
  The admin shows how many requests a scan will send before it runs, and
  offers "scan the repositories updated in the last 90 days and never
  scanned" (*My call*: 90 days, 100 at most). Ticking an unscanned
  repository scans it alone.
- **Admin page** (`public/admin.html`, `admin.js`, same CSP rules), linked
  from the banner by an icon button with an `aria-label`:
  - repositories grouped by Bitbucket project, Jira projects in a second
    list, one search box filtering both, and each item's mapping beside
    it;
  - ticking a repository ticks its mapped Jira projects, and ticking a
    Jira project ticks the repositories mapped to it (the owner's
    "vice versa");
  - unticking a repository unticks the Jira projects no other ticked
    repository maps to, as in the view; unticking a Jira project
    unticks nothing else;
  - Save sends `PUT /api/tracked` with `{ repositories, jiraProjects }`;
    every name must be in the catalogue, and the file is written.

  Its layout is decided on **mockups at PR 3's plan stage, the owner's
  stop**.
- **Write routes:** the first state-changing routes. They take
  `express.json` (limit 100 kB) on these routes only and require
  `Content-Type: application/json`; `request-guard.mjs` already refuses
  cross-site `/api` requests of every method (its test covers `PUT` and
  `POST`).
- A dashboard tab that asks for a repository no longer tracked gets a
  404, fetches `/api/tracked` again, and drops the name as in §6.5.
- **`projects.js` removed:** from `config.js.default`, the fixture
  config, README's setup and CLAUDE.md ("Add a project or a repository"
  becomes the admin page). `tracked.json` joins `.gitignore` in PR 2.

### 6.7 Fixtures (PR 2)

- Generated per repository (seeded by the repository's name and the
  scale) and per Jira project: the orphaned issues and the sprints per
  Jira project, the sprint issue counts per sprint. A repository then
  has the same pull requests in every selection. The 24-deep stack stays
  in `products.secollab`; `--fixture-scale` and `--fixture-chain-depth`
  are unchanged.
- The tables keyed by dashboard project (`orphanedIssueCounts`,
  `sprintIssueCounts`) are re-keyed. The volumes of "everything
  tracked" are today's SECOLLAB and OSLC together, with
  `products.web.oslc` once.
- PR 3 adds a fixture catalogue: the six repositories in two Bitbucket
  projects, a few untracked ones, and the Jira projects. A scan in
  fixture mode answers from the generator.

### 6.8 Logs and statistics (PR 1)

- `performance.log`, one line per repository build: the repository,
  its pull requests, its pages, the duration. One line per build for
  the commit counts: per repository, the counts fetched and those kept.
- `/api/cache/stats` adds `entries`: each key with its expiry, so a
  repository's entry and a selection's can be read (*My call*).
- "Completed processing for project X" becomes one line per selection
  in PR 2.

### 6.9 Documents

- **PR 1:** README's request-saving paragraph and the changelog line, if
  the owner releases.
- **PR 2:** README (selection, URL, collapse state, orphaned-issue
  caveat), PRD F1 (F1.1 to F1.4 replaced), section 7.5 (routes),
  CLAUDE.md ("Where things are", the routes).
- **PR 3:** README setup without `projects.js`, the admin page, PRD,
  CLAUDE.md.

## 7. Decided by the owner (2026-12-05), don't reopen

1. Unticking a repository in the view stops fetching it, and the
   selection is in the URL.
2. The tracked set is saved in a git-ignored server file that replaces
   `projects.js`.
3. No named views: bookmarked URLs replace `?project=`.
4. The Jira projects of the view are a second list, linked to the
   repositories (A).
5. Approach 1: Bitbucket per repository, Jira per selection.
6. Proceed unattended after approach 1. The mockups of PRs 2 and 3
   still wait for the owner at their plan stage, as stated to the owner
   on 2026-12-05.

## 8. Left to the builder

- Module and function names, the log wording, JQL batch sizes, the
  order of the tasks, the multi-select's details within the chosen
  mockup.
- Whether PR 2 splits: the plan review proposes it, for instance the
  server routes and `tracked.json` first, then the page.
- **The builder check (2026-12-05)** found nothing open for PR 1, and
  settled two points of PR 2 as *My call*: the URL's bare, explicit and
  empty forms (§6.5), and how the tracked set is edited before the admin
  exists (§6.3). For PR 1 it left these to the builder:
  - how `project-data.mjs` reaches the cache: passed to its factory;
  - whether a failed sprint-field lookup is tried again;
  - two builds counting one repository's commits at once.

  Checking the grouped sprint search against the real Jira is a plan
  step whose command the owner runs (relay.md).

## 9. Delivery

Stacked, each on the previous one's branch; each ships on its own.

1. **PR 1, `claude/repository-cache`:** §6.1, §6.2, §6.8. No visible
   change, projects unchanged.
2. **PR 2, `claude/repository-selection`:** §6.3, §6.4, §6.5, §6.7, its
   documents. Mockups first.
3. **PR 3, `claude/repository-admin`:** §6.6, the fixture catalogue,
   `projects.js` removed, its documents. Mockups first.

Progress lives in each PR's plan (`## Status`, relay.md) and on the
topic's dashboard (#157); this spec has no Progress section.

## 10. Figures

Measured with fake `fetch` answers by URL (`project-data.test.mjs`) and
the fixture volumes, reported in each PR:
- Bitbucket listing requests per refresh with SECOLLAB and OSLC open:
  today 8 (`products.secollab` holds 100 pull requests, two pages; the
  others one page each; `products.web.oslc` twice). After PR 1: 7 when
  the two builds fall within the repository entry's 2 minutes; after
  PR 2, one tab showing everything tracked: 7.
- Jira requests per build: today one boards request per Jira project
  and one search per active sprint (6 in the fixtures). After PR 1: no
  boards request within the hour, and one grouped sprint search per 100
  issues.
- The commit counts: no request for a pull request whose commits did
  not move, whichever selection last showed it.
- The test count and the filter-pass time, from the run, against the
  plan's baseline.
