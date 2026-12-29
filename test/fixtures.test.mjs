import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSelectionData, fixtureCatalogue, fixtureScan, fixtureWorld, trackedRepositories, fixtureSelections, trackedJiraProjects, generateSyncStatuses, repositoryVolumes, shareIssueKeys } from '../fixtures/generate.mjs';
import { parseFixtureOptions, createFixtureSource } from '../fixtures/index.mjs';
import { extractJiraIssues, issueKeyRegex, createJiraIssuesMap, jiraProjectsByRepository } from '../project-assembly.mjs';
import { pullRequestKey } from '../public/pull-request-key.mjs';

function countByRepository(data) {
    const counts = {};
    for (const pullRequest of data.pullRequests) {
        const name = pullRequest.destination.repository.name;
        counts[name] = (counts[name] || 0) + 1;
    }
    return counts;
}

test('the SECOLLAB selection has the real volumes: 112 pull requests over 4 repositories, 7 sprints with 367 issues, 13 orphaned issues', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    assert.equal(data.pullRequests.length, 112);
    assert.deepEqual(countByRepository(data), { 'products.secollab': 100, 'products.secollab.client': 2, 'products.web.oslc': 10 });
    assert.deepEqual(data.sprints.map(sprint => sprint.id), [100, 5240, 5241, 2731, 5341, 5308, 5307]);
    assert.deepEqual(Object.fromEntries(Object.entries(data.sprintIssues).map(([id, keys]) => [id, keys.length])), { 100: 3, 5240: 100, 5241: 61, 2731: 100, 5341: 7, 5308: 96, 5307: 0 });
    assert.equal(data.orphanedIssues.length, 13);
    assert.ok(data.orphanedIssues.every(issue => issue.key.startsWith('SECOLLAB-')));
    assert.ok(data.jiraIssuesDetails.length >= 100);
});

test('the OSLC selection: 24 pull requests over 3 repositories, the sprints of the PRDOSLC and WEBCMN boards with their own issues, no orphaned issue', () => {
    const data = generateSelectionData(fixtureSelections.OSLC);
    assert.equal(data.pullRequests.length, 24);
    assert.deepEqual(countByRepository(data), { 'products.web.oslc': 10, 'products.web.common': 5, 'products.oslc': 9 });
    assert.deepEqual(Object.fromEntries(Object.entries(data.sprintIssues).map(([id, keys]) => [id, keys.length])), { 100: 0, 5341: 0, 5308: 96, 5307: 0 });
    assert.ok(Object.values(data.sprintIssues).flat().every(key => /^(PRDOSLC|WEBCMN)-/.test(key)));
    assert.equal(data.orphanedIssues.length, 0);
});

test('everything tracked: 126 pull requests over 6 repositories, 367 sprint issues, 13 orphaned issues', () => {
    const data = generateSelectionData(fixtureSelections.everything);
    assert.equal(data.pullRequests.length, 126);
    assert.equal(Object.keys(countByRepository(data)).length, 5); // products.secollab.packaging has none open
    assert.equal(Object.values(data.sprintIssues).flat().length, 367);
    assert.equal(data.orphanedIssues.length, 13);
});

