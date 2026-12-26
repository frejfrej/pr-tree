# Per-Repository Cache and Grouped Jira Requests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PR 1 of topic #157 (sub-issue #158): each repository's open pull requests become a cache entry shared by every project that lists the repository, the commit counts are remembered per repository and shared while in flight, a Jira project's boards are kept one hour, and the issues of the active sprints come from one grouped search; nothing visible changes.

**Architecture:** `cache.mjs` owns every entry and every TTL: `getCachedProjectData` hands the build an `entries` object (`repository(name, list)`, `boards(jiraProject, fetch)`) and caps the project entry's TTL by the earliest expiry among the repository entries the build read (whatever the order they were read in). `project-data.mjs` owns the fetching: it lists a repository, counts commits and searches Jira through whatever `entries` it is given, and keeps the commit-count memory (per destination repository) and the counts in flight. `index.mjs` passes the one to the other. Routes, response and `projects.js` are unchanged.

**Tech Stack:** Node.js 20.11+ ES modules, Express 5, node-cache 5 (`useClones: false`), built-in `fetch`, `node:test` (`mock.timers` for the clock).

**Spec:** `docs/superpowers/specs/2026-12-05-repositories-instead-of-projects-design.md`, §6.1, §6.2, §6.8, §6.9 (PR 1), §10, and §11 (the spec review's changes). Read §1 to §5 and those sections before any task; § numbers below are the spec's. §6.3 to §6.7 are PR 2's and PR 3's: this plan keeps them possible (the selection entry of §6.4 reuses this plan's TTL cap and commit-count sharing) without building them.

**Baseline** (903ccc5, 2026-12-05): `npm test` 479 tests, 477 pass, 2 skipped (shells not installed), 0 fail. Filter pass (fixture server `PORT=3101`, SECOLLAB, 112 pull-request rows, `performance.now()` around a multi-select checkbox `.click()`, 40 clicks, headless Chrome): participants median 0.80 ms, sprint 0.70 ms, fix version 0.70 ms. PR 1 changes no page file: the build measures again the same way and expects the same. The measurement: `PORT=3101 node index.mjs --fixtures`, open `http://localhost:3101/?project=SECOLLAB` (Chrome, or headless Chrome over CDP), and once the tree is shown run in the page:

```js
(async () => {
    const out = {};
    for (const id of ['participantSelect', 'sprintSelect', 'fixVersionSelect']) {
        const box = document.querySelector(`#${id} input[type="checkbox"]`);
        const times = [];
        for (let i = 0; i < 40; i++) {
            const start = performance.now();
            box.click();
            times.push(performance.now() - start);
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        times.sort((a, b) => a - b);
        out[id] = { median: times[20].toFixed(2), p90: times[36].toFixed(2) };
    }
    return out;
})()
```

## Global Constraints

- Every Atlassian request goes through the injected `fetch` (`atlassianFetch` in production); every fetcher that tolerates a failure rethrows a `RateLimitError` (`rethrowRateLimit`), the sprint-field lookup and the counts in flight included (CLAUDE.md pitfall 3).
- Server modules take their dependencies as parameters: `project-data.mjs` never imports `cache.mjs`; the entries reach a build as an argument (Decision 1).
- `cache.mjs` and `index.mjs` are CRLF (pitfall 17); `cache.mjs` has no newline after its last `}`. Edit them with tools that keep `\r\n`; after each edit `grep -c $'\r$' <path>` equals `wc -l < <path>` and `git diff --stat <path>` counts only the lines meant.
- Nothing visible changes: the routes, the response's keys and shape (the first test of `project-data.test.mjs` checks the keys), `projects.js`, the fixtures (`fixtures/` is not touched; fixture mode ignores the entries), every file of `public/`.
- Cache entries are shared objects (`useClones: false`): nothing mutates a repository entry's array or its pull requests; the counts go on copies (`{ ...pr, ...counts }`).
- Values from the spec: repository entry `repository_<name>`, default TTL 120 s (§6.1); boards entry `boards_<jiraProject>`, 3600 s (§6.2); the project entry expires when the first of the repository entries it read expires (the earliest expiry, not the entry read first), never under 30 s, 30 s when `incomplete` is not empty (§6.1); commit-count memory per destination repository (`pr.destination.repository.name`), key `` `${pr.source.repository.name}/${destinationHash}..${sourceHash}` `` (§6.1); sprint field: the field of `/rest/api/3/field` whose `schema.custom` is `com.pyxis.greenhopper.jira:gh-sprint` (§6.2); grouped JQL `sprint in (<ids>) AND project in (<Jira projects>)`, 100 a page (§6.2).
- No version bump, no changelog entry (§6.9: only if the owner releases; Decision 8).
- No command reads `config.js` to call Bitbucket or Jira: the grouped search is checked against the real Jira by the owner (the "Owner check" section).
- Commits `type: description`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; files added by name; in this worktree, one git command per Bash call.
- `npm test` passes before every commit.

## Review Focus

- Two builds needing one commit count at once, and that count fails with a `RateLimitError`: both builds fail with it, and no rejection is left unhandled (Node ends the server on an unhandled rejection). Test in Task 2 (an `unhandledRejection` listener).
- A build longer than its repository entry's 120 s (the first SECOLLAB build: ~200 count requests): the repository entry has expired when the build ends; the project entry is still kept 30 s, so the SYNC load after the page load shares it (§6.1). Test in Task 1.
- An issue in two active sprints, or in an active and a closed one (carried over): it goes to every active sprint its field lists, once each, never to the closed one. Test in Task 3.
- A Jira site whose sprint field cannot be used (absent, a failed lookup, values of another shape): the sprints still list their issues through one search per sprint, never empty in silence. Tests in Task 3.
- A repository listing that fails while two projects wait for it: both fail, nothing is cached, the next build lists it again (no stale or partial entry). Test in Task 1.

## Decisions

Numbered for the plan review; each has its recommendation, taken unless the review objects. **Open** marks those the plan review should weigh.

1. **The entries reach the build per call, not through the factory.** Spec §8 left "how project-data.mjs reaches the cache" to the builder, suggesting the factory. `getCachedProjectData(name, build)` calls `build(entries)`; `buildProjectData(projectName, projectConfig, entries = uncachedEntries)` reads through them. Why: the project entry's TTL depends on the repository entries *that* build read, and a factory-wide cache cannot tell two concurrent builds apart; the uncached default keeps the 30 existing build tests as they are. PR 2's selection entry reuses `buildEntries` (Task 1). Cost if wrong: the plumbing moves in PR 2.
2. **The sprint field is looked up lazily:** at the first build that has an active sprint (no sprint, no lookup, no search), the lookup in flight shared by the builds at once, its outcome logged once per lookup. Cost if wrong: none (one request per server life either way).
3. **Ruled by the plan review (2026-12-05): kept as recommended.** The per-build alternative sends the grouped pages and then one search per sprint at every build on a site where the field is misread (sub-tasks without it, an older text form): more Jira requests than today. This rule's worst case is today's count, after one grouped search per server life; the owner check prints the field's form before the merge. **A sprint field whose values cannot be read is dropped for the server's life.** An issue of the grouped search whose field lists none of the sprints searched cannot happen when the field is read right (`sprint in (…)` matches only issues listing one of them). The build then falls back to one search per sprint, and so do the next ones until a restart (one error line). Without the rule the sprints would show empty in silence. Spec §6.2 gains the rule ("Changed on 2026-12-05 (plan)"). Cost if wrong: a Jira oddity on a few issues turns the grouping off until a restart (today's request count, no saving). Alternative: fall back for that build only (the grouped pages are then sent for nothing at every build).
4. **Ruled by the plan review (2026-12-05): one after the other in PR 1; PR 2's plan decides for selections.** **A build reads its repositories one after the other**, in the project's order, as today. Why: Bitbucket's concurrency stays as today, and PR 1's projects are those of today. PR 2's plan weighs parallel reads under a limiter against the time of the first build of a large selection, measured on the fixtures. Cost if wrong: the first build of a large selection in PR 2 is slower; PR 2 can read them in parallel.
5. **Logs:** the per-page `fetchPullRequests - URL: …` lines stay beside the new per-repository line; the counts line says `fetched, shared, kept` per repository (§6.8's "fetched and kept"; §8 leaves the wording to the builder). Cost if wrong: a log line.
6. **`/api/cache/stats` `entries`:** `[{ key, expiresAt }]`, sorted by key, `expiresAt` an ISO time or `null` for an entry that never expires; an expired entry node-cache has not purged yet is left out (and purged). Cost if wrong: the route's shape changes once more (debug only).
7. **Documents beyond §6.9's list:** PRD §7.4 (TTLs, shared builds, counts per repository) and F8.5 ("no separate cache"), CLAUDE.md's `cache.mjs` line and "Debug performance" line would be false after PR 1, so they change with it; spec §6.9 says so ("Changed on 2026-12-05 (plan)"). Cost if wrong: none.
8. **No version, no changelog in PR 1** (§6.9): the release that ships PR 1 writes its line (README "Changelog", PRD header). Cost if wrong: one line at release.
9. **A boards entry holds `{ id, name }` per board;** a 200 without `values` is kept as "no board" for the hour, as today it is "no board, no failure" (the test "a boards response without a list…" stays). Cost if wrong: a board hidden for an hour on a Jira answer never seen.
10. **The owner's Jira check gates the merge, not the build.** The build and the reviews go on; the check waits in the dashboard's `Waiting for:` until the owner runs it. Cost if wrong: none (a mismatch is fixed before the merge, see the check).

---

### Task 1: Repository and boards entries, the project entry's cap, the statistics (`cache.mjs`)

**Files:**
- Modify: `cache.mjs` (CRLF, no final newline)
- Test: `test/cache.test.mjs`

**Interfaces:**
- Produces:
  - `getCachedProjectData(projectName: string, fetchProjectData: (entries: Entries) => Promise<object>): Promise<object>`, where
    `Entries = { repository(repositoryName: string, listPullRequests: () => Promise<object[]>): Promise<object[]>, boards(jiraProject: string, fetchBoards: () => Promise<{ id: number, name: string }[]>): Promise<{ id: number, name: string }[]> }`.
    A build that ignores its argument (fixture mode, the existing tests) works as today.
  - Internal, for PR 2: `buildEntries(): { entries: Entries, firstRepositoryExpiry: () => number }` (epoch ms; `Infinity` when no repository entry was read).
  - `getCacheStats(): { hits, misses, keys, ksize, vsize: number, entries: { key: string, expiresAt: string | null }[] }`.

- [x] **Step 1: Write the failing tests**

In `test/cache.test.mjs`, the test `getCacheStats counts the keys, the hits and the misses` reads the key list `['entries', 'hits', 'keys', 'ksize', 'misses', 'vsize']`. In `test/server.test.mjs`, the `/api/cache/stats` test reads the same key list, and its loop over the values checks every value but `entries` is a number (Task 4 adds the rest of that test). Then add to `test/cache.test.mjs` (repository and Jira project names of their own: the cache is the module's):

```js
test('a repository entry is shared: two projects reading one repository within its 120 s list it once, two at once too', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let listings = 0;
        const list = async () => { listings++; return [{ id: listings }]; };
        const build = name => getCachedProjectData(name, async entries => ({ pullRequests: await entries.repository('SHARED_REPO', list) }));
        const first = await build('READS_A');
        const second = await build('READS_B');
        assert.equal(listings, 1);
        assert.equal(second.pullRequests, first.pullRequests); // the entry itself, never a copy
        mock.timers.tick(121 * 1000);
        await Promise.all([build('READS_C'), build('READS_D')]);
        assert.equal(listings, 2);
    } finally {
        mock.timers.reset();
    }
});

