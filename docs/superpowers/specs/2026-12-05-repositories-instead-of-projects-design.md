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
settled). The spec review of 2026-12-05 changed it after the rulings it
took alone; §11 lists each change, and the changed passages say
"changed on 2026-12-05, spec review".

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
- **A build does not outlive the repository entries it read** (*changed
  on 2026-12-05, spec review*). Otherwise a build reading an entry
  about to expire would keep its Bitbucket data 2 minutes more: with
  the page's 2-minute check, up to 6 minutes old instead of 4.
  - The selection entry (PR 2) expires when the first repository entry
    it read expires. If that entry expired during the build, the
    response is not kept (`keep: false`); the calls sharing the build
    still get it.
  - The project entry (PR 1) does the same, but keeps at least 30 s:
    the SYNC route of PR 1 reads it (`getCachedProjectData` in
    index.mjs), and the SYNC load after a page load must still share
    it. In PR 2 the SYNC route reads the repository entries (§6.4), so
    the selection entry needs no floor.
  - The 30 s TTL of a partial response still applies when it is
    shorter, and during a pause the raised TTLs apply, as today.
- The entries are shared objects (`useClones: false`): nothing mutates
  them, and the commit counts go on copies, as `addCommitCounts` does
  today.
- The commit counts stay out of the entry. *My call*: the counts of a
  build are fetched alongside its Jira requests, as today, instead of
  delaying them. What changes is the memory of known counts:
  `commitCountsByProject` becomes a map per repository, the repository
  of the entry (the destination one, as in `pullRequestKey`). Inside it
  the key is unchanged, `repo/destHash..sourceHash`, where `repo` is the
  source repository (`pr.source.repository.name`, as today and as
  sync-cache.json). It is replaced, per
  repository, by the counts of that repository's pull requests in the
  build, so a merged pull request's counts go. Two selections showing a
  repository share its counts.
- **A count in flight is shared** (*changed on 2026-12-05, spec
  review*): a build that needs a `repo/destHash..sourceHash` another
  build is fetching awaits that request instead of sending its own. In
  PR 2 each tick of a repository is a build. Ticking one during the
  first build of `products.secollab` (100 pull requests, about 200
  count requests) would otherwise send them twice, against the first
  anti-goal. The unit shared is a key's pair of requests (ahead and
  behind). A pull request without both commit hashes has no key and
  shares nothing. A failed count (null) or a `RateLimitError` reaches
  every build awaiting it, and none of them sends the request again;
  `rethrowRateLimit` applies as today.
- A failed page of a repository fails the build that asked for it, as
  today; a `RateLimitError` is rethrown.
