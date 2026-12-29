# A Pull Request From a Deleted Fork (Null Source Repository)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Topic #170, PR 1a (`Fixes #173`): a pull request whose `source.repository` is null is shown under its destination repository, without commit counts, SYNC status, fetch command nor Sourcetree link, and the other pull requests of the selection are unaffected.

**Architecture:** The server skips such a pull request where it would read Bitbucket in the source repository (commit counts, SYNC). In the tree, two small functions of `app-render.js` answer the two questions the render asks of a source: which repository's block the row goes in (`treeRepository`) and which branch can carry a stack (`stackBranch`). One fixture pull request is turned into the case.

**Tech Stack:** Node.js 20.11+ ES modules, `node:test`; vanilla ES modules in `public/`. No new dependency.

**Spec:** issue #173 is the statement; it has no spec. Around it, `docs/superpowers/specs/2026-12-29-user-setup-design.md`: §5.1, §5.4 (such a pull request counts as a fork), Rulings 12 and 19.

**Baseline** (7546efa; only documents changed since): `npm test` 633 tests, 631 pass, 0 fail, 2 skipped (shells not installed).

## Global Constraints

- The shape handled, as Bitbucket was reported to answer it: `source: { branch: { name }, commit: null, repository: null }`. `source.branch` keeps its name.
- A live fork (a `source.repository` that is there) renders, counts and SYNC-checks exactly as today: that is #127.
- No change to a SYNC decision or to a stored key: `conflictRuleVersion` stays (pitfall 7).
- No version bump, no changelog entry (the owner releases): the text waits in the user-setup spec.
- Commits `type: description (#173)`, ending with the `Co-Authored-By:` line of the session's attribution reminder; files added by name; one git command per Bash call.
- Never port 3000: checks on `PORT=3101 node index.mjs --fixtures`, stopped by its pid.

## Review Focus

- A fork's pull request from its own `master` to `master`, the commonest kind: the root branch and every other pull request on it stay in the tree, and nothing recurses. Test in Task 2, with a branch loop named like the fork's branch too.
- A branch of the repository with the same name as the deleted fork's branch: what targets it is not stacked on the fork's pull request. Test in Task 2.
- Such a pull request the most recent of its root branch: the header's link and collapse key are the destination's. Test in Task 2.
- `repository` null with a commit, and `commit` null with a repository. Tests in Tasks 1 and 2.
- The "Not checked" SYNC filter finds the row, "SYNC required" and "SYNC ok" do not. Test in Task 2.

## Every reader of the source

| Reader | With a null repository | Task |
|---|---|---|
| project-data.mjs `addCommitCounts` | throws: the selection fails | 1 |
| sync-statuses.mjs `computeSyncStatuses` | throws: the load fails | 1 |
| app-render.js `pullRequestsByRepository`, root branch key, `getBranchUrl` | throw: no tree | 2 |
| app-render.js `findRootBranches`, `pullRequestsInTree`, `calculateTotalPullRequests`, `calculateDescendants`, `renderPullRequest` (stack) | take the fork's branch for one of the repository's | 2 |
| app-render.js `renderPullRequest` (SYNC counter) | a `!` badge, "Invalid spec provided" | 2 |
| app-render.js `branchActions` | no Sourcetree link already; a fetch command that cannot work | 2 |
| pull-request-status.js `syncKey`, so app-filter.js | `undefined/…`, a key no answer holds: "Not checked" | none, pinned in 2 |
| fixtures/generate.mjs `generateSyncStatuses` | skipped already, its commit being null | none |
| project-assembly.mjs `issueKeysOf`, app-filter.js search text | read the branch name only | none |
| review-comments.mjs, `pullRequestKey`, project-assembly.mjs, tree-toggle.js | read the destination | none |

## Decisions

All ruled by the plan review (2026-12-29, unattended): each as recommended, 7 with one addition; the lasting ones are the spec's rulings 20 to 22. **Open** marked those that change what someone sees. 9 stays the owner's.