test('a repository, an issue and a sprint are the same in every selection that shows them', () => {
    const alone = generateSelectionData({ repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC'] });
    for (const selection of [fixtureSelections.SECOLLAB, fixtureSelections.OSLC, fixtureSelections.everything]) {
        const data = generateSelectionData(selection);
        const webOslc = data.pullRequests.filter(pr => pr.destination.repository.name === 'products.web.oslc');
        assert.deepEqual(webOslc.map(pr => [pr.id, pr.title]), alone.pullRequests.map(pr => [pr.id, pr.title]));
        for (const issue of alone.jiraIssuesDetails) {
            assert.deepEqual(data.jiraIssuesDetails.find(other => other.key === issue.key), issue, issue.key);
        }
        if (selection.jiraProjects.includes('PRDOSLC')) {
            assert.deepEqual(data.sprintIssues[5308].filter(key => key.startsWith('PRDOSLC-')), alone.sprintIssues[5308]);
        }
    }
});

test('a selection of Jira projects only: no pull request, the sprints and orphaned issues of those Jira projects', () => {
    const data = generateSelectionData({ repositories: [], jiraProjects: ['SECOLLAB'] });
    assert.deepEqual(data.pullRequests, []);
    assert.deepEqual(data.sprints.map(sprint => sprint.id), [5240, 5241, 2731]);
    assert.equal(data.orphanedIssues.length, 13);
});

test('generation is deterministic: same dataHash on every call', () => {
    const first = generateSelectionData(fixtureSelections.SECOLLAB);
    const second = generateSelectionData(fixtureSelections.SECOLLAB);
    assert.equal(first.dataHash, second.dataHash);
    assert.deepEqual(first.incomplete, []);
});

test('a repository shared by two projects yields the same pull requests in both', () => {
    const secollab = generateSelectionData(fixtureSelections.SECOLLAB);
    const oslc = generateSelectionData(fixtureSelections.OSLC);
    const ids = data => data.pullRequests.filter(pr => pr.destination.repository.name === 'products.web.oslc').map(pr => pr.id);
    assert.deepEqual(ids(secollab), ids(oslc));
});

test('two repositories of each project have pull requests with the same id, as on Bitbucket, which numbers them per repository (#99)', () => {
    for (const [name, config] of Object.entries(fixtureSelections)) {
        const data = generateSelectionData(config);
        const repositoriesById = new Map();
        for (const pr of data.pullRequests) {
            if (!repositoriesById.has(pr.id)) repositoriesById.set(pr.id, new Set());
            repositoriesById.get(pr.id).add(pr.destination.repository.name);
        }
        assert.ok([...repositoriesById.values()].some(repositories => repositories.size > 1), `${name}: an id shared by two repositories`);
        assert.equal(Object.keys(data.jiraIssuesMap).length, data.pullRequests.length, `${name}: one jiraIssuesMap entry per pull request`);
    }
});

test('every pull request is in the response shape the frontend reads', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    for (const pr of data.pullRequests) {
        assert.equal(typeof pr.id, 'number');
        assert.ok(pr.source.branch.name && pr.destination.branch.name);
        assert.ok(pr.source.commit.hash && pr.destination.commit.hash);
        assert.ok(pr.source.repository.links.html.href.startsWith('https://bitbucket.org/'));
        assert.ok(pr.author.uuid && pr.author.account_id && pr.author.links.avatar.href);
        assert.ok(pr.participants.length >= 1);
        assert.equal(typeof pr.rendered.title.html, 'string');
        assert.equal(typeof pr.rendered.description.html, 'string');
        assert.ok(Array.isArray(data.jiraIssuesMap[`${pr.destination.repository.name}/${pr.id}`]));
    }
    for (const issue of data.jiraIssuesDetails) {
        assert.match(issue.key, /^(SECOLLAB|PRDOSLC|WEBCMN)-\d+$/);
        assert.ok(Array.isArray(issue.fields.fixVersions));
    }
    const keys = data.jiraIssuesDetails.map(issue => issue.key);
    assert.equal(new Set(keys).size, keys.length, 'issue keys are unique');
});

function deepestStack(data) {
    const byDestination = new Map();
    for (const pr of data.pullRequests) {
        if (!byDestination.has(pr.destination.branch.name)) byDestination.set(pr.destination.branch.name, []);
        byDestination.get(pr.destination.branch.name).push(pr);
    }
    const depth = pr => {
        const children = byDestination.get(pr.source.branch.name);
        return children ? 1 + Math.max(...children.map(depth)) : 1;
    };
    const roots = data.pullRequests.filter(pr => !data.pullRequests.some(other => other.source.branch.name === pr.destination.branch.name));
    return Math.max(...roots.map(depth));
}

test('SECOLLAB carries the real 24-deep stack of pull requests under feat/ai_investigations', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    assert.equal(deepestStack(data), 24);
    assert.equal(data.pullRequests.filter(pr => pr.destination.branch.name === 'feat/ai_investigations').length, 1);
    const chainRepo = data.pullRequests.filter(pr => pr.source.branch.name === 'ai-mcp-tool-layer');
    assert.equal(chainRepo[0].source.repository.name, 'products.secollab');
});

test('the chain depth option shortens the deepest stack', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB, { chainDepth: 8 });
    assert.equal(deepestStack(data), 8);
    assert.equal(data.pullRequests.length, 112);
});