test('a project entry expires with the first of the repository entries it read to expire, never under 30 s, even when that entry expired during the build', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let builds = 0;
        const reading = (...repositories) => async entries => {
            builds++;
            for (const repository of repositories) await entries.repository(repository, async () => []);
            return { incomplete: [] };
        };
        await getCachedProjectData('CAP_FIRST', reading('CAP_R1')); // t=0: CAP_R1 until 120 s
        mock.timers.tick(50 * 1000);
        await getCachedProjectData('CAP_SECOND', reading('CAP_R2', 'CAP_R1')); // t=50: kept until CAP_R1 expires, 70 s
        mock.timers.tick(50 * 1000);
        await getCachedProjectData('CAP_FLOOR', reading('CAP_R1')); // t=100: CAP_R1 has 20 s left, kept 30 s
        assert.equal(builds, 3);
        mock.timers.tick(19 * 1000); // t=119
        await getCachedProjectData('CAP_SECOND', reading());
        assert.equal(builds, 3);
        mock.timers.tick(2 * 1000); // t=121
        await getCachedProjectData('CAP_SECOND', reading());
        assert.equal(builds, 4);
        mock.timers.tick(8 * 1000); // t=129
        await getCachedProjectData('CAP_FLOOR', reading());
        assert.equal(builds, 4);
        mock.timers.tick(2 * 1000); // t=131
        await getCachedProjectData('CAP_FLOOR', reading());
        assert.equal(builds, 5);

        // A build longer than its repository entry (the first SECOLLAB build): kept 30 s all the same
        await getCachedProjectData('CAP_DURING', async entries => {
            builds++;
            await entries.repository('CAP_R3', async () => []);
            mock.timers.tick(125 * 1000);
            return { incomplete: [] };
        });
        mock.timers.tick(29 * 1000);
        await getCachedProjectData('CAP_DURING', reading());
        assert.equal(builds, 6);
        mock.timers.tick(2 * 1000);
        await getCachedProjectData('CAP_DURING', reading());
        assert.equal(builds, 7);
    } finally {
        mock.timers.reset();
    }
});

test('a failed repository listing fails every build sharing it and is not kept: the next build lists it again', async () => {
    let listings = 0;
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const failing = async () => {
        listings++;
        await finished;
        throw new Error('Request failed with status code 500');
    };
    const build = name => getCachedProjectData(name, async entries => ({ pullRequests: await entries.repository('FAILING_REPO', failing) }));
    const results = Promise.allSettled([build('FAILS_A'), build('FAILS_B')]);
    finish();
    assert.deepEqual((await results).map(result => result.status), ['rejected', 'rejected']);
    assert.equal(listings, 1);
    const listed = await getCachedProjectData('FAILS_C', async entries => ({
        pullRequests: await entries.repository('FAILING_REPO', async () => { listings++; return []; })
    }));
    assert.deepEqual(listed, { pullRequests: [] });
    assert.equal(listings, 2);
});

test('the boards of a Jira project are kept one hour; a failed boards request is not kept', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        let requests = 0;
        const boards = async () => { requests++; return [{ id: 1, name: 'Board 1' }]; };
        const build = name => getCachedProjectData(name, entries => entries.boards('BOARDS_JP', boards));
        assert.deepEqual(await build('BOARDS_A'), [{ id: 1, name: 'Board 1' }]);
        mock.timers.tick(3599 * 1000);
        await build('BOARDS_B');
        assert.equal(requests, 1);
        mock.timers.tick(2 * 1000);
        await build('BOARDS_C');
        assert.equal(requests, 2);
        const failing = async () => { requests++; throw new Error('Jira unreachable'); };
        await assert.rejects(getCachedProjectData('BOARDS_D', entries => entries.boards('BOARDS_FAILING', failing)), /Jira unreachable/);
        await assert.rejects(getCachedProjectData('BOARDS_E', entries => entries.boards('BOARDS_FAILING', failing)), /Jira unreachable/);
        assert.equal(requests, 4);
    } finally {
        mock.timers.reset();
    }
});