- The project build of PR 1 (`buildProjectData`) takes each of its
  repositories from these entries, their pull requests joined in
  `projects.js`'s order, then runs the commit counts and the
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
- *Changed on 2026-12-05, spec review* (two of §8's points settled):
  - A field found is kept for the server's life. A lookup that answers
    without the field is kept too, logged once, and every build falls
    back. A failed lookup falls back for that build only and is tried
    again at the next one. A `RateLimitError` from the lookup ends the
    build, as from any tolerant fetcher (pitfall 3).
  - No search is sent when there is no active sprint. Every active
    sprint keeps its entry in `sprintIssues`, an empty list included,
    as today. The keys come in the search's order, so the hash may
    change once, at the first build after the upgrade.
- *Changed on 2026-12-05 (plan)*, Decisions 2 and 3 of
  `docs/superpowers/plans/2026-12-05-repository-cache.md`:
  - the field is looked up at the first build that has an active
    sprint, and the builds at once share that lookup;
  - an issue of the grouped search whose field lists none of the
    sprints searched means the field is not read right (`sprint in (…)`
    matches only issues listing one of them): the field is dropped until
    a restart, logged once, and that build and the next ones search
    sprint by sprint. Without it, the sprints would show empty in
    silence.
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
- **`projects.js` leaves `config.js` in PR 2** (*changed on 2026-12-05,
  spec review*). A `config.js` copied from the template starts with
  `require('./projects')` (config.js.default), so PR 3 deleting the file
  would stop the server from starting. In PR 2:
  - `config.js.default` drops that line and its `projects:` entry;
  - index.mjs reads `projects.js` itself, only when `tracked.json` is
    missing;
  - a `config.js` that still has the two lines works, its `projects`
    ignored, and README's upgrade note says to remove them.

  In PR 3, a `config.js` whose import fails on `./projects` stops the
  start with a message naming the two lines.
- **An unreadable or invalid `tracked.json`** stops the start with the
  file name and the reason, and is never overwritten (*changed on
  2026-12-05, spec review*). Invalid means not JSON, not the shape
  above, or another `version`. *Changed on 2026-12-05 (plan of PR 2,
  Decision 4)*: a name that is not a repository slug
  (`^[A-Za-z0-9._-]+$`, never `.` or `..`: *changed on 2026-12-05,
  plan review of PR 2*, a URL path reads them as a step) or a Jira
  project key (`^[A-Z][A-Z0-9_]*$`) makes the file invalid too, since the names reach Atlassian URLs;
  and the file is written at the first start, not at the first
  mapping growth. Before PR 3 the file is edited by hand,
  so a typo is likely. A mapping write that finds the file invalid when
  it reads it again (a hand edit half saved) skips the write, logged,
  and the next mapping growth writes again.
- **The issue-key rule** replaces the per-project regexes: the keys of
  the tracked Jira projects, case-insensitive and upper-cased as today.
  *Changed on 2026-12-05, spec review*: a key is read only at the start
  of the text or after a character that is not a letter or a digit
  (`(?<![A-Za-z0-9])`). Without that boundary, PR 3's scan against 279
  keys would read `release-3` as `SE-3`, and a tracked `OSLC` would read
  `WEBOSLC-12` as `OSLC-12`. Keys are escaped when the regex is built.
  README states two consequences:
  - a key glued to a letter is not read;
  - an untracked key in a title (SECOLLAB's regex reads `WEBOSLC-`
    today) is not read either, so it no longer stops the fallback to
    the branch name.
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
    120 s, or 30 s when partial, and never past its repository entries
    (§6.1).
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
  - `mappings`: the mapping of every tracked repository, as
    `/api/tracked` gives it, outside the hash (*changed on 2026-12-05,
    spec review*). The mappings start empty and grow with the builds
    (§6.3), and the page reads `/api/tracked` once. Without this field
    the linked lists would tick nothing until a reload. The field is
    added to a copy of the answer when it is sent, never stored in the
    cached entry, so it is never older than the server's mappings. The
    page takes it from every answer, a check whose hash did not change
    included, and keeps the latest for the next tick. A repository ticked before
    its mapping was known does not get its Jira projects ticked later
    on its own: only the user changes the selection (pitfall 10).
- **During a pause** (*changed on 2026-12-05, spec review*), a
  selection not cached answers 503 even when its repositories' entries
  are cached: its Jira part is built per selection (approach 1). A tick
  during a pause therefore shows the pause message instead of the
  tree. README says so.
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
  was. *Changed on 2026-12-05, spec review*, for the mockups:
  - each tick is a load and a server build, so they also show whether a
    selection applies at each tick or when the dropdown closes;
  - each multi-select is named by a visible label (`<id>Label`,
    pitfall 16);
  - an empty selection does not read "Show all" (`emptyText` in
    multi-select.js).

  *Changed on 2026-12-05 (owner, mockups)*: the owner turned down the
  two multi-selects ("I want to select both at the same time / in the
  same UI") and chose, on a second batch:
  - **One control:** one button in the banner, where the project was,
    whose text says what is shown ("3 of 6 repositories · All 3 Jira
    projects"). It opens one panel with a search box over both lists,
    the two lists side by side ("Repositories", each with the Jira
    projects its mapping names in grey; "Jira projects"), and a footer
    with "Clear all", "Cancel" and "Apply". There is no "Select all"
    and no per-list "All · None" (the owner removed both). It is a
    component of its own, not `multi-select.js`.
  - **Applied on Apply:** one history entry and one load per edit;
    Cancel, Escape, a click outside or the button closes the panel and
    drops the edit.
  - **Ticking a Jira project ticks the repositories that mention it**
    ("vice versa", as in the admin), which replaces "a Jira project ticks
    and unticks alone" below. Unticking one unticks nothing else. A tick
    goes one step: the repositories it ticks tick no further Jira
    project. The items a tick changed are highlighted in the panel.
  - **Nothing ticked:** a message, "Choose repositories or Jira projects
    to display their pull requests", with no button; the button reads
    "Nothing selected".
  - **Title:** "All repositories" when every repository is ticked, as
    well as the name of one and "N repositories" (below).

  The design is on `.superpowers/brainstorm/42985-1796453621/content/selection-final-v3.html`
  in PR 2's worktree; PR 2's plan, `docs/superpowers/plans/2026-12-05-repository-selection.md`,
  details it (its "Chosen design" and Decisions 7 and 16).
- **Linked lists (ruling 4):**
  - ticking a repository ticks the tracked Jira projects its mapping
    names;
  - unticking it unticks those that no other ticked repository maps to;
  - a Jira project ticks and unticks alone, with no effect on the
    repositories.

  *My call* on that last point: the owner's use, hiding a Jira project's
  sprints, would otherwise untick its repositories. The admin keeps the
  owner's "vice versa" (§6.6). *Changed on 2026-12-05, spec review*:
  the owner said "vice versa" of the admin, and whether it also holds in
  the view is theirs to say. PR 2's mockups show both behaviours of the
  Jira list, with this one (alone) recommended.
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
    so a stale bookmark says so instead of opening everything. This also
    holds when a periodic check meets the 404 (§6.6). It is then the one
    case where a refresh writes the URL, an exception to pitfall 10 and
    #61, because the URL names something that is gone (*changed on
    2026-12-05, spec review*).
  - An old `project=` is dropped, replacing the entry, and everything
    tracked opens. *My call*: no translation, since the owner
    re-bookmarks once.
- **A selection change keeps the filters** (*My call*: adding a
  repository is not starting over). *Changed on 2026-12-05, spec
  review*: today a manual project switch resets the filters and drops
  `selected=` (`selectProject` in app.js), so the change does not load
  like a project switch. Instead:
  - it pushes one entry with the new selection, keeping the URL's
    filters and `selected=`;
  - it then loads as a load from the URL does: no reset, and the
    selected row stays selected while it is still shown;
  - the catch-up after the render replaces the entry without the values
    the new data does not offer, as after any load. Ticking the
    repository again does not bring them back;
  - the SYNC statuses reset, and a ticked SYNC filter goes with them
    (its `requires`, `applyFilterRequirements`; pitfall 8);
  - a late response is dropped by the load generation, as today
    (`loadGeneration`, pitfall 9). Comparing selection keys would
    accept the first answer of A → B → A.
- **Collapse state:** one localStorage entry, `prTree.collapsed`, for
  every selection. Its keys already name the repository. At the first
  load, the old `prTree.collapsed.<project>` entries are merged into it
  and removed; the page no longer knows the project names, so it finds
  them by their prefix (a helper in local-storage.js). The pruning
  after a render drops only the pull-request keys **of the repositories
  selected** that are not rendered any more: a repository unticked
  keeps its folds. "Selected", not "rendered": a selected repository
  with no open pull request has no block (*changed on 2026-12-05, spec
  review*). The keys of a repository no longer tracked are dropped by
  the same pruning.
- **Title and messages:** the repository's name when one is selected,
  "N repositories" otherwise ("Loading 4 repositories…"). The tab
  title follows the same rule (*My call*; text only, never markup).
  *Changed on 2026-12-05, spec review*: a selection with no repository
  is named by its Jira projects in the same way ("PRDOSLC", "2 Jira
  projects"), and the SYNC load button is disabled there, with no pull
  request to check.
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

  *Changed on 2026-12-05 (owner, mockups)*: the owner chose, on one
  batch of six questions, every recommendation:
  - **Layout (1A):** one page, both lists side by side, one search box
    over both (the view's panel, made a page). The repositories are
    grouped by Bitbucket project; a group is folded unless it holds a
    ticked or changed repository, and a search opens every group with a
    match. Each repository shows its mapping and where it comes from
    ("from the dashboard's loads", "scanned 3 days ago", "not
    scanned"), each Jira project its name and how many repositories
    mention it. A "Tracked only" checkbox shows the tracked set. The
    items a tick changed are highlighted, a folded group saying "1
    changed". A footer says what is unsaved, with Discard and Save.
  - **Scan (2A):** scan buttons where the repositories are, each with
    its request count: the 90-day scan at the top, one per Bitbucket
    project (its repositories never scanned), one per row (on hover or
    focus, always when never scanned). A running scan shows its
    progress and Stop; the other scan buttons wait; ticking still works.
  - **Save (3A):** the browser asks before leaving with unsaved changes;
    after a Save the page says what is tracked and that the open
    dashboard tabs follow at their next check.
  - **Link (4A):** a gear icon among the banner's icons, before the
    theme toggle.
  - **Nothing tracked (5A):** the dashboard says so, with a "Choose what
    to track" button to the admin page; the banner button reads
    "Nothing tracked".
  - **Catalogue (6A):** "Catalogue read 12 minutes ago · Refresh"
    beside the search box.

  The page is `.superpowers/brainstorm/19557-1796475176/content/admin-page.html`
  in PR 3's worktree; PR 3's plan,
  `docs/superpowers/plans/2026-12-05-repository-admin.md`, details it
  ("Chosen design") and §14 lists what the plan changed.
- **Write routes:** the first state-changing routes. They take
  `express.json` (limit 100 kB) on these routes only and require
  `Content-Type: application/json`; `request-guard.mjs` already refuses
  cross-site `/api` requests of every method. *Changed on 2026-12-05,
  spec review*:
  - the guard's code checks no method, but its tests send `GET` only,
    so PR 3 adds `PUT` and `POST` cases;
  - the admin's writes go through `apiFetch` (pitfall 9), which then
    takes request options: it sends `GET` only today;
  - a write route answers 409, and writes nothing, when the page that
    sends it was built from other files than the server's. The page
    sends, in a request header, the build it last read from an
    `X-Page-Build` answer, and the server compares it with its own; a
    write with none goes ahead. Today the header is only on answers. A
    stale admin tab's write would otherwise run before the page sees
    that it is stale.
- A dashboard tab that asks for a repository no longer tracked gets a
  404, fetches `/api/tracked` again, and drops the name as in §6.5.
- **`projects.js` removed:** from the fixture config, README's setup
  and CLAUDE.md ("Add a project or a repository" becomes the admin
  page); `config.js.default` already dropped it in PR 2 (§6.3, *changed
  on 2026-12-05, spec review*). `tracked.json` joins `.gitignore` in
  PR 2.

### 6.7 Fixtures (PR 2)

- Generated per repository (seeded by the repository's name and the
  scale) and per Jira project: the orphaned issues and the sprints per
  Jira project, the sprint issue counts per sprint. A repository then
  has the same pull requests in every selection. The 24-deep stack stays
  in `products.secollab`; `--fixture-scale` and `--fixture-chain-depth`
  are unchanged.
- The tables keyed by dashboard project (`orphanedIssueCounts`,
  `sprintIssueCounts`) are re-keyed. *Changed on 2026-12-05, spec
  review*:
  - each Jira project has its own sprints (every project sees all seven
    today);
  - the sprint issue counts are per sprint and Jira project, since the
    search becomes `project in (<selected>)` (OSLC sees sprint 5240
    with 4 issues today, SECOLLAB with 100);
  - the seeds of the project build (`project-`, `approvals-`, `links-`
    in generate.mjs) become per repository or per Jira project;
  - the volumes of "everything tracked" are today's SECOLLAB counts
    (OSLC's Jira projects are a subset of SECOLLAB's, so adding OSLC's
    counts would count sprint 5308 twice), with OSLC's repositories
    added and `products.web.oslc` once.
- PR 3 adds a fixture catalogue: the six repositories in two Bitbucket
  projects, a few untracked ones, and the Jira projects. A scan in
  fixture mode answers from the generator.

### 6.8 Logs and statistics (PR 1)

- `performance.log`, one line per repository build: the repository,
  its pull requests, its pages, the duration. One line per build for
  the commit counts: per repository, the counts fetched and those kept.
- `/api/cache/stats` adds `entries`: each key with its expiry, so a
  repository's entry and a selection's can be read (*My call*). The
  server test that expects exactly its five counters, and PRD §7.5's
  line, change with it (*changed on 2026-12-05, spec review*).
- "Completed processing for project X" becomes one line per selection
  in PR 2.

### 6.9 Documents

- **PR 1:** README's request-saving paragraph, the "Pseudo-cache"
  bullets (they still say the counts follow the hash), PRD §7.5's
  `/api/cache/stats` line, and the changelog line if the owner
  releases. *Changed on 2026-12-05 (plan)*, Decision 7 of the plan:
  also PRD §7.4 (the TTLs, the shared builds, the counts remembered per
  repository) and F8.5 ("no separate cache"), and CLAUDE.md's
  `cache.mjs` line and "Debug performance", which PR 1 would make false.
- **PR 2:** README (selection, URL, collapse state, orphaned-issue
  caveat, the pause per selection, the issue-key rule's consequences,
  the upgrade note on `config.js`), PRD F1 (F1.1 to F1.4 replaced),
  section 7.5 (routes), CLAUDE.md ("Where things are", the routes,
  pitfall 9: the loads compare the load generation, not the project;
  pitfall 10: a selection change keeps `selected=`, where a manual
  project switch dropped it).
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
  - whether a failed sprint-field lookup is tried again (settled by the
    spec review: §6.2);
  - two builds counting one repository's commits at once (settled by
    the spec review: a count in flight is shared, §6.1).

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

Landing order (*changed on 2026-12-05, spec review*): the owner's
server runs PR 2 once, which writes `tracked.json` from `projects.js`,
before PR 3 lands. Otherwise PR 3 starts with nothing tracked, and the
set is chosen again in the admin (§6.3).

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
- Jira requests per build: today one boards request per Jira project,
  one active-sprints request per board, and one search per active
  sprint and per 100 of its issues. With the fixtures' sprints, a
  SECOLLAB build sends 7 sprint searches: seven active sprints, none
  over 100 issues. After PR 1: no boards request within the hour, the
  active-sprints requests as today, one grouped sprint search per 100
  issues (4 for SECOLLAB's 367 sprint issues), and the sprint-field
  lookup once per server life. (*Changed on 2026-12-05, spec review*: the first
  version said 6 sprints.)
- The commit counts: no request for a pull request whose commits did
  not move, whichever selection last showed it.
- The test count and the filter-pass time, from the run, against the
  plan's baseline.

## 11. Changed on 2026-12-05 (spec review)

The spec review (stage 2, unattended) found 1 critical, 8 important and
11 minor points. It took the rulings alone, logged in the topic's
ledger, and changed the spec as follows. None reopens §7.

- §6.3, §6.6, §9: `projects.js` leaves `config.js` in PR 2, because
  PR 3 would otherwise stop the server from starting. A message in PR 3
  covers a `config.js` not updated, and the landing order is now stated
  (critical).
- §6.1, §6.4: a build's entry never outlives the repository entries it
  read (important).
- §6.1, §8: a commit count in flight is shared between builds
  (important).
- §6.5: a late response is dropped by the load generation, not by the
  selection key (important).
- §6.5: how a selection change keeps the filters and `selected=`; it
  does not load like a project switch (important).
- §6.4: the answers carry the mappings, so the linked lists work in the
  first session (important).
- §6.3: an invalid `tracked.json` stops the start and is never
  overwritten (important).
- §6.3: the issue-key rule reads a key only after a non-alphanumeric
  character or at the start (important).
- §6.5: PR 2's mockups ask the owner whether the view's Jira list also
  follows "vice versa" (important).
- §6.2, §8: the sprint-field lookup's failures, and the details of the
  grouped search (minor).
- §6.1: the commit-count memory's key, read-only entries, and the
  repository order (minor).
- §10: seven fixture sprints, not six; the full Jira count per build
  (minor).
- §6.8, §6.9: `/api/cache/stats`'s test and PRD line; README's
  "Pseudo-cache" bullets (minor).
- §6.6: the request guard's tests, `apiFetch` taking request options, a
  409 for a write from a stale page (minor).
- §6.5: pruning by the repositories selected; finding the old collapse
  entries by their prefix (minor).
- §6.7: the fixture tables re-keyed per Jira project and sprint (minor).
- §6.5: a selection with no repository; the URL write after a 404
  during a check; the multi-selects' labels and empty text (minor).
- §6.4: a selection not cached answers 503 during a pause (minor).

The scoped re-review of these changes found 2 important and 4 minor
points, all in the passages above. They were applied without another
review:
- §6.1: the 30 s floor is the project entry's only (PR 1's SYNC route
  reads it); a selection entry whose first repository entry expired
  during the build is not kept (important).
- §6.4: `mappings` is added when the answer is sent, never cached, and
  read from every answer (important).
- §6.1: the shared unit of the counts in flight; failures reach every
  awaiter; the key's `repo` is the source repository (minor).
- §6.5, §6.9: the SYNC filter goes with the statuses reset; CLAUDE.md
  pitfall 10 on `selected=` (minor).
- §6.6: how the page sends its build for the 409 (minor).
- §6.5: the folds of a repository no longer tracked are pruned
  (minor).

## 12. Changed on 2026-12-05 (plan of PR 1)

The plan of PR 1 (`docs/superpowers/plans/2026-12-05-repository-cache.md`,
stage 3, unattended) changed two passages; its Decisions say why:
- §6.2: the sprint field is looked up lazily, the lookup shared; a field
  whose values list none of the sprints searched is dropped until a
  restart (Decisions 2 and 3; 3 was open for the plan review, which
  kept it: *changed on 2026-12-05, plan review*).
- §6.9: PR 1 also updates PRD §7.4 and F8.5 and two CLAUDE.md lines
  (Decision 7).

It also settled §8's first point: the cache reaches a build as an
argument, `getCachedProjectData` handing it the entries, not through the
factory of `project-data.mjs` (Decision 1).

*Changed on 2026-12-05 (plan review of PR 1)*: Decision 3 kept (a
misread sprint field is dropped until a restart: its worst case is
today's request count, where a per-build fallback would send more);
Decision 4 kept for PR 1 (repositories read one after the other), and
PR 2's plan decides whether a selection reads its repositories in
parallel. PR 1 is not split. §6.1's "the first repository entry it
read expires" means the earliest expiry among the entries read.

## 13. Changed on 2026-12-05 (PR 2's mockups and plan)

The owner chose PR 2's control on two batches of mockups (stage 3 of
PR 2): one banner panel editing both lists at once, applied on Apply,
"vice versa" in the view too, no "Select all". §6.5 carries it
("Changed on 2026-12-05 (owner, mockups)").

PR 2's plan (`docs/superpowers/plans/2026-12-05-repository-selection.md`)
settled, in its Decisions:
- PR 1's Decision 4 for selections: the repositories of a selection
  are read in parallel, at most 4 listings at once (Decision 1, open
  for the plan review);
- whether PR 2 splits: not recommended (Decision 2, open);
- §6.3: the name patterns and the write at the first start (Decision 4);
- §6.3: a mapping grown by a build carries no `updatedAt`, which only
  PR 3's scan writes (Decision 6);
- §6.7: the fixture tables, read off the real logs: the 13 orphaned
  issues are SECOLLAB's, and the sprint issue counts per sprint and
  Jira project add up to today's SECOLLAB counts (Decision 8);
- §6.7, the seeds: the fixtures generate one world of everything
  tracked, and a selection is a slice of it (Decision 9). The links
  are drawn once over that world (`links-<scale>`), not per repository
  or Jira project, and still do not depend on the selection. A
  repository keeps today's seed, `repo-<name>` (the scale multiplies
  its count), so its pull requests are today's;
- §6.5, the pruning: the root-branch keys of a repository no longer
  tracked are not pruned (Decision 10). A root-branch key names the
  source repository, which for a fork is never tracked, and pruning it
  would drop a fork's fold at every render. The pull-request keys of
  such a repository are pruned, as §6.5 says.

*Changed on 2026-12-05 (plan review of PR 2)*: the plan review (stage 4,
unattended) carried out the plan in a throwaway copy and ruled its
open Decisions:
- Decision 1 kept: a selection reads its repositories 4 listings at a
  time (measured again: 1726 ms one after the other, 1459 ms 4 at a
  time, on the fake Atlassian at 50 ms a request);
- Decision 2 kept: PR 2 is not split;
- Decision 7 changed: the button's Jira part names the keys after one
  repository's name ("products.secollab · SECOLLAB, WEBCMN"), as the
  owner's mockup showed, and counts them otherwise;
- Decision 18 kept: index.mjs's glue outside fixture mode is read by
  the PR review, not tested;
- §6.3: a repository name is never `.` or `..`; a name outside the
  patterns is never written to the mappings; and PR 2 relies on a pull
  request's `destination.repository.name` being the tracked slug, as the
  commit counts and SYNC already do with the source repository's name
  (the same but for a fork);
- §6.5: a selection with nothing open (no pull request, no issue in
  review without one: `?jira=PRDOSLC` in the fixtures) says so in the
  main pane, which was blank.

## 14. Changed on 2026-12-05 (PR 3's mockups and plan)

The owner chose PR 3's admin page on one batch of mockups (stage 3 of
PR 3), every recommendation; §6.6 carries it ("Changed on 2026-12-05
(owner, mockups)").

PR 3's plan (`docs/superpowers/plans/2026-12-05-repository-admin.md`)
settled, in its Decisions:
- §6.6, what a Save changes while the server runs (Decision 5): the
  store's sets, changed in place after the write; the tracked Jira
  projects and their key regex computed per build instead of at start;
  a selection entry keyed by the store's revision, which counts the
  Saves that changed the tracked Jira projects, so the next request
  builds with them. During a pause such a Save leaves the open tabs on
  a 503 until its end (§6.4's rule for a selection not cached);
- §6.4, `mappings` (Decision 6): every answer of `/api/pull-requests`
  carries `tracked`, the whole body of `/api/tracked`, instead, and an
  open tab adopts it: when the tracked names changed, it reads its URL
  again and loads the selection the URL now gives (PR 2's final review,
  Minor 2: the Jira projects never reached an open tab);
- §6.6, the catalogue's answer joins each name's tracked state and
  mapping, and `missing`, the tracked names the catalogue lacks
  (Decision 7). The page unticks those in its draft, so the next Save
  stops tracking them (Decision 16);
- §6.6, the write routes refuse in a fixed order, each as JSON, nothing
  written: the guard's 403, 415 (not JSON), 409 (another page build),
  400 and 413 (the body), 400 (the shape), 400 (a name not in the
  catalogue) (Decision 9);
- §6.3, a first start with neither `tracked.json` nor `projects.js`
  writes the empty `tracked.json`, and a `projects.js` kept from an
  older version is still read once when `tracked.json` is missing
  (Decision 10); the `config.js` message goes to the console, the log
  files not being open yet (Decision 11);
- §6.7, the fixture catalogue (nine repositories in two Bitbucket
  projects, five Jira projects), the fixture scan, and fixture mode's
  tracked set kept in memory through the same store, so a fixture Save
  holds until the server stops (Decisions 2 and 12);
- §6.6, "unscanned" (Decision 14): a repository whose mapping has no
  date is offered for a scan; ticking one whose mapping is unknown
  scans it, then ticks its Jira projects. The page scans 5 repositories
  a request (Decision 15).

*Changed on 2026-12-05 (plan review of PR 3)*: the plan review (stage 4,
unattended) carried out the plan in a throwaway copy and ruled its open
Decisions:
- Decision 1 kept: PR 3 is not split;
- Decision 23 kept: index.mjs's glue outside fixture mode is read and run
  against a fake Atlassian by the reviews, not tested (a test would write
  `config.js` into the project directory);
- Decision 16 kept: the tracked names the catalogue lacks are unticked in
  the page's draft, so one Save stops tracking them;
- §6.6, the admin page: its "← Dashboard" returns to the dashboard view the
  gear was clicked from through the tab's sessionStorage, the server keeping
  `Referrer-Policy: no-referrer` (NFR-SEC8); a group toggle acts during a
  search too; a dashboard tab showing "nothing tracked" reads the tracked
  set again when it is shown, so a Save made elsewhere reaches it.