test('SECollab branches follow the INITIALS_YYMMDD_KEY_Slug convention most of the time', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const secollab = data.pullRequests.filter(pr => pr.source.repository.name === 'products.secollab');
    const conventional = secollab.filter(pr => /^[A-Z]{2,4}_\d{6}_[A-Z]+-\d+_/.test(pr.source.branch.name));
    assert.ok(conventional.length > secollab.length / 2, `${conventional.length} of ${secollab.length}`);
});

test('the scale factor multiplies the volumes', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB, { scale: 3 });
    assert.equal(data.pullRequests.length, Object.values(repositoryVolumes).slice(0, 3).reduce((a, b) => a + b, 0) * 3 + 30);
    assert.equal(data.sprintIssues['5240'].length, 300);
    assert.equal(data.orphanedIssues.length, 39);
});

test('one pull request comes from a deleted fork, as Bitbucket answers it: the branch name alone is left of its source, no commit count, no SYNC status (#173)', () => {
    const data = generateSelectionData(fixtureSelections.OSLC);
    const orphans = data.pullRequests.filter(pr => pr.source.repository === null);
    assert.deepEqual(orphans.map(pr => [pr.destination.repository.name, pr.id, pr.source, pr.destination.branch.name, pr.commitsAhead, pr.commitsBehind]),
        [['products.web.common', 612, { branch: { name: 'main' }, commit: null, repository: null }, 'main', null, null]]);
    assert.equal(Object.keys(generateSyncStatuses(data).statuses).length, data.pullRequests.length - 1);
});

test('sync statuses cover every pull request with a source repository: OK, conflicting files or a reason', () => {
    let longest = 0;
    let partial = 0;
    for (const projectName of ['SECOLLAB', 'OSLC']) {
        const data = generateSelectionData(fixtureSelections[projectName]);
        const sync = generateSyncStatuses(data);
        assert.equal(Object.keys(sync.statuses).length, data.pullRequests.filter(pr => pr.source.repository).length);
        assert.equal(sync.rateLimited, false);
        const kinds = { ok: 0, conflicts: 0, errors: 0 };
        for (const status of Object.values(sync.statuses)) {
            if (status.error === true) {
                assert.ok(typeof status.reason === 'string' && status.reason.length > 0);
                assert.deepEqual(status, { error: true, reason: status.reason });
                kinds.errors++;
            } else if (status.conflicts === true) {
                const { files, reason } = status;
                assert.ok(Array.isArray(files) && files.length > 0 && files.every(file => typeof file === 'string'));
                assert.deepEqual(files, [...new Set(files)].sort()); // distinct and sorted, as the server returns them
                if (reason !== undefined) {
                    assert.ok(typeof reason === 'string' && reason.length > 0);
                    assert.deepEqual(status, { conflicts: true, files, reason });
                    partial++;
                } else {
                    assert.deepEqual(status, { conflicts: true, files });
                }
                longest = Math.max(longest, files.length);
                kinds.conflicts++;
            } else {
                assert.deepEqual(status, { conflicts: false });
                kinds.ok++;
            }
        }
        assert.ok(kinds.ok > 0 && kinds.conflicts > 0 && kinds.errors > 0, `${projectName} ${JSON.stringify(kinds)}`);
        assert.deepEqual(generateSyncStatuses(data).statuses, sync.statuses); // deterministic
    }
    assert.ok(longest > 5, 'a conflict lists more files than the tooltip shows');
    assert.ok(partial > 0, 'a conflict is partial: some other file could not be checked');
});

test('fixture options come from the command line or the environment', () => {
    assert.deepEqual(parseFixtureOptions(['node', 'index.mjs'], {}), { enabled: false, scale: 1, chainDepth: 24 });
    assert.deepEqual(parseFixtureOptions(['node', 'index.mjs', '--fixtures'], {}), { enabled: true, scale: 1, chainDepth: 24 });
    assert.deepEqual(parseFixtureOptions(['node', 'index.mjs', '--fixtures', '--fixture-scale=2.5', '--fixture-chain-depth=8'], {}), { enabled: true, scale: 2.5, chainDepth: 8 });
    assert.deepEqual(parseFixtureOptions([], { PR_TREE_FIXTURES: '1', PR_TREE_FIXTURE_SCALE: '4', PR_TREE_FIXTURE_CHAIN_DEPTH: '12' }), { enabled: true, scale: 4, chainDepth: 12 });
    assert.deepEqual(parseFixtureOptions(['--fixtures', '--fixture-scale=abc'], {}), { enabled: true, scale: 1, chainDepth: 24 });
});