test('getCacheStats lists each entry with its expiry, sorted by key, an expired one left out', async () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        await getCachedSyncStatuses('ENTRIES_B', async () => ({ data: 'b', ttl: 60 }));
        await getCachedSyncStatuses('ENTRIES_A', async () => ({ data: 'a', ttl: 0 })); // never expires
        await getCachedSyncStatuses('ENTRIES_GONE', async () => ({ data: 'gone', ttl: 1 }));
        mock.timers.tick(2 * 1000); // ENTRIES_GONE expired, not purged yet by node-cache
        const stats = getCacheStats();
        assert.deepEqual(stats.entries.filter(entry => entry.key.startsWith('sync_statuses_ENTRIES_')), [
            { key: 'sync_statuses_ENTRIES_A', expiresAt: null },
            { key: 'sync_statuses_ENTRIES_B', expiresAt: new Date(Date.now() + 58 * 1000).toISOString() }
        ]);
        const keys = stats.entries.map(entry => entry.key);
        assert.deepEqual(keys, [...keys].sort());
        assert.equal(stats.keys, stats.entries.length);
    } finally {
        mock.timers.reset();
    }
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/cache.test.mjs`
Expected: FAIL: `entries.repository is not a function` (or `Cannot read properties of undefined`) in the four new entry tests, the key list and `stats.entries` in the two stats tests.

- [x] **Step 3: Implement in `cache.mjs`**

- `CACHE_KEYS` gains `REPOSITORY: name => \`repository_${name}\`` and `BOARDS: jiraProject => \`boards_${jiraProject}\``.
- `buildEntries()` (not exported; JSDoc saying PR 2's selection entry reuses it): `repository` is `getOrBuild(repositoryKey, async () => ({ data: await listPullRequests() }))` (default TTL), then records `cache.getTtl(key)` into the first expiry: `undefined` (gone already) counts as `Date.now()`, `0` (never) as `Infinity`; `boards` is `getOrBuild(boardsKey, async () => ({ data: await fetchBoards(), ttl: 3600 }))`.
- `getCachedProjectData` builds the entries, calls `fetchProjectData(entries)`, and keeps the data for
  `min(base, max(30, floor((firstRepositoryExpiry − Date.now()) / 1000)))`, where `base` is 30 when `data?.incomplete?.length`, 120 otherwise. Named constants: the partial TTL (30, exists), the floor (30, new, its own name: a different rule), the boards TTL (3600). JSDoc: the cap, the floor and why (the SYNC route of PR 1 reads the project entry, §6.1).
- `getCacheStats()` returns `{ ...cache.getStats(), entries }`, `entries` computed **first** (its `getTtl` calls purge the expired keys, so `keys` then counts the same entries): `cache.keys()` sorted, each `getTtl` → skipped when `undefined`, `expiresAt: null` when `0`, else `new Date(expiry).toISOString()`.
- A short comment above each new function (cache.mjs comments per function, CLAUDE.md "Conventions").

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/cache.test.mjs`
Expected: PASS, every test.
Run: `grep -c $'\r$' cache.mjs; wc -l < cache.mjs`
Expected: the two numbers equal.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS.

```bash
git add cache.mjs test/cache.test.mjs test/server.test.mjs
git commit -m "feat: repository and boards entries in the cache, the project entry capped by its repositories (#158)"
```

---

### Task 2: The repository entries in the build, the commit counts per repository and shared in flight (`project-data.mjs`)

**Files:**
- Modify: `project-data.mjs` (`fetchPullRequests`, `fetchPullRequestsWithIssues`, `addCommitCounts`, `buildProjectData`, the factory's state, the header comment)
- Test: `test/project-data.test.mjs`

**Interfaces:**
- Consumes: `getCachedProjectData` and `Entries` (Task 1).
- Produces:
  - `buildProjectData(projectName: string, projectConfig, entries: Entries = uncachedEntries): Promise<object>`; `uncachedEntries` (module constant, not exported) builds every entry at each call: `{ repository: (name, list) => list(), boards: (key, fetchBoards) => fetchBoards() }`.
  - `fetchPullRequests(url, pullRequests): Promise<number>`, the pages read.
  - Factory state PR 2 reuses: the commit-count memory per destination repository and the counts in flight (both internal).

- [x] **Step 1: Write the failing tests**

In `test/project-data.test.mjs`: import `mock` from `node:test` and `getCachedProjectData` from `../cache.mjs`; in the header comment, "the commit counts remembered per pull request" becomes "the commit counts remembered per repository and shared in flight, the entries of the cache". At the end of the first test (`the pull requests of each repository are fetched 50 per page…`), add:

```js
    assert.ok(logs.performance.some(line => /^Repository repo-a: 2 pull requests, 2 pages - Duration: \d+ms$/.test(line)));
    assert.ok(logs.performance.includes('Commit counts for project P - repo-a: 2 fetched, 0 shared, 0 kept; repo-b: 1 fetched, 0 shared, 0 kept'));
```

Replace the test `the commit counts are remembered per project: building A, B, then A again…` with:

```js
test('the commit counts are remembered per repository: a project sharing a repository with another fetches none for its pull requests', async () => {
    const { buildProjectData, requests, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1, { repo: 'repo-a' })]], 'repo-b': [[pullRequest(2, { repo: 'repo-b' })]], 'repo-c': [[pullRequest(3, { repo: 'repo-c' })]] },
        commits: (repo, include) => (include.startsWith('feat') ? 4 : 1)
    }));
    const projectA = { ...project, repositories: ['repo-a', 'repo-c'] }, projectB = { ...project, repositories: ['repo-b', 'repo-c'] };
    const first = await buildProjectData('A', projectA);
    assert.equal(commitsUrls(requests).length, 4);
    await buildProjectData('B', projectB);
    assert.equal(commitsUrls(requests).length, 6); // repo-b's pull request only: repo-c's counts are known
    assert.ok(logs.performance.includes('Commit counts for project B - repo-b: 1 fetched, 0 shared, 0 kept; repo-c: 0 fetched, 0 shared, 1 kept'));
    await new Promise(resolve => setTimeout(resolve, 2));
    const third = await buildProjectData('A', projectA);
    assert.equal(commitsUrls(requests).length, 6); // B replaced repo-b's and repo-c's counts, never repo-a's
    assert.notEqual(third, first); // a new response each build, with a new time
    assert.ok(Date.parse(third.lastRefreshTime) > Date.parse(first.lastRefreshTime));
    assert.deepEqual(third.pullRequests.map(pr => [pr.commitsAhead, pr.commitsBehind]), [[4, 1], [4, 1]]);
    assert.equal(third.dataHash, first.dataHash);
});
```

Add, after the commit-count tests:

```js
test('a repository\'s known counts are replaced by those of its pull requests in the build: a merged pull request\'s counts go', async () => {
    const listed = [pullRequest(1), pullRequest(2)];
    const { buildProjectData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [listed] }, commits: () => 2 }));
    const oneRepository = { ...project, repositories: ['repo-a'] };
    await buildProjectData('P', oneRepository);
    listed.pop(); // pull request 2 merged
    await buildProjectData('P', oneRepository);
    assert.equal(commitsUrls(requests).length, 4);
    listed.push(pullRequest(2)); // listed again with the same commits
    await buildProjectData('P', oneRepository);
    assert.equal(commitsUrls(requests).length, 6);
});

// Holds every commits request until released, counting the requests held: two builds can
// then be caught with their counts in flight
function holdingCommits(atlassian) {
    let release;
    const released = new Promise(resolve => { release = resolve; });
    const state = { held: 0, release };
    state.fetch = async (url, options) => {
        if (url.includes('/commits?')) {
            state.held++;
            await released;
        }
        return atlassian.fetch(url, options);
    };
    state.requests = atlassian.requests;
    return state;
}
async function untilHeld(holding, count) {
    for (let turn = 0; holding.held < count && turn < 1000; turn++) await new Promise(resolve => setImmediate(resolve));
    assert.ok(holding.held >= count, `${holding.held} commits requests held`);
}

test('a count in flight is shared: two builds at once send one pair of requests per pull request, except one without its commit hashes', async () => {
    const withoutHashes = pullRequest(4, { repo: 'repo-c' });
    delete withoutHashes.destination.commit;
    const holding = holdingCommits(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1, { repo: 'repo-a' })]], 'repo-b': [[pullRequest(2, { repo: 'repo-b' })]], 'repo-c': [[pullRequest(3, { repo: 'repo-c' }), withoutHashes]] },
        commits: () => 3
    }));
    const { buildProjectData, requests, logs } = setUp(holding, { maxConcurrentCommitRequests: 20 });
    const builds = Promise.all([
        buildProjectData('A', { ...project, repositories: ['repo-a', 'repo-c'] }),
        buildProjectData('B', { ...project, repositories: ['repo-b', 'repo-c'] })
    ]);
    await untilHeld(holding, 10); // A: 1, 3, 4; B: 2, 4 (3 shared)
    holding.release();
    const [a, b] = await builds;
    assert.equal(commitsUrls(requests).length, 10); // 12 without the sharing
    assert.equal(commitsUrls(requests).filter(url => url.includes('feat-3')).length, 2);
    assert.equal(commitsUrls(requests).filter(url => url.includes('feat-4')).length, 4); // no key, nothing shared
    assert.deepEqual([a, b].map(data => data.pullRequests.find(pr => pr.id === 3)).map(pr => [pr.commitsAhead, pr.commitsBehind]), [[3, 3], [3, 3]]);
    assert.ok(logs.performance.includes('Commit counts for project B - repo-b: 1 fetched, 0 shared, 0 kept; repo-c: 1 fetched, 1 shared, 0 kept'));
});