1. **Where the row goes (open; ruled, 20).** In its destination repository's block, for a null source only. Alternative: group every pull request by destination, which is #127's first step; taken alone it would put a live fork's `master` in the destination's stacks and hide pull requests (Decision 9), so it belongs with the rest of #127. `treeRepository` is the one place #127 will change.
2. **A deleted fork's branch carries no stack (open; ruled, 20).** It is no branch of the destination repository, whatever its name. Without this, the row shows but a fork's `master` → `master` removes the root branch `master` with everything under it.
3. **Commit counts (ruled):** no request, both counts null, so no badge. The pull request is left out of the performance line's tally, and never retried, since nothing was tried. Alternative: count in the destination by commit hash; that is #127's, and here the hash is null too.
4. **SYNC (open; ruled, 21):** no status, and no badge at all, before a load as after. Today's `!` would read as a failure. It stays under the "Not checked" filter, which means exactly that.
5. **The branch actions (open; ruled, 21):** the branch name stays copyable (`b`), the only trace of the branch on the row; the fetch command goes, since `git fetch origin <branch>` would fail, or fetch the destination's own branch of that name. `c` then does nothing, as for a name no quoting carries.
6. **`commit` null alone (ruled)** (a live repository) keeps today's behaviour: counted by branch names at each build, `!` as its badge. Not reported by Bitbucket; the tests pin that it breaks nothing.
7. **Nothing on the row says why it has fewer parts (open; ruled, 22).** A "from fork" marker is #127's. The help says it, in one line (Task 3).
8. **The fixture (ruled):** `products.web.common` #612 becomes the case, `main` → `main`. It is the most recent on its root branch and every other pull request of that repository is on `main`, so each trap above shows. Converting one keeps the volumes. The OSLC selection shows it (SECOLLAB does not hold this repository); its SYNC statuses go from 24 to 23.
9. **Not in this PR (the owner's):** a *live* fork named like its repository, pull request from `master` to `master`, hides every pull request on that `master` today (checked: 0 rows of 3). It is worse than what #127 describes, which calls itself low priority. Recommended: the owner adds it to #127.
10. **One PR (ruled),** three tasks in sequence, no split. Build method: native, since each task consumes the one before and none is large.

---

### Task 1: The server skips it

**Files:**
- Modify: `project-data.mjs` (`addCommitCounts` and its comment), `sync-statuses.mjs` (`computeSyncStatuses` and its JSDoc)
- Test: `test/project-data.test.mjs`, `test/sync-statuses.test.mjs`

**Interfaces:** Produces: in the `/api/pull-requests` answer, such a pull request has `commitsAhead: null, commitsBehind: null`; in `/api/sync-statuses`, it has no entry.

- [x] **Step 1: The failing tests.** In `test/project-data.test.mjs`, after the test "a failed count is fetched again at the next build…":

```js
test('a pull request from a deleted fork (null source repository) has no commit count and sends no request, at any build; the others keep theirs (#173)', async () => {
    const withSource = (id, source) => ({ ...pullRequest(id), source: { branch: { name: 'master' }, ...source } });
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[
            pullRequest(1),
            withSource(2, { commit: null, repository: null }),
            withSource(3, { commit: { hash: 's3' }, repository: null }),
            withSource(4, { branch: { name: 'feat-4' }, commit: null, repository: { name: 'repo-a' } }) // counted by the branch names, at each build
        ]] },
        commits: () => 3
    }));
    const oneRepository = { ...project, repositories: ['repo-a'] };
    for (const tally of ['2 fetched, 0 shared, 0 kept', '1 fetched, 0 shared, 1 kept']) {
        const data = await buildSelectionData('P', oneRepository);
        assert.deepEqual(data.pullRequests.map(pr => [pr.id, pr.commitsAhead, pr.commitsBehind]), [[1, 3, 3], [2, null, null], [3, null, null], [4, 3, 3]]);
        assert.ok(logs.performance.includes(`Commit counts for selection P - repo-a: ${tally}`), tally);
    }
    assert.equal(commitsUrls(requests).length, 6);
    assert.deepEqual(logs.error, []);
});
```

In `test/sync-statuses.test.mjs`, after "a pull request without commit hashes on a side gets no status":

```js
test('a pull request from a deleted fork (null source repository) gets no status and sends nothing; the others are computed (#173)', async () => {
    const { computeSyncStatuses, requests, logs } = setUp(fakeBitbucket());
    const withSource = source => ({ ...pullRequest(), source });
    const pullRequests = [
        withSource({ commit: null, repository: null }),
        withSource({ commit: { hash: source }, repository: null }),
        withSource({ commit: null, repository: { name: repo } }),
        pullRequest()
    ];
    assert.deepEqual(await computeSyncStatuses('PROJ', pullRequests), { [key]: { conflicts: false } });
    assert.deepEqual(requests.map(request => request.url), [diffstatUrl(source, dest)]);
    assert.equal(logs.performance.at(-1), 'Sync statuses of PROJ - 1 pull requests, 1 computed, 0 not checked, 0 partly checked');
    assert.deepEqual(logs.error, []);
});
```

- [x] **Step 2:** `node --test test/project-data.test.mjs test/sync-statuses.test.mjs`. Expected: the two new tests fail with "Cannot read properties of null (reading 'name')".
- [x] **Step 3: Implement.** In `addCommitCounts`, once the repository has its `tally` and `noted` entries (so its known counts are still replaced): without `pr.source.repository`, return the copy with both counts null. In `computeSyncStatuses`, without `pullRequest.source.repository`, return before the key is built. One sentence in each function's comment says so ("a deleted fork, #173").
- [x] **Step 4:** the same command: all pass.
- [x] **Step 5: Commit** `fix: a pull request from a deleted fork no longer breaks the selection nor the SYNC load (#173)`.

### Task 2: The row under its destination

**Files:**
- Modify: `public/app-render.js`; `public/pull-request-key.mjs` (the JSDoc of `rootBranchKey`); `public/pull-request-status.js` (the JSDoc of `syncKey`)
- Test: `test/app-render.test.mjs`, `test/app-filter.test.mjs`

**Interfaces:**
- Consumes: Task 1's null counts, which the row already draws as no badge.
- Produces, private to `app-render.js`:
  - `treeRepository(pullRequest) -> object`: the source repository, or the destination one without a source repository. Read by `pullRequestsByRepository`, the root branch key and `getBranchUrl`.
  - `stackBranch(pullRequest) -> string | null`: the source branch name, or null without a source repository. Read, instead of `source.branch.name`, by `findRootBranches`, `pullRequestsInTree`, `calculateTotalPullRequests`, `calculateDescendants` and the children of `renderPullRequest`.

- [x] **Step 1: The failing tests.** In `test/app-render.test.mjs`, the `pullRequest` helper gives the destination the same repository object as the source (its links included), and `pullRequestsInTree` joins the import from app-render.js. Then, after the test "the row shows the shortcuts of the setup…":

```js
// A deleted fork, as Bitbucket answers it: the branch name alone is left of the source (#173)
const fromDeletedFork = (id, { commit = null, ...options }) => {
    const pr = pullRequest(id, { ahead: null, ...options });
    return { ...pr, source: { branch: pr.source.branch, commit, repository: null } };
};

test('a pull request from a deleted fork is shown under its destination repository, its branch named like the root one included, the others unaffected (#173)', () => {
    const fork = fromDeletedFork(5, { source: 'main', destination: 'main', updated: '2026-09-09T10:00:00.000Z' });
    const html = renderRepositories([stacked, child, fork], {}, [], 'site');
    assert.equal(count(html, '<div class="repository">'), 1);
    assert.deepEqual(Object.keys(pullRequestClasses(html)), ['repo-one/5', 'repo-one/1', 'repo-one/2']);
    assert.deepEqual([...html.matchAll(/data-root-branch-key="([^"]*)"/g)].map(([, key]) => key), ['repo-one:main']);
    assert.ok(html.includes('<a href="https://bitbucket.org/ws/repo-one/branch/main" target="_blank" class="root-branch-link">'));
    assert.ok(html.includes('title="3 total pull requests (including all descendants)"'));
    assert.equal(count(html, '<div class="children">'), 1); // PR 2 on PR 1, nothing on the fork's
    // Alone in its repository
    const alone = renderRepositories([fork], {}, [], 'site');
    assert.ok(alone.includes('<h2 class="repository-name">repo-one</h2>') && alone.includes('data-id="repo-one/5"'));
});

test('nothing is stacked on the branch of a deleted fork: the repository\'s own branch of that name is a root branch (#173)', () => {
    const fork = fromDeletedFork(5, { source: 'feat-x', destination: 'main' });
    const other = pullRequest(6, { source: 'feat-y', destination: 'feat-x' });
    assert.deepEqual(findRootBranches([fork, other]), ['main', 'feat-x']);
    const byDestination = pullRequestsByDestination([fork, other]);
    assert.equal(calculateDescendants(fork, byDestination), 0);
    assert.equal(calculateTotalPullRequests([fork], byDestination), 1);
    const html = renderRepositories([fork, other], {}, [], 'site');
    assert.equal(count(html, 'class="pull-request '), 2);
    assert.equal(count(html, '<div class="children">'), 0);
    const related = treeRelatedPullRequests([fork, other], { 'repo-one/5': ['PROJ-1'], 'repo-one/6': ['PROJ-1'] });
    assert.deepEqual(related.get('PROJ-1').map(({ key }) => key), ['repo-one/5', 'repo-one/6']);
    // A branch loop the fork's branch is named like stays out of the tree, as without the fork
    const loop = [other, pullRequest(7, { source: 'feat-x', destination: 'feat-y' })];
    assert.deepEqual(pullRequestsInTree([fork, ...loop]).map(({ id }) => id), [5]);
    assert.deepEqual(Object.keys(pullRequestClasses(renderRepositories([fork, ...loop], {}, [], 'site'))), ['repo-one/5']);
});

test('the row of a deleted fork has no commit count, no SYNC badge, no command and no Sourcetree link: its branch name to copy (#173)', () => {
    const parts = ['commit-badge', 'conflicts-counter', 'copy-switch', 'sourcetree-link', 'copy-branch'];
    for (const git of ['cli', 'sourcetree']) {
        for (const commit of [null, { hash: 's5' }]) {
            const html = renderRepositories([fromDeletedFork(5, { source: 'feat-x', destination: 'main', commit })], {}, [], 'site', { setup: { git } });
            assert.deepEqual(parts.filter(part => html.includes(part)), ['copy-branch'], `${git} ${JSON.stringify(commit)}`);
            assert.ok(!html.includes('undefined'));
        }
    }
    // A live repository without its commit keeps its place, its counter ("!") and its command
    const noCommit = renderRepositories([{ ...stacked, source: { ...stacked.source, commit: null } }], {}, [], 'site');
    assert.ok(noCommit.includes('data-sync-key="repo-one/d1..undefined"') && noCommit.includes('copy-switch'));
});
```

In `test/app-filter.test.mjs`, after "buildFilterIndex keys each pull request like the SYNC statuses response…" (it passes already: it pins the filter):

```js
test('a pull request from a deleted fork has no SYNC status: "Not checked" keeps it, "SYNC required" and "SYNC ok" do not (#173)', () => {
    const { pullRequestsByKey } = buildFilterIndex({
        pullRequests: [{ id: 14, title: 'x', author, participants: [], source: { branch: { name: 'main' }, commit: null, repository: null }, destination: { branch: { name: 'main' }, commit: { hash: 'def' }, repository: { name: 'repo' } } }],
        jiraIssuesMap: {}, jiraIssuesDetails: [], sprintIssues: {}
    });
    const entry = pullRequestsByKey.get('repo/14');
    const statuses = { 'repo/def..abc': { conflicts: true, files: ['a'] } };
    const visible = sync => evaluatePullRequest(entry, { ...noFilter, sync }, statuses[entry.syncKey]).visible;
    assert.deepEqual(['Show all', 'unchecked', 'requested', 'OK'].map(visible), [true, true, false, false]);
});
```

- [x] **Step 2:** `node --test test/app-render.test.mjs test/app-filter.test.mjs`. Expected: the three app-render tests fail, the app-filter one passes.
- [x] **Step 3: Implement** the two functions of Interfaces and their readers. In `renderPullRequest`: the `.conflicts-counter` element only with a source repository (`applySyncStatuses` and the load's spinner walk the counters there are); `branchActions` takes the source repository instead of its full name, and draws the branch name's button alone without one. The module's header says where such a row goes and that nothing stacks on it; the JSDoc of `findRootBranches` and of `rootBranchKey` (pull-request-key.mjs: "the source repository of its pull requests, or the destination one when a deleted fork left none") follow, and so does the one of `syncKey` (pull-request-status.js: a key with a missing hash, which reads "undefined", is the `!` badge, or no badge at all for a deleted fork's pull request, whose row has no counter).
- [x] **Step 4:** the same command: all pass.
- [x] **Step 5: Commit** `fix: a pull request from a deleted fork is shown under its destination repository (#173)`.

### Task 3: The fixture, the documents, the browser

**Files:**
- Modify: `fixtures/generate.mjs`; `CLAUDE.md` (pitfall 11), `PRD.md` (F2.2), `README.md` (the features, which the help shows), `docs/superpowers/specs/2026-12-29-user-setup-design.md` ("For the release")
- Test: `test/fixtures.test.mjs`, `test/app-render.test.mjs`

- [x] **Step 1: The failing tests.** In `test/fixtures.test.mjs`:

```js
test('one pull request comes from a deleted fork, as Bitbucket answers it: the branch name alone is left of its source, no commit count, no SYNC status (#173)', () => {
    const data = generateSelectionData(fixtureSelections.OSLC);
    const orphans = data.pullRequests.filter(pr => pr.source.repository === null);
    assert.deepEqual(orphans.map(pr => [pr.destination.repository.name, pr.id, pr.source, pr.destination.branch.name, pr.commitsAhead, pr.commitsBehind]),
        [['products.web.common', 612, { branch: { name: 'main' }, commit: null, repository: null }, 'main', null, null]]);
    assert.equal(Object.keys(generateSyncStatuses(data).statuses).length, data.pullRequests.length - 1);
});
```

  The existing tests that read `source.repository.name` read the destination's (`countByRepository`, "a repository shared by two projects…"); "sync statuses cover every pull request" becomes "…with a source repository" and compares with the pull requests that have one; the fixture source's OSLC statuses are 23. In "fixtures: OSLC has its own branch-only and stacked shares…", the parent looked up has a source repository (`pr.source.repository && …`): #612, `main` to `main`, would otherwise be its own parent and pass the test alone. In `test/app-render.test.mjs`, the test over the fixture selections counts the repositories and the children by `destination.repository.name`, a pull request without a source repository having no children.
- [x] **Step 2:** `node --test test/fixtures.test.mjs test/app-render.test.mjs`. Expected: the new test fails (no such pull request) and so does the count of 23.
- [x] **Step 3: Implement.** In `fixtures/generate.mjs`, a constant beside `deepChain`, `deletedFork = { repository: 'products.web.common', id: 612 }`, and at the end of `generateRepository`, after every random draw, that pull request, when there is one, gets `source: { branch: { name: <its destination branch> }, commit: null, repository: null }` and null commit counts. The constant's comment says the case was never seen on the real projects.
- [x] **Step 4:** the same command, then `node --test test/server.test.mjs`: all pass.
- [x] **Step 5: The documents.** CLAUDE.md, pitfall 11, one sentence at its end: "A pull request from a deleted fork has a null `source.repository` (and `source.commit`): it goes under its destination repository, nothing stacks on its branch, and it has no commit counts, SYNC status nor command (#173); read a source repository with that in mind." PRD.md, F2.2: "…; a pull request whose fork was deleted is shown under its destination repository, without commit counts, SYNC status, fetch command nor Sourcetree link". README.md, after the feature line "With Sourcetree chosen in the admin page's…", one line: "* A pull request whose fork was deleted is shown under its destination repository, with its branch name to copy only: no commit counts, SYNC status, command nor Sourcetree link. The "Not checked" SYNC filter finds it" (plain quotes; not the changelog). The spec's "For the release", under a line "For PR 1a:": "* A pull request whose fork was deleted no longer makes its whole selection fail: it is shown under its destination repository, without commit counts, SYNC status, command nor Sourcetree link (#173)".
- [x] **Step 6: The browser.** Start a fresh `PORT=3101 node index.mjs --fixtures`, then for `light` and `dark` run `node .superpowers/sdd/2026-12-29-null-source-repository/browser-check.mjs http://localhost:3101 <theme> <screenshot folder>`: 15 passed, 0 failed in each. It checks, on `products.web.common` alone: five rows under `main`, #612 first with only the copy-branch icon; `b` copies `main`, `c` does nothing; the `main` link; no badge on #612 after a SYNC load, one on each of the four others; the three SYNC filters; the Sourcetree setup; no console error. Look at the screenshots, stop the server by its pid.
- [x] **Step 7: Commit** `test: a fixture pull request from a deleted fork, and the documents (#173)`. Then `npm test`, whole.

## Status

- 2026-12-29: plan written and rehearsed, its three tasks in a throwaway clone, corrections applied here; nothing built. On the last throwaway commit: `npm test` 640 tests, 638 pass, 0 fail, 2 skipped (baseline 633, 631, 0, 2); browser script 15/15 in each theme. The record is in `.superpowers/sdd/2026-12-29-null-source-repository/progress.md`.

- 2026-12-29: plan reviewed: 4 findings, minor, applied (the branch loop asserted, since no test noticed `pullRequestsInTree` reading the raw branch name; a fixture test #612 would have passed alone; a line in the help; the JSDoc of `syncKey`), and the Decisions ruled. The changes rehearsed on top of the three tasks: the same figures. Scoped re-review of the changes: 2 more, minor, wording only, applied.

**Done** (2026-12-29, built natively, tests first):
- Task 1, the server skips it: ec5660d
- Task 2, the row under its destination: 56b06ae
- Task 3, the fixture, the documents, the browser: 27f0fb1

On 27f0fb1: `npm test` 640 tests, 638 pass, 0 fail, 2 skipped (baseline 633, 631, 0, 2); browser script 15/15 in each theme, screenshots looked at.

**Simplified** (2026-12-29): one cleanup, a local of `app-render.js` renamed `ownStackBranch` (it holds `stackBranch()`, null for a deleted fork), in the `refactor:` commit of this entry. After it: `npm test` 640 tests, 638 pass, 0 fail, 2 skipped; browser script 15/15 in each theme.

**PR reviewed** (2026-12-29): 0 critical, 0 important, 2 minor, both wording, fixed in 07401cc (the comment on the root-branch keys in `tree-toggle.js`, PRD F6.2); scoped re-review: no finding. The tree of live pull requests is identical before and after on every fixture selection; each guard removed fails a test. On 07401cc: `npm test` 640 tests, 638 pass, 0 fail, 2 skipped; browser script 15/15 in each theme.

**Security reviewed** (2026-12-29): no finding, no change of code. On 499ca77: `npm test` 640 tests, 638 pass, 0 fail, 2 skipped.

**Merged** 2026-12-29 (PR #175, 7ced21e); released in 4.2.0 (2026-12-29). **Remains:** nothing of this plan.

**Open minors (not planned):** none.

**By design:** a live fork is untouched (#127), the `master` to `master` one included (Decision 9, the owner's).