test('the fixture catalogue: the six tracked repositories and three more in two Bitbucket projects, five Jira projects; a scan reads the first 50 pull requests of a repository, or the fixed titles of one the fixtures do not track (#160)', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    const catalogue = fixtureCatalogue(now);
    assert.deepEqual(catalogue.repositories.map(repository => [repository.name, repository.project.key]), [
        ['products.oslc', 'SEC_EILD_OSLC'], ['products.oslc.samples', 'SEC_EILD_OSLC'], ['products.secollab', 'SEC_CORE'],
        ['products.secollab.client', 'SEC_CORE'], ['products.secollab.docs', 'SEC_CORE'], ['products.secollab.packaging', 'SEC_CORE'],
        ['products.secollab.server', 'SEC_CORE'], ['products.web.common', 'SEC_EILD_OSLC'], ['products.web.oslc', 'SEC_EILD_OSLC']
    ]);
    assert.ok(trackedRepositories.every(name => catalogue.repositories.some(repository => repository.name === name)));
    const daysOld = name => (now - Date.parse(catalogue.repositories.find(repository => repository.name === name).updatedOn)) / 86400000;
    assert.deepEqual(['products.secollab.docs', 'products.secollab.server', 'products.oslc.samples'].map(daysOld), [20, 200, 60]);
    assert.deepEqual(catalogue.jiraProjects.map(project => project.key), ['DOCS', 'PRDOSLC', 'SECOLLAB', 'WEBCMN', 'WEBOSLC']);
    assert.ok(catalogue.jiraProjects.every(project => project.name.length > 0));

    const regex = issueKeyRegex(catalogue.jiraProjects.map(project => project.key));
    assert.deepEqual(fixtureScan('products.oslc.samples', regex), ['PRDOSLC', 'WEBOSLC']);
    assert.deepEqual(fixtureScan('products.secollab.server', regex), ['SECOLLAB']);
    assert.deepEqual(fixtureScan('products.secollab.docs', regex), []);
    const world = fixtureWorld().pullRequestsByRepository;
    const readFrom = (name, pullRequests) => [...(jiraProjectsByRepository(createJiraIssuesMap(pullRequests, regex)).get(name) ?? [])].sort();
    assert.deepEqual(fixtureScan('products.web.oslc', regex), readFrom('products.web.oslc', world.get('products.web.oslc')));
    assert.deepEqual(fixtureScan('products.secollab', regex), readFrom('products.secollab', world.get('products.secollab').slice(0, 50)));
});

test('a fixture build reads the keys of the Jira projects tracked now: an untracked WEBCMN is read nowhere (#160)', () => {
    const selection = { repositories: ['products.web.common'], jiraProjects: [] };
    assert.ok(Object.values(generateSelectionData(selection).jiraIssuesMap).flat().some(key => key.startsWith('WEBCMN-')));
    const untracked = generateSelectionData(selection, { trackedJiraProjects: ['PRDOSLC', 'SECOLLAB'] });
    assert.deepEqual(Object.values(untracked.jiraIssuesMap).flat().filter(key => key.startsWith('WEBCMN-')), []);
    assert.ok(untracked.jiraIssuesDetails.every(issue => !issue.key.startsWith('WEBCMN-')));
});

test('the fixture source tracks the six repositories and three Jira projects with the mappings of the generator, in memory, each source its own, and serves selections', async () => {
    const source = createFixtureSource();
    assert.deepEqual(source.tracked.body(), {
        repositories: [
            { name: 'products.oslc', jiraProjects: ['PRDOSLC'] },
            { name: 'products.secollab', jiraProjects: ['SECOLLAB', 'WEBCMN'] },
            { name: 'products.secollab.client', jiraProjects: ['SECOLLAB'] },
            { name: 'products.secollab.packaging', jiraProjects: ['SECOLLAB'] },
            { name: 'products.web.common', jiraProjects: ['WEBCMN'] },
            { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] }
        ],
        jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
    });
    await source.tracked.save({ repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] });
    assert.deepEqual(source.tracked.body(), { repositories: [{ name: 'products.oslc', jiraProjects: ['PRDOSLC'] }], jiraProjects: ['PRDOSLC'] });
    assert.deepEqual(createFixtureSource().tracked.body().jiraProjects, ['PRDOSLC', 'SECOLLAB', 'WEBCMN'], 'each source its own');
    assert.deepEqual(source.readCatalogue().jiraProjects.length, 5);
    assert.deepEqual(await source.scanRepository('products.secollab.server', issueKeyRegex(['SECOLLAB'])), ['SECOLLAB']);
    const first = await source.buildSelectionData(fixtureSelections.SECOLLAB);
    const second = await source.buildSelectionData(fixtureSelections.SECOLLAB);
    assert.equal(first.dataHash, second.dataHash);
    assert.ok(second.lastRefreshTime >= first.lastRefreshTime);
    assert.equal(Object.keys((await source.buildSyncStatuses(fixtureSelections.OSLC.repositories)).statuses).length, 23);
});