test('a failed count in flight reaches every build awaiting it, none sends it again, the next build does', async () => {
    let failures = 1;
    const holding = holdingCommits(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1, { repo: 'repo-a' })]], 'repo-b': [[pullRequest(2, { repo: 'repo-b' })]], 'repo-c': [[pullRequest(3, { repo: 'repo-c' })]] },
        commits: () => 3,
        intercept: url => (url.includes('include=feat-3') && failures-- > 0 ? new Response('', { status: 500 }) : undefined)
    }));
    const { buildProjectData, requests } = setUp(holding);
    const projectA = { ...project, repositories: ['repo-a', 'repo-c'] };
    const builds = Promise.all([buildProjectData('A', projectA), buildProjectData('B', { ...project, repositories: ['repo-b', 'repo-c'] })]);
    await untilHeld(holding, 6);
    holding.release();
    const [a, b] = await builds;
    assert.deepEqual([a, b].map(data => data.pullRequests.find(pr => pr.id === 3)).map(pr => [pr.commitsAhead, pr.commitsBehind]), [[null, 3], [null, 3]]);
    assert.equal(commitsUrls(requests).filter(url => url.includes('include=feat-3')).length, 1);
    await buildProjectData('A', projectA);
    assert.equal(commitsUrls(requests).filter(url => url.includes('include=feat-3')).length, 2);
});

test('a rate-limit pause in a count in flight ends every build awaiting it, and leaves no rejection unhandled', async () => {
    const unhandled = [];
    const onUnhandled = reason => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
        const holding = holdingCommits(fakeAtlassian({
            pullRequests: { 'repo-a': [[pullRequest(1, { repo: 'repo-a' })]], 'repo-b': [[pullRequest(2, { repo: 'repo-b' })]], 'repo-c': [[pullRequest(3, { repo: 'repo-c' })]] },
            intercept: url => {
                if (url.includes('include=feat-3')) throw new RateLimitError();
                return undefined;
            }
        }));
        const { buildProjectData, logs } = setUp(holding);
        const builds = Promise.allSettled([
            buildProjectData('A', { ...project, repositories: ['repo-a', 'repo-c'] }),
            buildProjectData('B', { ...project, repositories: ['repo-b', 'repo-c'] })
        ]);
        await untilHeld(holding, 6);
        holding.release();
        const results = await builds;
        assert.ok(results.every(result => result.status === 'rejected' && result.reason instanceof RateLimitError));
        for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(unhandled, []);
        assert.deepEqual(logs.error, []);
    } finally {
        process.off('unhandledRejection', onUnhandled);
    }
});

test('a build reads each repository through the entries given, in the project\'s order, and never changes what they hold', async () => {
    const stored = { 'repo-b': [pullRequest(7, { repo: 'repo-b' })] };
    const read = [];
    const entries = {
        repository: async (name, list) => { read.push(name); return stored[name] ?? (stored[name] = await list()); },
        boards: (jiraProject, fetchBoards) => fetchBoards()
    };
    const { buildProjectData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[pullRequest(1)], [pullRequest(2)]] }, commits: () => 1 }));
    const first = await buildProjectData('P', project, entries);
    assert.deepEqual(read, ['repo-a', 'repo-b']);
    assert.deepEqual(urlsMatching(requests, /pullrequests/), [pullRequestsUrl('repo-a'), `${pullRequestsUrl('repo-a')}&page=2`]); // repo-b came from its entry
    assert.deepEqual(first.pullRequests.map(pr => pr.id), [1, 2, 7]);
    const second = await buildProjectData('P', project, entries);
    assert.equal(urlsMatching(requests, /pullrequests/).length, 2);
    for (const pr of [...stored['repo-a'], ...stored['repo-b']]) assert.equal('commitsAhead' in pr, false); // the counts went on copies
    assert.notEqual(second.pullRequests[0], stored['repo-a'][0]);
    assert.deepEqual(second.pullRequests.map(pr => pr.commitsAhead), [1, 1, 1]);
});