import { buildFilterIndex, evaluatePullRequest } from '../public/app-filter.js';

test('the filter index built on the SECOLLAB fixture links every pull request', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const { pullRequestsByKey } = buildFilterIndex(data);
    assert.equal(pullRequestsByKey.size, data.pullRequests.length);
    const withIssues = [...pullRequestsByKey.values()].filter(entry => entry.linkedIssues.length > 0);
    assert.ok(withIssues.length > data.pullRequests.length * 0.8);
    const inSprint = [...pullRequestsByKey.values()].filter(entry => entry.sprints.size > 0);
    assert.ok(inSprint.length > 10, `${inSprint.length} pull requests in a sprint`);
    const noFilter = { participants: [], work: 'all', sprints: [], fixVersions: [], sync: 'Show all' };
    for (const entry of pullRequestsByKey.values()) {
        assert.equal(evaluatePullRequest(entry, noFilter).visible, true);
    }
});

test('the filter index of the SECOLLAB fixture lists the fictional team as participants', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const { pullRequestsByKey, participants } = buildFilterIndex(data);
    const names = participants.map(option => option.value);
    assert.ok(names.length >= 5, `${names.length} participants`);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
    const entries = [...pullRequestsByKey.values()];
    assert.ok(entries.some(entry => entry.pullRequest.participants.some(participant => participant.user.display_name === 'Rovo Dev')), 'the fixture has Rovo Dev reviewing');
    assert.ok(!entries.some(entry => entry.reviewers.has('Rovo Dev')), 'Rovo Dev is never a reviewer (otherReviewers)');
    assert.ok(!names.includes('Rovo Dev'), 'Rovo Dev is not a person to filter on');
    for (const name of names) {
        assert.ok(entries.some(entry => entry.assignees.has(name) || entry.reviewers.has(name)), `${name} is an assignee or a reviewer`);
    }
});

test('the SECOLLAB fixture carries epics and parent-only issues with their hierarchy', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const underAnEpic = data.jiraIssuesDetails.filter(issue => issue.fields.parent?.fields?.issuetype?.name === 'Epic');
    assert.ok(underAnEpic.length > 20, `${underAnEpic.length} issues under an epic`);
    for (const issue of data.jiraIssuesDetails) {
        if (issue.fields.issuetype) assert.equal(typeof issue.fields.issuetype.hierarchyLevel, 'number');
    }
    // Parent-only entries (no status: fetched as parents) carry summary, type, fix versions and parent
    const parentOnly = data.jiraIssuesDetails.filter(issue => !issue.fields.status);
    assert.ok(parentOnly.length > 0);
    for (const issue of parentOnly) {
        assert.equal(typeof issue.fields.summary, 'string');
        assert.ok(issue.fields.issuetype.name);
        assert.ok(Array.isArray(issue.fields.fixVersions));
    }
    assert.ok(parentOnly.some(issue => issue.fields.issuetype.name === 'Epic'), 'epics are fetched as parents');
    assert.ok(parentOnly.some(issue => issue.fields.parent), 'a parent-only story carries its epic');
    const { pullRequestsByKey, epics } = buildFilterIndex(data);
    assert.ok(epics.length >= 3, `${epics.length} epics`);
    const linkedToSubtask = [...pullRequestsByKey.values()].filter(entry => entry.linkedIssues.some(issue => issue.fields.issuetype.subtask));
    assert.ok(linkedToSubtask.length > 0);
    assert.ok(linkedToSubtask.some(entry => entry.epics.size > 0), 'a pull request linked to a sub-task reaches its epic');
});

test('the filter index resolves a story for every pull request linked to an issue', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const { pullRequestsByKey, stories } = buildFilterIndex(data);
    const linked = [...pullRequestsByKey.values()].filter(entry => entry.linkedIssues.length > 0);
    assert.ok(linked.every(entry => entry.stories.size > 0));
    assert.ok(stories.length > 50, `${stories.length} stories`);
    const withSubtask = linked.find(entry => entry.linkedIssues.some(issue => issue.fields.issuetype.subtask));
    const subtask = withSubtask.linkedIssues.find(issue => issue.fields.issuetype.subtask);
    assert.ok(withSubtask.stories.has(subtask.fields.parent.key), 'the story of a sub-task is its parent');
});

test('the orphaned issues of the SECOLLAB fixture carry the fields of the filters; some are sub-tasks with their parent fetched, some are in a sprint', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const detailKeys = new Set(data.jiraIssuesDetails.map(issue => issue.key));
    for (const issue of data.orphanedIssues) {
        assert.ok(issue.fields.issuetype && Array.isArray(issue.fields.fixVersions) && issue.fields.updated, issue.key);
        assert.equal(issue.fields.status.name, 'In Review');
        assert.equal('jiraSiteName' in issue, false);
        assert.match(issue.fields.updated, /\+0000$/);
        if (issue.fields.parent) assert.ok(detailKeys.has(issue.fields.parent.key), `${issue.key}'s parent ${issue.fields.parent.key} is a parent-only entry`);
    }
    const subTasks = data.orphanedIssues.filter(issue => issue.fields.issuetype.subtask);
    assert.ok(subTasks.length >= 2, `${subTasks.length} sub-tasks`); // one in five is made one deliberately
    for (const subTask of subTasks) assert.ok(subTask.fields.parent, `${subTask.key} is a sub-task without a parent`);
    for (const subTask of subTasks) {
        const parent = data.jiraIssuesDetails.find(issue => issue.key === subTask.fields.parent.key);
        assert.equal(parent.fields.issuetype.subtask, false);
        assert.ok(parent.fields.fixVersions.length > 0, 'the parent has a version to inherit');
        assert.deepEqual(subTask.fields.fixVersions, parent.fields.fixVersions); // inherited
        assert.equal(data.orphanedIssues.some(issue => issue.key === parent.key), false); // the parent is in progress, not an orphan
    }
    const inSprint = data.orphanedIssues.filter(issue => Object.values(data.sprintIssues).some(keys => keys.includes(issue.key)));
    assert.ok(inSprint.length >= 1 && inSprint.length < data.orphanedIssues.length, `${inSprint.length} orphaned issues in a sprint`);

    // At scale 3 every sub-task among the orphaned issues still has its parent
    const scaled = generateSelectionData(fixtureSelections.SECOLLAB, { scale: 3 });
    const scaledSubTasks = scaled.orphanedIssues.filter(issue => issue.fields.issuetype.subtask);
    assert.ok(scaledSubTasks.length >= 6, `${scaledSubTasks.length} sub-tasks at scale 3`);
    for (const subTask of scaledSubTasks) assert.ok(subTask.fields.parent, `${subTask.key} is a sub-task without a parent`);
});

test('some orphaned issues of the SECOLLAB fixture have Jira approvers, never their assignee; some approved, some pending (#146)', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    for (const issue of data.orphanedIssues) {
        const { approvers, approvedBy, assignee } = issue.fields;
        assert.ok(Array.isArray(approvers) && Array.isArray(approvedBy), issue.key); // the server's names, always arrays
        assert.ok(approvers.length <= 2 && approvers.every(user => user.accountId && user.displayName), issue.key);
        assert.ok(approvedBy.every(user => approvers.includes(user)), `${issue.key}: whoever approved is an approver`);
        assert.ok(!assignee || approvers.every(user => user.accountId !== assignee.accountId), `${issue.key}: the assignee does not approve`);
    }
    const withApprovers = data.orphanedIssues.filter(issue => issue.fields.approvers.length > 0);
    assert.ok(withApprovers.length >= 3 && withApprovers.length < data.orphanedIssues.length, `${withApprovers.length} with approvers`);
    assert.ok(withApprovers.some(issue => issue.fields.approvedBy.length === issue.fields.approvers.length), 'one approved by all');
    assert.ok(withApprovers.some(issue => issue.fields.assignee && issue.fields.approvedBy.length < issue.fields.approvers.length), 'one assigned and pending');
});