test('§10 figures, Bitbucket: with SECOLLAB and OSLC open, a refresh lists 7 pages instead of 8, and the shared repository\'s counts are fetched once', async () => {
    // The cache is the module's: Jira project names no other test of this file uses
    const prs = (repo, from, count) => Array.from({ length: count }, (_, i) => pullRequest(from + i, { repo }));
    const listings = {
        'products.secollab': [prs('products.secollab', 1, 50), prs('products.secollab', 51, 50)],
        'products.secollab.client': [prs('products.secollab.client', 1, 1)],
        'products.secollab.packaging': [prs('products.secollab.packaging', 1, 1)],
        'products.web.oslc': [prs('products.web.oslc', 1, 1)],
        'products.web.common': [prs('products.web.common', 1, 1)],
        'products.oslc': [prs('products.oslc', 1, 1)]
    };
    const jiraPart = { jiraProjects: ['FIGURE_BB'], jiraRegex: /(FIGURE_BB-\d+)/gi };
    const secollab = { ...jiraPart, repositories: ['products.secollab', 'products.secollab.client', 'products.secollab.packaging', 'products.web.oslc'] };
    const oslc = { ...jiraPart, repositories: ['products.web.oslc', 'products.web.common', 'products.oslc'] };

    const today = setUp(fakeAtlassian({ pullRequests: listings })); // no entries: every listing at every build
    await today.buildProjectData('SECOLLAB', secollab);
    await today.buildProjectData('OSLC', oslc);
    assert.equal(urlsMatching(today.requests, /pullrequests/).length, 8);

    const cached = setUp(fakeAtlassian({ pullRequests: listings }));
    await getCachedProjectData('FIGURE_SECOLLAB', entries => cached.buildProjectData('FIGURE_SECOLLAB', secollab, entries));
    assert.equal(commitsUrls(cached.requests).length, 206); // 103 pull requests, two counts each
    await getCachedProjectData('FIGURE_OSLC', entries => cached.buildProjectData('FIGURE_OSLC', oslc, entries));
    assert.equal(urlsMatching(cached.requests, /pullrequests/).length, 7);
    assert.equal(urlsMatching(cached.requests, /\/products\.web\.oslc\/pullrequests/).length, 1);
    assert.equal(commitsUrls(cached.requests).length, 210); // products.web.common's and products.oslc's only
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/project-data.test.mjs`
Expected: FAIL in the new and changed tests: the two log lines, `commitsUrls(...).length` 8 instead of 6 (per project), 12 instead of 10 (no sharing), the entries not read (`read` empty), the figure test's 8 instead of 7. Two pass already and pin the rules through the change: `a repository's known counts are replaced…` (per project today, the same outcome) and `a rate-limit pause in a count in flight…` (today each build fails on its own request).

- [x] **Step 3: Implement in `project-data.mjs`**

- `fetchPullRequests(url, pullRequests)` returns the number of pages it read.
- `listRepositoryPullRequests(repoName)` (internal): today's listing URL (`fetchPullRequestsWithIssues`), every page, then `log.access('Retrieved <n> pull requests for repository: <repo>')` (moved from the loop) and `log.performance('Repository <repo>: <n> pull requests, <pages> pages - Duration: <ms>ms')`; returns the array.
- `fetchPullRequestsWithIssues(projectName, projectConfig, gaps, entries)`: `for` each repository in `projectConfig.repositories`, in order, `await entries.repository(repoName, () => listRepositoryPullRequests(repoName))` (Decision 4), joined into a new array. Nothing pushes into or sorts an entry's array.
- Factory state replaces `commitCountsByProject`:
  - `commitCountsByRepository: Map<destinationRepository, Map<key, { commitsAhead, commitsBehind }>>`;
  - `countsInFlight: Map<key, Promise<{ commitsAhead, commitsBehind }>>`.
- `addCommitCounts(projectName, pullRequests)`, per pull request (its repository: `pr.destination.repository.name`; its key as in Global Constraints, `null` without both hashes):
  1. known in the repository's memory → those counts ("kept");
  2. else the key in `countsInFlight` → await it ("shared"): its nulls and its rejection are this build's too, nothing sent again;
  3. else fetch the pair through the limiter as today ("fetched"); with a key, register the promise in `countsInFlight` **before** awaiting it and delete it in a `try { … } finally { countsInFlight.delete(key) }` inside the async function that fetches, never with `promise.finally(...)`: that would leave a second, unhandled rejected promise, and Node ends the server on an unhandled rejection. Counts with no null go into the repository's memory at once (a build ended by a pause keeps them, as today), inside that fetching function, before its `finally`: stored by the caller after its `await`, a build starting its counts between the `finally` and the caller would find the key neither in flight nor known, and send the pair again.
  4. the result is a copy, `{ ...pr, ...counts }`; counts with no null are noted per repository for the replacement.

  Once every count is in, each destination repository of the build's pull requests gets its memory replaced by the counts noted for it (the other repositories keep theirs: those absent from the build, and one left with no open pull request, whose last counts stay until a restart: few, and keyed by commits, so never wrong), and one performance line is logged: `Commit counts for project <name> - <repo>: <f> fetched, <s> shared, <k> kept; <repo>: …`, repositories in their first-seen order.
- `buildProjectData(projectName, projectConfig, entries = uncachedEntries)` passes `entries` to `fetchPullRequestsWithIssues` (Task 3 passes it to the sprints too). Its JSDoc names `entries` and the rule (counts fetched only when a commit moved, whichever project showed the pull request last).
- Header comment: the build reads a repository's pull requests and a Jira project's boards through the entries the cache passes, shared by every project that lists them; the commit counts are remembered per repository.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/project-data.test.mjs`
Expected: PASS, every test (the earlier commit-count tests unchanged: `a failed count is fetched again…`, `a build ended by a rate-limit pause keeps the counts…`, `no more commit requests at once than the limit`).

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS.

```bash
git add project-data.mjs test/project-data.test.mjs
git commit -m "feat: the build reads each repository through its entry, commit counts per repository, shared in flight (#158)"
```

---

### Task 3: Boards through their entry, the sprint field, one grouped sprint search (`project-data.mjs`)

**Files:**
- Modify: `project-data.mjs` (`fetchJiraSprints`, `fetchSprintIssues`, the factory's state, the header comment)
- Test: `test/project-data.test.mjs`

**Interfaces:**
- Consumes: `Entries` (Task 1), `buildProjectData(…, entries)` (Task 2).
- Produces:
  - `fetchJiraSprints(jiraProjects, gaps = new Set(), entries = uncachedEntries)`: the boards of each Jira project through `entries.boards(project, fetchBoards)`, where `fetchBoards` answers `{ id, name }[]` (Decision 9); the active sprints of each board at each call, as today.
  - `fetchSprintIssues(sprints, jiraProjects, gaps = new Set())`: same signature and result; one grouped search when the sprint field is known, one search per sprint otherwise.

- [x] **Step 1: Update the fake and write the failing tests**

In `fakeAtlassian` (`test/project-data.test.mjs`): a new option `fields = [sprintFieldDefinition]` (documented in the fake's comment: the answer of `/rest/api/3/field`), where, next to the fake:

```js
const sprintFieldId = 'customfield_10020';
const sprintFieldDefinition = { id: sprintFieldId, name: 'Sprint', custom: true, schema: { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint', customId: 10020 } };
```

and two answers in `fetch`, before the `throw` (the second inside the `/rest/api/3/search/jql` branch, next to `sprint = `):

```js
        if (pathname === '/rest/api/3/field') return json(fields);
```
```js
            if ((match = jql.match(/^sprint in \(([^)]*)\) /))) {
                // The issues of the sprints searched, once each, in the sprints' order; each issue's
                // sprint field lists every sprint of `sprintIssues` holding it, a closed one included
                const keys = [...new Set(keysOf(match[1]).flatMap(id => sprintIssues[id] ?? []))];
                const sprintsOf = key => Object.keys(sprintIssues).filter(id => sprintIssues[id].includes(key)).map(id => ({ id: Number(id), name: `Sprint ${id}`, state: 'active' }));
                return json(page(keys, searchParams, key => ({ key, fields: { [sprintFieldId]: sprintsOf(key) } })));
            }
```

Change three existing tests:
- `a rate-limit pause ends the build from a fetcher…`: `'sprint issues': url => url.includes('sprint%20in%20')`, and a new entry `'sprint field': url => url.endsWith('/rest/api/3/field')`.
- Replace `the active sprints of every scrum board of each Jira project, once each, and their issues 100 at a time` with the first test below.
- `a Jira failure: the sprints of a project are skipped…`: the intercept fails `url.includes('sprint%20in%20') && url.includes('nextPageToken')`, and the second error line reads `'Error fetching the issues of sprints 9: Request failed with status code 502'` (the other assertions stay).

Add:

```js
test('the active sprints of every scrum board of each Jira project, once each, and their issues from one search, 100 at a time, each issue in the active sprints its field lists', async () => {
    const shared = { id: 7, name: 'Sprint 7', state: 'active' };
    const { buildProjectData, requests, logs } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }, { id: 2, name: 'Board 2' }], OTHER: [{ id: 3, name: 'Board 3' }] },
        sprints: { 1: [shared, { id: 8, name: 'Sprint 8' }], 2: [shared], 3: [{ id: 9, name: 'Sprint 9' }] },
        // PROJ-3 is in sprints 7 and 8; PROJ-4 was in sprint 99, closed; sprint 9 has no issue
        sprintIssues: { 7: Array.from({ length: 150 }, (_, i) => `PROJ-${i}`), 8: ['OTHER-1', 'PROJ-3'], 99: ['PROJ-4'] }
    }));
    const data = await buildProjectData('P', project);
    assert.deepEqual(urlsMatching(requests, /agile/), [
        `${jira}/rest/agile/1.0/board?projectKeyOrId=PROJ&type=scrum`,
        `${jira}/rest/agile/1.0/board/1/sprint?state=active`,
        `${jira}/rest/agile/1.0/board/2/sprint?state=active`,
        `${jira}/rest/agile/1.0/board?projectKeyOrId=OTHER&type=scrum`,
        `${jira}/rest/agile/1.0/board/3/sprint?state=active`
    ]);
    assert.deepEqual(data.sprints, [{ id: 7, name: 'Sprint 7' }, { id: 8, name: 'Sprint 8' }, { id: 9, name: 'Sprint 9' }]);
    assert.deepEqual(urlsMatching(requests, /\/rest\/api\/3\/field$/), [`${jira}/rest/api/3/field`]);
    const params = url => ['jql', 'fields', 'nextPageToken', 'maxResults'].map(name => new URL(url).searchParams.get(name));
    assert.deepEqual(urlsMatching(requests, /sprint%20in%20/).map(params), [
        ['sprint in (7,8,9) AND project in (PROJ,OTHER)', 'key,customfield_10020', null, '100'],
        ['sprint in (7,8,9) AND project in (PROJ,OTHER)', 'key,customfield_10020', 'page-100', '100'] // 151 issues, PROJ-3 once
    ]);
    assert.equal(urlsMatching(requests, /sprint%20%3D/).length, 0);
    assert.deepEqual(data.sprintIssues[7], Array.from({ length: 150 }, (_, i) => `PROJ-${i}`)); // every page, in order
    assert.deepEqual(data.sprintIssues[8], ['PROJ-3', 'OTHER-1']); // the search's order
    assert.deepEqual(data.sprintIssues[9], []);
    assert.deepEqual(Object.keys(data.sprintIssues), ['7', '8', '9']); // no entry for the closed sprint 99
    assert.ok(logs.access.includes('Retrieved a total of 150 issues for sprint 7'));
});

test('the sprint field is looked up once, at the first build with an active sprint, and shared by the builds at once', async () => {
    const { buildProjectData, requests } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-1'] }
    }));
    const lookups = () => urlsMatching(requests, /\/rest\/api\/3\/field$/).length;
    const noSprint = await buildProjectData('P', { ...project, jiraProjects: ['OTHER'] }); // no board, no sprint
    assert.deepEqual(noSprint.sprintIssues, {});
    assert.equal(lookups(), 0);
    assert.equal(urlsMatching(requests, /sprint%20(in|%3D)%20/).length, 0); // no search either
    await Promise.all([buildProjectData('P', project), buildProjectData('Q', project)]);
    await buildProjectData('P', project);
    assert.equal(lookups(), 1);
    assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 3);
});