test('fixtures: issue links of every kind, consistent on both sides, some to done issues and to issues with a pull request (3.4.0)', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const withPullRequest = new Set(Object.values(data.jiraIssuesMap).flat());
    // Every issue of a pull request has its links, as the server sends them; the parent-only issues have none
    for (const issue of data.jiraIssuesDetails.filter(i => withPullRequest.has(i.key))) assert.ok(Array.isArray(issue.fields.issueLinks), issue.key);
    const issues = [...data.jiraIssuesDetails.filter(i => i.fields.issueLinks), ...data.orphanedIssues];
    const links = issues.flatMap(i => i.fields.issueLinks.map(link => ({ from: i.key, ...link })));
    const phrases = { Blocks: ['is blocked by', 'blocks'], Relates: ['relates to', 'relates to'], Duplicate: ['is duplicated by', 'duplicates'], Cloners: ['is cloned by', 'clones'] };
    for (const link of links) {
        assert.equal(link.phrase, phrases[link.type][link.direction === 'inward' ? 0 : 1]);
        assert.deepEqual(Object.keys(link).sort(), ['direction', 'from', 'key', 'phrase', 'status', 'summary', 'type']);
    }
    assert.deepEqual(new Set(links.map(l => l.type)), new Set(Object.keys(phrases)));
    assert.ok(links.some(l => l.status.statusCategory.key === 'done'));
    assert.ok(links.some(l => l.phrase === 'is blocked by' && withPullRequest.has(l.key)));
    assert.ok(links.some(l => !issues.some(i => i.key === l.key)), 'some link to an issue outside the dashboard');
    // Both sides of a link between two dashboard issues
    const byKey = new Map(issues.map(i => [i.key, i]));
    for (const link of links.filter(l => byKey.has(l.key))) {
        assert.ok(byKey.get(link.key).fields.issueLinks.some(back => back.key === link.from && back.type === link.type && back.direction !== link.direction), `${link.from} ${link.phrase} ${link.key}`);
    }
    assert.ok(data.orphanedIssues.some(i => i.fields.issueLinks.length > 0));
});

test('fixtures: some pull requests name their issue in the branch only (3.3.0)', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const branchOnly = data.pullRequests.filter(pr =>
        extractJiraIssues(pr.title, issueKeyRegex(trackedJiraProjects)).length === 0 &&
        data.jiraIssuesMap[pullRequestKey(pr)].length > 0);
    assert.ok(branchOnly.length >= 3, `${branchOnly.length} pull requests linked through their branch`);
});

test('fixtures: an issue key shared within a stack and between two repositories (3.3.0)', () => {
    const data = generateSelectionData(fixtureSelections.SECOLLAB);
    const keysOf = (repository, id) => data.jiraIssuesMap[`${repository}/${id}`];
    // Across repositories, the same number: #2400 of both
    const shared = keysOf('products.secollab', 2400)[0];
    assert.ok(keysOf('products.secollab.client', 2400).includes(shared));
    // Within a stack: a pull request names a key of the pull request it is stacked on
    const secollab = data.pullRequests.filter(pr => pr.destination.repository.name === 'products.secollab');
    const stackedPairs = secollab.filter(child => {
        const parent = secollab.find(pr => pr.source.branch.name === child.destination.branch.name);
        return parent && keysOf('products.secollab', child.id).some(key => keysOf('products.secollab', parent.id).includes(key));
    });
    assert.ok(stackedPairs.length >= 1);
    const oslc = generateSelectionData(fixtureSelections.OSLC);
    assert.ok(oslc.jiraIssuesMap['products.web.common/610'].includes(oslc.jiraIssuesMap['products.web.oslc/610'][0]));
});