test('a site without the sprint field: looked up once, logged once, every build searches sprint by sprint', async () => {
    const { buildProjectData, requests, logs } = setUp(fakeAtlassian({
        fields: [{ id: 'summary', name: 'Summary', custom: false, schema: { type: 'string', system: 'summary' } }],
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }, { id: 8, name: 'Sprint 8' }] }, sprintIssues: { 7: ['PROJ-1'] }
    }));
    const first = await buildProjectData('P', project);
    await buildProjectData('P', project);
    assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 1);
    assert.deepEqual(urlsMatching(requests, /sprint%20%3D/).map(jqlOf), [
        'sprint = 7 AND project in (PROJ,OTHER)', 'sprint = 8 AND project in (PROJ,OTHER)',
        'sprint = 7 AND project in (PROJ,OTHER)', 'sprint = 8 AND project in (PROJ,OTHER)'
    ]);
    assert.deepEqual(first.sprintIssues, { 7: ['PROJ-1'], 8: [] });
    assert.deepEqual(first.incomplete, []);
    assert.deepEqual(logs.error, ['No sprint field (com.pyxis.greenhopper.jira:gh-sprint) among the Jira fields: one search per sprint']);
});

test('a failed lookup of the sprint field falls back to one search per sprint for that build, no gap, and is tried again at the next build', async () => {
    let failures = 1;
    const { buildProjectData, requests, logs } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-1'] },
        intercept: url => (url.endsWith('/rest/api/3/field') && failures-- > 0 ? new Response('', { status: 503 }) : undefined)
    }));
    const first = await buildProjectData('P', project);
    assert.deepEqual(first.sprintIssues, { 7: ['PROJ-1'] });
    assert.deepEqual(first.incomplete, []);
    assert.deepEqual(logs.error, ['Error looking up the sprint field: Request failed with status code 503']);
    assert.equal(urlsMatching(requests, /sprint%20%3D/).length, 1);
    const second = await buildProjectData('P', project);
    assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 2);
    assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 1);
    assert.equal(second.dataHash, first.dataHash); // the same data either way
});

test('a sprint field whose values name none of the sprints searched is dropped until a restart: that build and the next search sprint by sprint', async () => {
    const { buildProjectData, requests, logs } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-1', 'PROJ-2'] },
        // The field of an older Jira: text, not objects
        intercept: url => (jqlOf(url)?.startsWith('sprint in')
            ? new Response(JSON.stringify({ issues: [{ key: 'PROJ-1', fields: { [sprintFieldId]: ['com.atlassian.greenhopper.service.sprint.Sprint@1[id=7,state=ACTIVE]'] } }], isLast: true }), { status: 200 })
            : undefined)
    }));
    const first = await buildProjectData('P', project);
    assert.deepEqual(first.sprintIssues, { 7: ['PROJ-1', 'PROJ-2'] });
    assert.deepEqual(first.incomplete, []);
    await buildProjectData('P', project);
    assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 1);
    assert.equal(urlsMatching(requests, /sprint%20%3D/).length, 2);
    assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 1);
    assert.deepEqual(logs.error, ['The sprint field customfield_10020 lists none of the sprints searched for PROJ-1: one search per sprint until a restart']);
});

test('the boards of a Jira project are read through their entry, as { id, name }: an entry already read sends no boards request', async () => {
    const stored = {};
    const entries = {
        repository: (name, list) => list(),
        boards: async (jiraProject, fetchBoards) => stored[jiraProject] ?? (stored[jiraProject] = await fetchBoards())
    };
    const { buildProjectData, requests } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1', type: 'scrum', self: 'https://example.test/board/1' }] },
        sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }
    }));
    await buildProjectData('P', project, entries);
    assert.deepEqual(stored, { PROJ: [{ id: 1, name: 'Board 1' }], OTHER: [] });
    await buildProjectData('P', project, entries);
    assert.equal(urlsMatching(requests, /board\?projectKeyOrId/).length, 2); // PROJ and OTHER, once each
    assert.equal(urlsMatching(requests, /board\/1\/sprint/).length, 2); // the active sprints at each build
});

test('§10 figures, Jira: a SECOLLAB build sends 4 grouped searches for 367 sprint issues (7 sprint by sprint), the boards once an hour, the sprint field once', async () => {
    // The cache is the module's: no other test of this file reads these Jira projects through it
    const counts = { 100: 3, 5240: 100, 5241: 61, 2731: 100, 5341: 7, 5308: 96, 5307: 0 }; // fixtures/generate.mjs, SECOLLAB
    const sprintIssues = Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, Array.from({ length: count }, (_, i) => `SECOLLAB-${Number(id) * 1000 + i}`)]));
    const boards = { SECOLLAB: [{ id: 11, name: 'SECollab' }], PRDOSLC: [{ id: 12, name: 'OSLCATL' }], WEBCMN: [{ id: 13, name: 'Foundation' }] };
    const sprint = id => ({ id, name: `Sprint ${id}` });
    const sprints = { 11: [5240, 5241, 2731].map(sprint), 12: [5341, 5308, 5307].map(sprint), 13: [100].map(sprint) };
    const secollab = { repositories: [], jiraProjects: ['SECOLLAB', 'PRDOSLC', 'WEBCMN'], jiraRegex: /(SECOLLAB-\d+|PRDOSLC-\d+|WEBOSLC-\d+|WEBCMN-\d+)/gi };
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    try {
        const { buildProjectData, requests } = setUp(fakeAtlassian({ boards, sprints, sprintIssues }));
        const build = () => getCachedProjectData('FIGURE_JIRA', entries => buildProjectData('FIGURE_JIRA', secollab, entries));
        const first = await build();
        mock.timers.tick(121 * 1000); // the project entry expired, the boards entries kept
        await build();
        assert.equal(urlsMatching(requests, /board\?projectKeyOrId/).length, 3); // at the first build only
        assert.equal(urlsMatching(requests, /\/sprint\?state=active/).length, 6); // each board, at each build
        assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 8); // 4 per build
        assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 1);
        assert.equal(Object.values(first.sprintIssues).flat().length, 367);

        const perSprint = setUp(fakeAtlassian({ boards, sprints, sprintIssues, fields: [] })); // today's way
        await perSprint.buildProjectData('FIGURE_JIRA', secollab);
        assert.equal(urlsMatching(perSprint.requests, /sprint%20%3D/).length, 7);
    } finally {
        mock.timers.reset();
    }
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test test/project-data.test.mjs`
Expected: FAIL in the grouped-search, lookup, fallback, boards-entry and figure tests (searches `sprint = …`, no `/rest/api/3/field` request, `stored` empty, 21 sprint searches instead of 8), and in the three changed tests.

- [x] **Step 3: Implement in `project-data.mjs`**

- `fetchJiraSprints(jiraProjects, gaps, entries)`: the boards request moves into a `fetchBoards(project)` passed to `entries.boards(project, …)`, which keeps today's performance line and answers `(boardsData.values || []).map(({ id, name }) => ({ id, name }))`; a failure is caught around `entries.boards(…)` exactly as today (rethrow a pause, error line, `sprints` gap, next project). `fetchSprintsWithIssues` and `buildProjectData` pass `entries` down.
- The sprint field, factory state: its id once known (`undefined` not known yet or the last lookup failed; `null` none usable until a restart) and the lookup in flight. `sprintField()`:
  - known → it;
  - else share the lookup in flight, or start one: `jiraJson('https://<site>.atlassian.net/rest/api/3/field')`, the first field whose `schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint'`; not found → `null` kept, `log.error('No sprint field (com.pyxis.greenhopper.jira:gh-sprint) among the Jira fields: one search per sprint')`; a failure → `rethrowRateLimit`, then `log.error('Error looking up the sprint field: <message>')` and `null` for the builds sharing that lookup, nothing kept (the next build looks up again). The log lines are written by the lookup, once, not by each build sharing it; the lookup in flight is forgotten when it settles.
- `fetchSprintIssues(sprints, jiraProjects, gaps)`:
  - no sprint → `{}`, no lookup, no search;
  - a field → the grouped search below; it answers `null` when the field turned out unreadable;
  - otherwise, or on `null`, today's loop, one search per sprint (keep it as a function of its own).
- The grouped search: `sprintIssues` starts with every sprint's id → `[]`, in the sprints' order. JQL `sprint in (<ids, the sprints' order>) AND project in (<jiraProjects>)`, `searchIssuePages(jql, \`key,${field}\`)` (100 a page). Each issue goes, once, to each sprint of `sprints` whose id its field lists (`Number(value.id)` against `Number(sprint.id)`; a value that is not an array counts as none). An issue that lists none of them: `sprintField` becomes `null` until a restart, `log.error('The sprint field <id> lists none of the sprints searched for <key>: one search per sprint until a restart')`, answer `null`. A failed page: `rethrowRateLimit`, `log.error('Error fetching the issues of sprints <ids, comma-separated>: <message>')`, the `sprints` gap, the pages read kept. One performance line per page, `Fetched <n> issues of sprints <ids> (<total> so far[, more to come]) - Duration: <ms>ms`, and at the end today's access line per sprint, `Retrieved a total of <n> issues for sprint <id>`.
- Header comment: a Jira project's boards are read through their entry (kept one hour by the cache), the active sprints at each build, their issues in one search when the sprint field is known.