test('fixtures: OSLC has its own branch-only and stacked shares, and products.web.oslc comes out the same in both projects (3.3.0)', () => {
    const secollab = generateSelectionData(fixtureSelections.SECOLLAB);
    const oslc = generateSelectionData(fixtureSelections.OSLC);
    assert.ok(oslc.pullRequests.some(pr => extractJiraIssues(pr.title, issueKeyRegex(trackedJiraProjects)).length === 0 && oslc.jiraIssuesMap[pullRequestKey(pr)].length > 0));
    assert.ok(oslc.pullRequests.some(child => {
        const parent = oslc.pullRequests.find(pr => pr.source.repository && pr.destination.repository.name === child.destination.repository.name && pr.source.branch.name === child.destination.branch.name);
        return parent && oslc.jiraIssuesMap[pullRequestKey(child)].some(key => oslc.jiraIssuesMap[pullRequestKey(parent)].includes(key));
    }));
    const webOslc = data => data.pullRequests.filter(pr => pr.destination.repository.name === 'products.web.oslc');
    assert.deepEqual(webOslc(secollab).map(pr => pr.title), webOslc(oslc).map(pr => pr.title));
    assert.deepEqual(webOslc(secollab).map(pr => secollab.jiraIssuesMap[pullRequestKey(pr)]), webOslc(oslc).map(pr => oslc.jiraIssuesMap[pullRequestKey(pr)]));
});

test('fixtures: every pull request\'s rendered title is its title, the keys shared or taken away included (3.3.0)', () => {
    for (const [name, config] of Object.entries(fixtureSelections)) {
        for (const pullRequest of generateSelectionData(config).pullRequests) {
            assert.equal(pullRequest.rendered.title.raw, pullRequest.title, `${name} ${pullRequestKey(pullRequest)}`);
        }
    }
});

// What shareIssueKeys reads of a pull request: its title and the rendering of it, its branch, its destination
function titledPullRequest(title, branch, destination = 'develop') {
    return { title, rendered: { title: { type: 'rendered', raw: title, markup: 'markdown', html: `<p>${title}</p>` } }, source: { branch: { name: branch } }, destination: { branch: { name: destination } } };
}

test('fixtures: a stacked pull request takes its parent\'s key when its title names only a longer one (SECOLLAB-580 is not in SECOLLAB-5801)', () => {
    const parent = titledPullRequest('SECOLLAB-580 Parent', 'feature/parent');
    const child = titledPullRequest('SECOLLAB-5801 Child', 'feature/child', 'feature/parent');
    shareIssueKeys('a-repository', [parent, child], {});
    assert.equal(child.title, 'SECOLLAB-580 SECOLLAB-5801 Child');
    assert.equal(parent.title, 'SECOLLAB-580 Parent');
});

test('fixtures: a title keeps its key when its branch names only a longer one (SECOLLAB-5801 is not SECOLLAB-580)', () => {
    const longer = titledPullRequest('SECOLLAB-580 Fix', 'FRJ_260425_SECOLLAB-5801_Fix');
    const same = titledPullRequest('SECOLLAB-7 Other', 'FRJ_260425_SECOLLAB-7_Other');
    shareIssueKeys('a-repository', [longer, same], {});
    assert.equal(longer.title, 'SECOLLAB-580 Fix');
    assert.equal(same.title, 'Other');
});

test('fixtures: review comments at every level, only other comments, or none, never more than comment_count (#168)', () => {
    const { pullRequests } = generateSelectionData(fixtureSelections.SECOLLAB);
    const circles = { Error: '🔴', Warning: '🟡', Info: '🟢', Suggestion: '🔵' };
    const total = ({ levels, other }) => levels.reduce((sum, { count }) => sum + count, other);
    for (const { id, comment_count: commentCount, reviewComments } of pullRequests) {
        assert.ok(total(reviewComments) <= commentCount, `pull request ${id}`);
        for (const { level, circle, count } of reviewComments.levels) assert.ok(circle === circles[level] && count > 0, `pull request ${id}`);
    }
    const some = matches => assert.ok(pullRequests.some(({ comment_count: commentCount, reviewComments }) => matches(reviewComments, commentCount)), String(matches));
    for (const level of Object.keys(circles)) some(({ levels }) => levels.some(entry => entry.level === level));
    some(({ levels, other }) => levels.length === 4 && other > 0);
    some(({ levels, other }) => levels.length > 0 && other === 0);
    some(({ levels, other }) => levels.length === 0 && other > 0);
    some((reviewComments, commentCount) => total(reviewComments) === 0 && commentCount > 0); // every thread resolved
    some((reviewComments, commentCount) => commentCount === 0);
});