- [x] **Step 4: Run the tests to see them pass**

Run: `node --test test/project-data.test.mjs`
Expected: PASS, every test.

- [x] **Step 5: Run the suite and commit**

Run: `npm test`
Expected: PASS.

```bash
git add project-data.mjs test/project-data.test.mjs
git commit -m "feat: boards kept an hour, the issues of the active sprints in one search (#158)"
```

---

### Task 4: The wiring, the statistics route, the documents

**Files:**
- Modify: `index.mjs` (CRLF), `test/server.test.mjs`, `README.md`, `PRD.md`, `CLAUDE.md`, the spec (§6.2, §6.9: "Changed on 2026-12-05 (plan)" passages, done at the plan stage: check they are there)

**Interfaces:**
- Consumes: `getCachedProjectData(name, entries => …)`, `getCacheStats()` (Task 1); `projectData.buildProjectData(projectName, projectConfig, entries)` (Task 2).

- [x] **Step 1: Write the failing test**

In `test/server.test.mjs`, the test reading `/api/cache/stats` (the key list already has `entries`, Task 1) gains:

```js
    assert.equal(stats.entries.length, stats.keys);
    const keys = stats.entries.map(entry => entry.key);
    assert.ok(keys.includes('project_SECOLLAB') && keys.includes('projects_list'), keys.join(', '));
    for (const entry of stats.entries) assert.ok(entry.expiresAt === null || !Number.isNaN(Date.parse(entry.expiresAt)), entry.key);
```

- [x] **Step 2: Run it**

Run: `node --test test/server.test.mjs`
Expected: PASS already (Task 1 made the route list the entries; fixture mode has project entries only, Decision 1). The test pins the route; nothing to see fail.

- [x] **Step 3: Wire `index.mjs`**

- The local `buildProjectData(projectName, entries)` passes `entries` to `projectData.buildProjectData(projectName, projectConfig, entries)`; the fixture branch ignores them.
- Both `getCachedProjectData` calls (the pull-requests route and the SYNC route) pass `entries => buildProjectData(projectName, entries)`.

Run: `grep -c $'\r$' index.mjs; wc -l < index.mjs; git diff --stat index.mjs`
Expected: the two numbers equal; about 4 lines changed.

- [x] **Step 4: Write the documents**

- README.md, Features: the "Pseudo-cache" bullet and its three sub-bullets become

  ```markdown
  * Fewer Atlassian requests: the server keeps what it fetched
      * The open pull requests of a repository are kept 2 minutes and shared by every project that lists it: with SECOLLAB and OSLC open, `products.web.oslc` is listed once; a project's data is never kept longer than the pull requests it was built from
      * The commit counts of a pull request (ahead and behind) are fetched only when its source or destination commit moves, whichever project showed it last; two projects loading at once fetch them once
      * A Jira project's scrum boards are kept an hour; the issues of all the active sprints come from one search
  ```
- PRD.md, §7.4 "Caching Strategy":
  - "Cache TTLs": the project-data line becomes `Project data: 120 seconds (30 with ` + "`incomplete`" + `), never past the first expiry of the repository entries it read, never under 30 seconds`; two lines follow it: `A repository's open pull requests: 120 seconds, one entry shared by every project listing the repository` and `A Jira project's scrum boards: 1 hour`.
  - "Shared Builds": the list in parentheses becomes `(project data, a repository's open pull requests, a Jira project's boards, SYNC statuses, projects list)`, and the line ends `; a commit count being fetched is awaited by the other builds that need it, never fetched twice`.
  - "Hash-Based Change Detection": `(remembered per project from its last build)` becomes `(remembered per repository from the last build that showed the pull request)`.
- PRD.md, F8.5 becomes `Sprints are fetched with the project data; a Jira project's boards are kept one hour, the active sprints read at each build, and their issues fetched in one search (one search per sprint when the sprint field cannot be read)`.
- PRD.md, §7.5, the description of the `/api/cache/stats` row becomes ``Cache statistics: node-cache's counters and `entries`, each key with its expiry (`expiresAt`, `null` when it never expires)``.
- CLAUDE.md, "Where things are": the `cache.mjs` line's description becomes `node-cache wrapper: TTLs, builds in flight shared per key, TTLs raised during a pause, the repository and boards entries a build reads, the project entry capped by them`. "Debug performance": after `/api/cache/stats` add `(its entries: each key and its expiry)`, and after `performance.log` add `(a line per repository listed, one per build for its commit counts)`.
- No changelog entry, no version (Decision 8).

- [x] **Step 5: Run the suite, measure, commit**

Run: `npm test`
Expected: PASS, 496 tests (479 + 17: 5 in Task 1, 6 in Task 2, 6 in Task 3), 2 of them skipped where a shell is missing; record the figures in the Status.

Run the filter-pass measurement as "Baseline" says (fixture server on 3100 or 3101, never 3000).
Expected: the medians within ±0.2 ms of the baseline (no page file changed).

```bash
git add index.mjs test/server.test.mjs README.md PRD.md CLAUDE.md
git commit -m "feat: the routes read through the cache entries; /api/cache/stats lists them; documents (#158)"
```

---

## Owner check: the grouped sprint search against the real Jira

Not a build task: it reads `config.js`, so the owner runs it (relay.md "Only the owner"). It gates the merge of PR 1, not the build (Decision 10). It needs no code of this PR and can run any time, from the main checkout, which has `config.js`.

It sends about 20 read-only Jira GET requests (one field list, the boards of SECOLLAB's three Jira projects, their active sprints, one search per sprint, the grouped search) and no Bitbucket request.

```bash
cd /Users/frej/Sites/pr-tree && node --input-type=module <<'EOF'
const base = new URL(`file://${process.cwd()}/`);
const { default: config } = await import(new URL('config.js', base));
const { default: projects } = await import(new URL('projects.js', base));
const site = `https://${config.jira.siteName}.atlassian.net`;
const authorization = `Basic ${Buffer.from(`${config.jira.username}:${config.jira.apiKey}`).toString('base64')}`;
let requests = 0;
async function get(path) {
    requests++;
    const response = await fetch(site + path, { headers: { Authorization: authorization, Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${response.status} on ${path.slice(0, 100)}`);
    return response.json();
}
const jiraProjects = projects.SECOLLAB.jiraProjects;
const field = (await get('/rest/api/3/field')).find(candidate => candidate.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id;
console.log(`sprint field: ${field ?? 'NOT FOUND'}`);
const sprints = new Map();
for (const project of jiraProjects) {
    for (const board of (await get(`/rest/agile/1.0/board?projectKeyOrId=${project}&type=scrum`)).values ?? []) {
        for (const sprint of (await get(`/rest/agile/1.0/board/${board.id}/sprint?state=active`)).values ?? []) sprints.set(sprint.id, sprint.name);
    }
}
async function search(jql) {
    const issues = [];
    let token = null, pages = 0;
    do {
        const data = await get(`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=key${field ? `,${field}` : ''}&maxResults=100${token ? `&nextPageToken=${encodeURIComponent(token)}` : ''}`);
        pages++;
        issues.push(...data.issues);
        token = data.isLast === false && data.nextPageToken ? data.nextPageToken : null;
    } while (token);
    return { issues, pages };
}
const inProjects = `project in (${jiraProjects.join(',')})`;
let oneByOne = 0;
const perSprint = new Map();
for (const id of sprints.keys()) {
    const { issues, pages } = await search(`sprint = ${id} AND ${inProjects}`);
    oneByOne += pages;
    perSprint.set(id, issues.map(issue => issue.key).sort());
}
const grouped = new Map([...sprints.keys()].map(id => [id, []]));
const { issues, pages } = field && sprints.size ? await search(`sprint in (${[...sprints.keys()].join(',')}) AND ${inProjects}`) : { issues: [], pages: 0 };
console.log(`a sprint field value: ${JSON.stringify(issues[0]?.fields?.[field])?.slice(0, 200)}`);
let unreadable = 0;
for (const issue of issues) {
    const value = issue.fields?.[field];
    const listed = (Array.isArray(value) ? value : []).map(sprint => Number(sprint?.id)).filter(id => grouped.has(id));
    if (listed.length === 0) unreadable++;
    for (const id of new Set(listed)) grouped.get(id).push(issue.key);
}
let same = Boolean(field) && unreadable === 0;
for (const [id, name] of sprints) {
    const one = perSprint.get(id), all = grouped.get(id).sort();
    const equal = one.length === all.length && one.every((key, i) => key === all[i]);
    same &&= equal;
    console.log(`sprint ${id} ${name}: ${one.length} issues one by one, ${all.length} grouped, ${equal ? 'same' : 'DIFFERENT'}`);
}
console.log(`searches: ${oneByOne} one per sprint, ${pages} grouped; issues listing no searched sprint: ${unreadable}; ${requests} Jira requests in all`);
console.log(same ? 'RESULT: the grouped search matches' : 'RESULT: MISMATCH');
EOF
```

What it prints: the sprint field's id, one sprint field value (a list of objects with `id`, `name`, `state`), one line per active sprint with its count both ways, the search counts, then the result.

**Confirms the design:** `sprint field: customfield_…`, every sprint `same`, `issues listing no searched sprint: 0`, fewer grouped searches than one per sprint, `RESULT: the grouped search matches`. Tell the session (or tick it in the dashboard): PR 1 can merge.

**If not:**
- `sprint field: NOT FOUND`: nothing breaks (the build searches sprint by sprint, one error line at start); PR 1 merges without the sprint saving. Paste the output in PR 1's conversation so the field can be found another way.
- `issues listing no searched sprint` above 0 (the value printed is text, or ids of another form): nothing breaks either (Decision 3: the build falls back and logs it); paste the output; a follow-up reads that form.
- A sprint `DIFFERENT` with 0 unreadable: the grouped search answers otherwise than the searches per sprint. Don't merge PR 1; paste the output; the fix is to drop the grouping (`fetchSprintIssues` always one search per sprint), keeping the boards entry and the repository entries.

---

## Status

Updated 2026-12-05 (stage 6: PR review).

**Done**
- Plan written; baseline measured on 903ccc5 (see "Baseline").
- Rehearsed in a throwaway clone of 903ccc5, Tasks 1 to 4 carried out from this plan's words (tests first; the documents of Task 4 not written): every test failed first as the Steps say, then `npm test` gave 496 tests, 494 pass, 2 skipped, 0 fail; `cache.mjs` and `index.mjs` kept CRLF (171 and 316 lines). The owner check's script ran offline against a fake Jira (a dummy `config.js`, `fetch` replaced by a preload): `RESULT: the grouped search matches`. Corrected after it: two Task 2 tests pass before the change (said in Step 2), the expected test count, where the first test's log assertions go, the documents' wording laid out as blocks, the measurement snippet. The clone is deleted.
- Spec §6.2, §6.9 and a new §12 carry the plan's changes ("Changed on 2026-12-05 (plan)").
- Plan review (stage 4, a fresh session): Tasks 1 to 4 carried out from this plan's words in a throwaway clone of 1858586 (tests first, the code written from the Steps' prose): each Step 2 failed as written (6 failures in Task 1, 6 in Task 2 with the two said to pass, 9 in Task 3), then `npm test` 496 tests, 494 pass, 2 skipped, 0 fail; `cache.mjs` 171 lines and `index.mjs` 316, CRLF kept, `index.mjs` 4 lines changed; the new tests stable over six runs; the unhandled-rejection test fails when the in-flight entry is dropped with `promise.finally(...)` (checked by that mutation); Task 4's document anchors all present (README "Pseudo-cache", PRD §7.4, F8.5, §7.5, CLAUDE.md). Three minor findings, all wording, fixed: the TTL cap is the earliest expiry among the entries read (Architecture, Global Constraints), the counts stored in the memory inside the fetching function (Task 2), the repositories whose memory a build replaces (Task 2). Decision 3 kept, Decision 4 kept for PR 1, no split. The clone is deleted.
- Build method named for stage 5 by the plan review (stage 5 carries it out): native (superpowers:executing-plans), because the four tasks run in sequence, each consuming the previous one's interface, and the review carried all four out in one context with every expectation met.
- Scoped re-review of these changes (a fresh Sonnet subagent): no important finding, three minor ones, all fixed: the Task 1 test's title now says "the first of the repository entries it read to expire", the build method is stated as named for stage 5, and a repository left with no open pull request keeps its counts until a restart.
- Build (stage 5, native, executing-plans), tests copied from this plan, each Step 2 failing as written before its Step 3:
  - Task 1 (fe196d5): repository and boards entries, the project entry's cap and floor, `/api/cache/stats` `entries`. 6 failures first; `cache.mjs` 180 lines, CRLF, no final newline (171 in the review's run: more comments, and a named `defaultTtl` the constructor uses).
  - Task 2 (5b06050): the repositories read through their entries, the counts per destination repository, the counts in flight shared. 6 failures first, the two named tests passing before.
  - Task 3 (2e14d62): the boards through their entry, the sprint field looked up lazily, one grouped search, the fallbacks. 9 failures first.
  - Task 4 (the commit carrying this Status): `index.mjs` passes the entries (316 lines, CRLF, 4 lines changed), the stats route test, README, PRD §7.4, F8.5, §7.5, CLAUDE.md; the spec's "Changed on 2026-12-05 (plan)" passages checked present (§6.2, §6.9, §12).
- Figures against the baseline: `npm test` 496 tests, 494 pass, 2 skipped, 0 fail (baseline 479, 477, 2, 0; +17 as planned). Filter pass (fixture server on 3101, SECOLLAB, 112 rows, headless Chrome over CDP, 40 clicks, three runs): participants median 0.80, 0.80, 0.70 ms (baseline 0.80), sprint 0.60 ×3 (0.70), fix version 0.60 ×3 (0.70): within ±0.2 ms. `/api/cache/stats` on the fixture server lists `project_SECOLLAB` and `projects_list` with their expiries.
- Departures from this plan (ledger `Ruling:` lines): a fetched count enters the memory through the repository's current map, looked up when the count lands (a build replacing that memory meanwhile would otherwise lose it); a build without pull requests logs `Commit counts for project <name> - no pull request` (the format had no case for it); no final whole-branch reviewer in the build, the PR review (stage 6) being the independent read.
- PR review (stage 6, a fresh session, unattended), against the spec and this plan:
  - Review Focus checked by mutation in a throwaway clone of b635cfc, each mutation alone against `test/cache.test.mjs` and `test/project-data.test.mjs`: 16 mutations, all caught. Count in flight: dropped by `.finally()` on its promise, sharing off, a sharer swallowing the rejection. Project entry: no 30 s floor, capped by the entry read first. Grouped search: the first listed sprint only, closed sprints included. Sprint field: an unreadable one skipping the issue, a failed lookup kept, no field leaving the sprints empty, a pause swallowed in the lookup or the search. Repository and boards entries: a failed listing kept, the listing not shared, a failed boards request kept. Statistics: the counters read before the purge.
  - Also checked and sound: nothing downstream mutates a shared entry (project-assembly.mjs, sync-statuses.mjs, index.mjs); the TTL never 0 (node-cache's "forever"); the pause raises project and repository entries alike; Bitbucket requests never above today; the order of `sprintIssues` read only by the hash; the grouped search equal to the per-sprint searches by design; the three build departures.
  - Findings: 0 critical, 1 important, 3 minor, all fixed. 1 (important): the per-sprint search, now the fallback, had lost the tests of its paging, its failed-page gap and its rate-limit rethrow (three mutations survived); one test added, failing first against each (7efaca1). 2: README said a project's data is never kept longer than its pull requests, false with the 30 s floor. 3: PRD §7.5's row for `/api/pull-requests/:project` without the cap. 4: a stale server test title and a JSDoc wrap (2 to 4: bb18f57).
  - Scoped re-review of 7efaca1 and bb18f57 (a fresh Sonnet subagent): no finding.
  - Figures: `npm test` 497 tests, 495 pass, 2 skipped, 0 fail (496 at the build, +1 test). No page file and no response changed: the filter pass stands as measured at the build.

**Remains**
- The owner's Jira check (above), before PR 1 merges.
- The merge of #161 (the owner's).
- ~~The changelog line and the version, at the release that ships PR 1 (Decision 8).~~ Released in 4.0.0 (2026-12-26).

**Open minors (not planned)**
- None.

**By design**
- Fixture mode reads no entry (the generator builds whole projects): `/api/cache/stats` lists project entries only there; the repository entries are checked through the tests' fakes (Decision 1).
