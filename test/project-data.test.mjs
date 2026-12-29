import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createProjectData, normalizeIssueLinks } from '../project-data.mjs';
import { RateLimitError } from '../atlassian-fetch.mjs';
import { getCachedSelectionData } from '../cache.mjs';
import { issueKeyRegex } from '../project-assembly.mjs';

/**
 * The project data against a fake Atlassian: the documented rules of
 * /api/pull-requests (pagination, the Jira batches and parents,
 * the fix versions inherited, the orphaned issues, the hash, the commit
 * counts remembered per repository and shared in flight, the entries of the cache). The fake answers Bitbucket and Jira by URL with real
 * Response objects and records every request.
 */

const workspace = 'ws';
const jiraSiteName = 'site';
const bbAuth = 'YmI6YmI=';
const jiraAuth = 'amlyYTpqaXJh';
const project = { repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ', 'OTHER'], jiraRegex: /(PROJ-\d+|OTHER-\d+)/g };
const bitbucket = repo => `https://api.bitbucket.org/2.0/repositories/${workspace}/${repo}`;
const pullRequestsUrl = repo => `${bitbucket(repo)}/pullrequests?fields=%2Bvalues.*,%2Bvalues.properties*,%2Bvalues.rendered.*,-values.description,-values.summary&pagelen=50`;
const jira = `https://${jiraSiteName}.atlassian.net`;

function pullRequest(id, { repo = 'repo-a', source = `feat-${id}`, destination = 'master', title = `PROJ-${id} change ${id}`, hash = `s${id}` } = {}) {
    return {
        id,
        title,
        source: { branch: { name: source }, commit: { hash }, repository: { name: repo } },
        destination: { branch: { name: destination }, commit: { hash: `d${id}` }, repository: { name: repo } }
    };
}
function issue(key, { summary = `Summary of ${key}`, type = 'Story', parent = null, fixVersions = [] } = {}) {
    const fields = { summary, issuetype: { name: type }, fixVersions, status: { name: 'In Progress' } };
    if (parent) fields.parent = { key: parent };
    return { key, fields };
}
const version = name => ({ id: name, name });

/**
 * A fake Atlassian. `pullRequests` holds the pages of each repository (an
 * array of arrays; page 2 and later are asked through the `next` URL);
 * `commits(repo, include, exclude)` the number of commits; `issues` and
 * `parents` the pools answered to `issueKey in` and `key IN` queries;
 * `boards` per Jira project, `sprints` per board id, `sprintIssues` per
 * sprint id, `inReview` the issues in review; the parents, sprint and
 * in-review searches are paged with a token like the search endpoint,
 * `maxResults` at a time (a request without maxResults gets Jira's 50).
 * `fields` is the answer of `/rest/api/3/field` (the sprint field by default),
 * and the grouped `sprint in (…)` search gives each issue that field, listing
 * every sprint of `sprintIssues` holding it.
 * `comments` holds the review comments by "repository/id", one page each.
 * `intercept(url)` runs first: a Response it returns replaces the answer.
 */
const sprintFieldId = 'customfield_10020';
const sprintFieldDefinition = { id: sprintFieldId, name: 'Sprint', custom: true, schema: { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint', customId: 10020 } };
function fakeAtlassian({ pullRequests = {}, commits = () => 0, issues = [], parents = [], boards = {}, sprints = {}, sprintIssues = {}, inReview = [], comments = {}, fields = [sprintFieldDefinition], intercept = () => undefined } = {}) {
    const requests = [];
    const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const keysOf = list => list.split(',').map(key => key.trim());
    // A page of a search, the way the search endpoint answers: `maxResults` items
    // from the `nextPageToken` given (an offset here), `isLast`, and the token of
    // the next page when there is one; no total, no startAt.
    const page = (items, searchParams, map = item => item) => {
        const startAt = Number(searchParams.get('nextPageToken')?.replace('page-', '') ?? 0);
        const end = startAt + Number(searchParams.get('maxResults'));
        const body = { issues: items.slice(startAt, end).map(map), isLast: end >= items.length };
        if (!body.isLast) body.nextPageToken = `page-${end}`;
        return body;
    };
    async function fetch(url, options) {
        requests.push({ url, options });
        const replaced = intercept(url);
        if (replaced) return replaced;
        const { pathname, searchParams } = new URL(url);
        let match;
        if ((match = pathname.match(/^\/2\.0\/repositories\/ws\/([^/]+)\/pullrequests$/))) {
            const pages = pullRequests[match[1]] ?? [[]];
            const page = Number(searchParams.get('page') ?? 1);
            const body = { values: pages[page - 1] ?? [] };
            if (page < pages.length) body.next = `${url}&page=${page + 1}`;
            return json(body);
        }
        if ((match = pathname.match(/^\/2\.0\/repositories\/ws\/([^/]+)\/pullrequests\/(\d+)\/comments$/))) {
            return json({ values: comments[`${match[1]}/${match[2]}`] ?? [] });
        }
        if ((match = pathname.match(/^\/2\.0\/repositories\/ws\/([^/]+)\/commits$/))) {
            const count = commits(match[1], searchParams.get('include'), searchParams.get('exclude'));
            return json({ values: Array.from({ length: count }, (_, i) => ({ hash: `c${i}` })) });
        }
        if (pathname === '/rest/api/3/search/jql') {
            const jql = searchParams.get('jql');
            if ((match = jql.match(/^issueKey in \(([^)]*)\)/))) {
                const keys = new Set(keysOf(match[1]));
                return json({ issues: issues.filter(candidate => keys.has(candidate.key)) });
            }
            if ((match = jql.match(/^key IN \(([^)]*)\)$/))) {
                const keys = new Set(keysOf(match[1]));
                if (!searchParams.has('maxResults')) searchParams.set('maxResults', '50');
                return json(page(parents.filter(candidate => keys.has(candidate.key)), searchParams));
            }
            if ((match = jql.match(/^sprint = (\d+) /))) return json(page(sprintIssues[match[1]] ?? [], searchParams, key => ({ key })));
            if ((match = jql.match(/^sprint in \(([^)]*)\) /))) {
                // The issues of the sprints searched, once each, in the sprints' order; each issue's
                // sprint field lists every sprint of `sprintIssues` holding it, a closed one included
                const keys = [...new Set(keysOf(match[1]).flatMap(id => sprintIssues[id] ?? []))];
                const sprintsOf = key => Object.keys(sprintIssues).filter(id => sprintIssues[id].includes(key)).map(id => ({ id: Number(id), name: `Sprint ${id}`, state: 'active' }));
                return json(page(keys, searchParams, key => ({ key, fields: { [sprintFieldId]: sprintsOf(key) } })));
            }
            if (jql.includes('status = "In Review"')) return json(page(inReview, searchParams));
        }
        if ((match = pathname.match(/^\/rest\/agile\/1\.0\/board$/))) {
            const values = boards[searchParams.get('projectKeyOrId')] ?? [];
            return json({ total: values.length, values });
        }
        if ((match = pathname.match(/^\/rest\/agile\/1\.0\/board\/(\d+)\/sprint$/))) {
            const values = sprints[match[1]] ?? [];
            return json({ total: values.length, values });
        }
        if (pathname === '/rest/api/3/field') return json(fields);
        throw new Error(`unexpected request: ${url}`);
    }
    return { fetch, requests };
}

function setUp(atlassian, options = {}) {
    const logs = { access: [], error: [], performance: [] };
    const data = createProjectData({
        ...options,
        fetch: atlassian.fetch,
        workspace,
        bbAuth,
        jiraSiteName,
        jiraAuth,
        log: { access: m => logs.access.push(m), error: m => logs.error.push(m), performance: m => logs.performance.push(m) }
    });
    return { ...data, logs, requests: atlassian.requests };
}
const urlsMatching = (requests, pattern) => requests.map(request => request.url).filter(url => pattern.test(url));
const jqlOf = url => new URL(url).searchParams.get('jql');

test('the pull requests of each repository are fetched 50 per page, following next, and the response has the documented shape', async () => {
    const a1 = pullRequest(1, { repo: 'repo-a' }), a2 = pullRequest(2, { repo: 'repo-a', title: 'OTHER-7 no proj key' }), b3 = pullRequest(3, { repo: 'repo-b', destination: 'develop' });
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[a1], [a2]], 'repo-b': [[b3]] },
        commits: (repo, include, exclude) => (include.startsWith('feat') ? 3 : 1),
        issues: [issue('PROJ-1'), issue('OTHER-7')]
    }));
    const data = await buildSelectionData('P', project);
    // Both repositories are listed at once: repo-b's first page goes out before repo-a's second
    assert.deepEqual(urlsMatching(requests, /pullrequests/), [pullRequestsUrl('repo-a'), pullRequestsUrl('repo-b'), `${pullRequestsUrl('repo-a')}&page=2`]);
    const { signal, ...options } = requests[0].options;
    assert.deepEqual(options, { method: 'GET', headers: { 'Authorization': `Basic ${bbAuth}`, 'Accept': 'application/json' } });
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(Object.keys(data).sort(), ['dataHash', 'incomplete', 'jiraIssuesDetails', 'jiraIssuesMap', 'jiraSiteName', 'lastRefreshTime', 'orphanedIssues', 'pullRequests', 'sprintIssues', 'sprints']);
    assert.deepEqual(data.incomplete, []); // nothing failed
    assert.deepEqual(data.pullRequests.map(pr => [pr.id, pr.commitsAhead, pr.commitsBehind]), [[1, 3, 1], [2, 3, 1], [3, 3, 1]]);
    assert.deepEqual(data.jiraIssuesMap, { 'repo-a/1': ['PROJ-1'], 'repo-a/2': ['OTHER-7'], 'repo-b/3': ['PROJ-3'] });
    assert.deepEqual(data.jiraIssuesDetails.map(i => i.key), ['PROJ-1', 'OTHER-7']); // PROJ-3 is not in Jira
    assert.equal(data.jiraSiteName, jiraSiteName);
    assert.deepEqual([data.sprints, data.sprintIssues, data.orphanedIssues], [[], {}, []]);
    assert.match(data.dataHash, /^[0-9a-f]{32}$/);
    assert.ok(logs.access.includes('Retrieved 2 pull requests for repository: repo-a'));
    assert.ok(logs.access.includes('Total JIRA issues found: 3'));
    assert.match(logs.performance.find(line => line.startsWith('fetchPullRequests')), /^fetchPullRequests - URL: .* - Duration: \d+ms$/);
    assert.ok(logs.performance.some(line => /^Repository repo-a: 2 pull requests, 2 pages - Duration: \d+ms$/.test(line)));
    assert.ok(logs.performance.includes('Commit counts for selection P - repo-a: 2 fetched, 0 shared, 0 kept; repo-b: 1 fetched, 0 shared, 0 kept'));
});

test('the Jira issues are fetched in batches of 50, then the parents that were not linked themselves', async () => {
    const keys = Array.from({ length: 120 }, (_, i) => `PROJ-${i + 1}`);
    const pullRequests = keys.map((key, i) => pullRequest(i + 1, { title: `${key} change` }));
    // PROJ-1 and PROJ-2 have parents outside the linked issues (PROJ-500 twice, PROJ-501), PROJ-3 has a linked parent
    const issues = keys.map(key => issue(key, { parent: { 'PROJ-1': 'PROJ-500', 'PROJ-2': 'PROJ-500', 'PROJ-3': 'PROJ-4', 'PROJ-5': 'PROJ-501' }[key] ?? null }));
    const parents = [issue('PROJ-500', { type: 'Epic', fixVersions: [version('1.0')] }), issue('PROJ-501', { type: 'Story', parent: 'PROJ-600' })];
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [pullRequests] }, issues, parents }));
    const data = await buildSelectionData('P', project);
    const searches = urlsMatching(requests, /search\/jql/).map(jqlOf).filter(jql => !jql.includes('In Review'));
    assert.equal(searches.length, 4);
    assert.deepEqual(searches.slice(0, 3).map(jql => jql.match(/^issueKey in \(([^)]*)\) AND project in \(PROJ,OTHER\)$/)[1].split(',').length), [50, 50, 20]);
    assert.equal(searches[0].split(',')[0], 'issueKey in (PROJ-1');
    assert.equal(searches[3], 'key IN (PROJ-500,PROJ-501)'); // each missing parent once, linked parents not asked again
    const fields = url => new URL(url).searchParams.get('fields');
    const searchUrls = urlsMatching(requests, /search\/jql/).filter(url => !jqlOf(url).includes('In Review'));
    assert.equal(fields(searchUrls[0]), 'key,summary,status,priority,fixVersions,assignee,parent,issuetype,issuelinks');
    assert.equal(fields(searchUrls[3]), 'key,summary,issuetype,fixVersions,parent');
    assert.equal(requests.find(r => r.url.includes('issueKey%20in')).options.headers.Authorization, `Basic ${jiraAuth}`);
    assert.deepEqual(data.jiraIssuesDetails.slice(-2).map(i => [i.key, i.fields.issuetype.name]), [['PROJ-500', 'Epic'], ['PROJ-501', 'Story']]);
    assert.equal(data.jiraIssuesDetails.length, 122);
    assert.match(logs.performance.find(line => line.includes('Parent issues fetch')), /^fetchJiraIssuesDetails - Parent issues fetch \(2\) - Duration: \d+ms$/);
});

test('an issue without fix versions inherits the fix versions of its parent, epic to story to sub-task', async () => {
    const v2 = version('2.0');
    const issues = [
        issue('PROJ-10', { type: 'Story', parent: 'PROJ-1', fixVersions: [] }), // the story, before its sub-task
        issue('PROJ-11', { type: 'Sub-task', parent: 'PROJ-10', fixVersions: [] }),
        issue('PROJ-12', { type: 'Sub-task', parent: 'PROJ-10', fixVersions: [version('3.0')] }), // keeps its own
        issue('PROJ-13', { type: 'Sub-task', parent: 'PROJ-14', fixVersions: [] }) // its parent has none either
    ];
    const parents = [issue('PROJ-1', { type: 'Epic', fixVersions: [v2] }), issue('PROJ-14', { type: 'Story', fixVersions: [] })];
    const pullRequests = [10, 11, 12, 13].map(n => pullRequest(n, { title: `PROJ-${n} change` }));
    const { buildSelectionData } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [pullRequests] }, issues, parents }));
    const data = await buildSelectionData('P', project);
    const versions = Object.fromEntries(data.jiraIssuesDetails.map(i => [i.key, i.fields.fixVersions.map(v => v.name)]));
    assert.deepEqual(versions, { 'PROJ-10': ['2.0'], 'PROJ-11': ['2.0'], 'PROJ-12': ['3.0'], 'PROJ-13': [], 'PROJ-1': ['2.0'], 'PROJ-14': [] });
});

test('the orphaned issues are the ones in review without a pull request, every page of them, with the fields of the filters', async () => {
    const linked = issue('PROJ-1'), orphans = Array.from({ length: 119 }, (_, i) => issue(`OTHER-${i + 2}`));
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [linked], inReview: [linked, ...orphans]
    }));
    const data = await buildSelectionData('P', project);
    // Both pages, in order, the linked one dropped; no approver without the approval fields configured
    assert.deepEqual(data.orphanedIssues, orphans.map(orphan => ({ ...orphan, fields: { ...orphan.fields, approvers: [], approvedBy: [], issueLinks: [] } })));
    const urls = urlsMatching(requests, /In%20Review/);
    assert.deepEqual(urls.map(url => new URL(url).searchParams.get('nextPageToken')), [null, 'page-100']);
    for (const url of urls) {
        assert.equal(jqlOf(url), 'project in (PROJ,OTHER) AND status = "In Review" ORDER BY priority DESC, updated DESC');
        assert.equal(new URL(url).searchParams.get('fields'), 'key,summary,status,priority,fixVersions,assignee,parent,issuetype,updated,issuelinks');
        assert.equal(new URL(url).searchParams.get('maxResults'), '100');
    }
    assert.ok(logs.access.includes('Found 119 orphaned issues in review status'));
});

test('the approvers of the orphaned issues are requested through the configured fields and renamed approvers and approvedBy (#146)', async () => {
    const ann = { accountId: 'ann-id', displayName: 'Ann' }, bob = { accountId: 'bob-id', displayName: 'Bob' };
    const reviewed = issue('OTHER-2'), unset = issue('OTHER-3');
    reviewed.fields.customfield_1 = [ann, bob];
    reviewed.fields.customfield_2 = [bob];
    unset.fields.customfield_1 = null; // Jira's value of an empty user picker
    unset.fields.customfield_2 = null;
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [issue('PROJ-1')], inReview: [reviewed, unset]
    }), { approvalFields: { approvers: 'customfield_1', approvedBy: 'customfield_2' } });
    const data = await buildSelectionData('P', project);
    const [url] = urlsMatching(requests, /In%20Review/);
    assert.equal(new URL(url).searchParams.get('fields'), 'key,summary,status,priority,fixVersions,assignee,parent,issuetype,updated,issuelinks,customfield_1,customfield_2');
    assert.deepEqual(data.orphanedIssues.map(orphan => orphan.fields), [
        { ...issue('OTHER-2').fields, approvers: [ann, bob], approvedBy: [bob], issueLinks: [] },
        { ...issue('OTHER-3').fields, approvers: [], approvedBy: [], issueLinks: [] }
    ]); // the site's field ids are gone
    // An approval changes the hash: the page repaints
    reviewed.fields.customfield_2 = [ann, bob];
    assert.notEqual((await buildSelectionData('P', project)).dataHash, data.dataHash);
});

test('a configured field that is not a list of users still gives arrays of users: a single user is a list of one, anything else is dropped (#146)', async () => {
    const ann = { accountId: 'ann-id', displayName: 'Ann' };
    const single = issue('OTHER-2'), text = issue('OTHER-3');
    single.fields.customfield_1 = ann; // a single-user picker
    single.fields.customfield_2 = [ann, null, 'Bob'];
    text.fields.customfield_1 = 'Ann and Bob'; // a text field named by mistake
    text.fields.customfield_2 = { value: 'Yes' }; // a select field: an object, kept, and left out by the page for want of a name
    const { buildSelectionData } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [issue('PROJ-1')], inReview: [single, text]
    }), { approvalFields: { approvers: 'customfield_1', approvedBy: 'customfield_2' } });
    const data = await buildSelectionData('P', project);
    assert.deepEqual(data.orphanedIssues.map(orphan => [orphan.fields.approvers, orphan.fields.approvedBy]), [
        [[ann], [ann]],
        [[], [{ value: 'Yes' }]]
    ]);
});

test('normalizeIssueLinks: one entry per link, the phrase of its direction, Jira\'s order, the status trimmed', () => {
    const blocks = { id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
    const relates = { id: '2', name: 'Relates', inward: 'relates to', outward: 'relates to' };
    const status = (name, key) => ({ self: 'x', iconUrl: 'y', name, id: '3', statusCategory: { id: 4, key, colorName: 'yellow' } });
    const linked = (key, summary, s) => ({ id: '9', key, self: 'z', fields: { summary, status: s, priority: { name: 'High' }, issuetype: { name: 'Bug' } } });
    assert.deepEqual(normalizeIssueLinks([
        { id: 'a', type: blocks, inwardIssue: linked('PROJ-98', 'Renderer', status('In Progress', 'indeterminate')) },
        { id: 'b', type: blocks, outwardIssue: linked('PROJ-130', 'Mail', status('Done', 'done')) },
        { id: 'c', type: relates, outwardIssue: linked('OTHER-4', 'Fonts', undefined) }
    ]), [
        { type: 'Blocks', direction: 'inward', phrase: 'is blocked by', key: 'PROJ-98', summary: 'Renderer', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
        { type: 'Blocks', direction: 'outward', phrase: 'blocks', key: 'PROJ-130', summary: 'Mail', status: { name: 'Done', statusCategory: { key: 'done' } } },
        { type: 'Relates', direction: 'outward', phrase: 'relates to', key: 'OTHER-4', summary: 'Fonts', status: null }
    ]);
});

test('normalizeIssueLinks skips a link without a type name, a phrase or an issue key, and gives [] for anything but a list', () => {
    const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
    assert.deepEqual(normalizeIssueLinks([
        { type: { inward: 'x', outward: 'y' }, inwardIssue: { key: 'PROJ-1', fields: {} } },
        { type: { name: 'Odd', outward: 'odd' }, inwardIssue: { key: 'PROJ-2', fields: {} } },
        { type: blocks, inwardIssue: { fields: {} } },
        { type: blocks },
        null
    ]), []);
    for (const value of [undefined, null, 'text', {}]) assert.deepEqual(normalizeIssueLinks(value), []);
});

test('the links of the linked and the orphaned issues are normalized into issueLinks, and a new link changes the hash', async () => {
    const blocks = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
    const linkedIssue = issue('PROJ-1'), orphan = issue('OTHER-2');
    linkedIssue.fields.issuelinks = [{ type: blocks, inwardIssue: { key: 'PROJ-98', fields: { summary: 'Renderer', status: { name: 'To Do', statusCategory: { key: 'new' } } } } }];
    // orphan has no issuelinks field at all: a site with issue linking off
    const atlassian = fakeAtlassian({ pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [linkedIssue], inReview: [orphan] });
    const { buildSelectionData } = setUp(atlassian);
    const data = await buildSelectionData('P', project);
    const details = data.jiraIssuesDetails.find(i => i.key === 'PROJ-1');
    assert.equal('issuelinks' in details.fields, false);
    assert.deepEqual(details.fields.issueLinks, [{ type: 'Blocks', direction: 'inward', phrase: 'is blocked by', key: 'PROJ-98', summary: 'Renderer', status: { name: 'To Do', statusCategory: { key: 'new' } } }]);
    assert.deepEqual(data.orphanedIssues[0].fields.issueLinks, []);
    linkedIssue.fields.issuelinks.push({ type: blocks, outwardIssue: { key: 'PROJ-130', fields: { summary: 'Mail' } } });
    assert.notEqual((await buildSelectionData('P', project)).dataHash, data.dataHash);
});

test('the parents of the orphaned issues are fetched with the parents of the linked issues, once, and their fix versions inherited', async () => {
    const linked = issue('PROJ-1', { type: 'Sub-task', parent: 'PROJ-100', fixVersions: [] });
    const orphans = [
        issue('PROJ-2', { type: 'Sub-task', parent: 'PROJ-100', fixVersions: [] }), // the parent of the linked issue too
        issue('PROJ-3', { type: 'Sub-task', parent: 'PROJ-200', fixVersions: [] }), // a parent without fix versions
        issue('PROJ-4', { type: 'Story', parent: 'PROJ-300', fixVersions: [version('3.0')] }) // keeps its own
    ];
    const parents = [
        issue('PROJ-100', { type: 'Story', fixVersions: [version('2.0')] }),
        issue('PROJ-200', { type: 'Story', fixVersions: [] }),
        issue('PROJ-300', { type: 'Epic', fixVersions: [version('4.0')] })
    ];
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [linked], parents, inReview: [linked, ...orphans]
    }));
    const data = await buildSelectionData('P', project);
    const searches = urlsMatching(requests, /search\/jql/).map(jqlOf);
    assert.deepEqual(searches.filter(jql => jql.startsWith('key IN')), ['key IN (PROJ-100,PROJ-200,PROJ-300)']); // one request, each parent once
    // The orphaned search runs before the details: that is what lets one parent request serve both
    assert.ok(searches.findIndex(jql => jql.includes('In Review')) < searches.findIndex(jql => jql.startsWith('issueKey in')));
    // The parent-only entries land with the linked issues, where the frontend looks them up
    assert.deepEqual(data.jiraIssuesDetails.map(i => i.key), ['PROJ-1', 'PROJ-100', 'PROJ-200', 'PROJ-300']);
    assert.deepEqual(data.jiraIssuesDetails[0].fields.fixVersions.map(v => v.name), ['2.0']);
    const versions = data.orphanedIssues.map(i => [i.key, i.fields.fixVersions.map(v => v.name)]);
    assert.deepEqual(versions, [['PROJ-2', ['2.0']], ['PROJ-3', []], ['PROJ-4', ['3.0']]]);
});

test('a parent that is itself an orphaned issue is not requested again nor added to the details', async () => {
    // The story PROJ-50 is in review with no pull request while its sub-task PROJ-1 has one
    const linked = issue('PROJ-1', { type: 'Sub-task', parent: 'PROJ-50', fixVersions: [] });
    const story = issue('PROJ-50', { type: 'Story', parent: 'PROJ-900', fixVersions: [version('5.0')] });
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [linked], parents: [issue('PROJ-900', { type: 'Epic' })], inReview: [story]
    }));
    const data = await buildSelectionData('P', project);
    const searches = urlsMatching(requests, /search\/jql/).map(jqlOf);
    assert.deepEqual(searches.filter(jql => jql.startsWith('key IN')), ['key IN (PROJ-900)']); // the story's epic, not the story
    assert.deepEqual(data.jiraIssuesDetails.map(i => i.key), ['PROJ-1', 'PROJ-900']);
    assert.deepEqual(data.orphanedIssues.map(i => i.key), ['PROJ-50']);
    assert.deepEqual(data.jiraIssuesDetails[0].fields.fixVersions.map(v => v.name), ['5.0']); // inherited from the orphaned story all the same
});

test('a failed parent request is logged and leaves the issues without their parents', async () => {
    const linked = issue('PROJ-1', { type: 'Sub-task', parent: 'PROJ-100', fixVersions: [] });
    const { buildSelectionData, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [linked],
        intercept: url => (jqlOf(url)?.startsWith('key IN') ? new Response('', { status: 502 }) : undefined)
    }));
    const data = await buildSelectionData('P', project);
    assert.deepEqual(data.jiraIssuesDetails.map(i => i.key), ['PROJ-1']); // no parent-only entry, the build goes on
    assert.deepEqual(data.jiraIssuesDetails[0].fields.fixVersions, []);
    assert.deepEqual(data.incomplete, ['parents']);
    assert.deepEqual(logs.error, ['Error fetching parent issues: Request failed with status code 502']);
});

test('the parents are read page by page: more than a page of them all come back', async () => {
    const keys = Array.from({ length: 120 }, (_, i) => `PROJ-${i + 1}`);
    const pullRequests = keys.map((key, i) => pullRequest(i + 1, { title: `${key} change` }));
    const issues = keys.map((key, i) => issue(key, { parent: `PROJ-${1001 + i}` }));
    const parents = keys.map((key, i) => issue(`PROJ-${1001 + i}`, { type: 'Epic' }));
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [pullRequests] }, issues, parents }));
    const data = await buildSelectionData('P', project);
    const parentUrls = urlsMatching(requests, /search\/jql/).filter(url => jqlOf(url).startsWith('key IN'));
    assert.deepEqual(parentUrls.map(url => [new URL(url).searchParams.get('maxResults'), new URL(url).searchParams.get('nextPageToken')]), [['100', null], ['100', 'page-100']]);
    assert.equal(data.jiraIssuesDetails.length, 240); // 120 linked issues, then their 120 parents
});

test('a rate-limit pause ends the build from a fetcher that otherwise goes on after a failure, without an error line', async () => {
    const fetchers = {
        parents: url => jqlOf(url)?.startsWith('key IN'),
        boards: url => url.includes('projectKeyOrId=PROJ'),
        'sprints of a board': url => /\/board\/1\/sprint/.test(url),
        'sprint issues': url => url.includes('sprint%20in%20'),
        'sprint field': url => url.endsWith('/rest/api/3/field'),
        'commit counts': url => url.includes('/commits?')
    };
    for (const [name, matches] of Object.entries(fetchers)) {
        const { buildSelectionData, logs } = setUp(fakeAtlassian({
            pullRequests: { 'repo-a': [[pullRequest(1)]] },
            issues: [issue('PROJ-1', { parent: 'PROJ-100' })],
            parents: [issue('PROJ-100', { type: 'Epic' })],
            boards: { PROJ: [{ id: 1, name: 'Board 1' }] },
            sprints: { 1: [{ id: 7, name: 'Sprint 7' }] },
            sprintIssues: { 7: ['PROJ-1'] },
            intercept: url => {
                if (matches(url)) throw new RateLimitError();
                return undefined;
            }
        }));
        await assert.rejects(buildSelectionData('P', project), RateLimitError, name);
        assert.deepEqual(logs.error, [], name);
    }
});

test('the active sprints of every scrum board of each Jira project, once each, and their issues from one search, 100 at a time, each issue in the active sprints its field lists', async () => {
    const shared = { id: 7, name: 'Sprint 7', state: 'active' };
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }, { id: 2, name: 'Board 2' }], OTHER: [{ id: 3, name: 'Board 3' }] },
        sprints: { 1: [shared, { id: 8, name: 'Sprint 8' }], 2: [shared], 3: [{ id: 9, name: 'Sprint 9' }] },
        // PROJ-3 is in sprints 7 and 8; PROJ-4 was in sprint 99, closed; sprint 9 has no issue
        sprintIssues: { 7: Array.from({ length: 150 }, (_, i) => `PROJ-${i}`), 8: ['OTHER-1', 'PROJ-3'], 99: ['PROJ-4'] }
    }));
    const data = await buildSelectionData('P', project);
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
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-1'] }
    }));
    const lookups = () => urlsMatching(requests, /\/rest\/api\/3\/field$/).length;
    const noSprint = await buildSelectionData('P', { ...project, jiraProjects: ['OTHER'] }); // no board, no sprint
    assert.deepEqual(noSprint.sprintIssues, {});
    assert.equal(lookups(), 0);
    assert.equal(urlsMatching(requests, /sprint%20(in|%3D)%20/).length, 0); // no search either
    await Promise.all([buildSelectionData('P', project), buildSelectionData('Q', project)]);
    await buildSelectionData('P', project);
    assert.equal(lookups(), 1);
    assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 3);
});

test('a site without the sprint field: looked up once, logged once, every build searches sprint by sprint', async () => {
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        fields: [{ id: 'summary', name: 'Summary', custom: false, schema: { type: 'string', system: 'summary' } }],
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }, { id: 8, name: 'Sprint 8' }] }, sprintIssues: { 7: ['PROJ-1'] }
    }));
    const first = await buildSelectionData('P', project);
    await buildSelectionData('P', project);
    assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 1);
    assert.deepEqual(urlsMatching(requests, /sprint%20%3D/).map(jqlOf), [
        'sprint = 7 AND project in (PROJ,OTHER)', 'sprint = 8 AND project in (PROJ,OTHER)',
        'sprint = 7 AND project in (PROJ,OTHER)', 'sprint = 8 AND project in (PROJ,OTHER)'
    ]);
    assert.deepEqual(first.sprintIssues, { 7: ['PROJ-1'], 8: [] });
    assert.deepEqual(first.incomplete, []);
    assert.deepEqual(logs.error, ['No sprint field (com.pyxis.greenhopper.jira:gh-sprint) among the Jira fields: one search per sprint']);
});

test('sprint by sprint, the fallback: every page of each sprint, 100 at a time; a failed page keeps the pages read and records the gap, the next sprint still searched; a rate-limit pause ends the build', async () => {
    const noSprintField = 'No sprint field (com.pyxis.greenhopper.jira:gh-sprint) among the Jira fields: one search per sprint';
    const site = intercept => setUp(fakeAtlassian({
        fields: [],
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }, { id: 8, name: 'Sprint 8' }] },
        sprintIssues: { 7: Array.from({ length: 150 }, (_, i) => `PROJ-${i}`), 8: ['OTHER-1'] },
        intercept
    }));

    const paged = site();
    const data = await paged.buildSelectionData('P', project);
    const params = url => ['jql', 'nextPageToken', 'maxResults'].map(name => new URL(url).searchParams.get(name));
    assert.deepEqual(urlsMatching(paged.requests, /sprint%20%3D/).map(params), [
        ['sprint = 7 AND project in (PROJ,OTHER)', null, '100'],
        ['sprint = 7 AND project in (PROJ,OTHER)', 'page-100', '100'], // the token of the first page, since it was not the last
        ['sprint = 8 AND project in (PROJ,OTHER)', null, '100']
    ]);
    assert.deepEqual(data.sprintIssues, { 7: Array.from({ length: 150 }, (_, i) => `PROJ-${i}`), 8: ['OTHER-1'] });
    assert.deepEqual(data.incomplete, []);

    const failing = site(url => (url.includes('sprint%20%3D%207') && url.includes('nextPageToken') ? new Response('', { status: 502 }) : undefined));
    const partial = await failing.buildSelectionData('P', project);
    assert.deepEqual(partial.sprintIssues, { 7: Array.from({ length: 100 }, (_, i) => `PROJ-${i}`), 8: ['OTHER-1'] });
    assert.deepEqual(partial.incomplete, ['sprints']);
    assert.deepEqual(failing.logs.error, [noSprintField, 'Error fetching issues for sprint 7: Request failed with status code 502']);

    const paused = site(url => {
        if (url.includes('sprint%20%3D%208')) throw new RateLimitError();
        return undefined;
    });
    await assert.rejects(paused.buildSelectionData('P', project), RateLimitError);
    assert.deepEqual(paused.logs.error, [noSprintField]); // the lookup's line only: no error line for the pause
});

test('a failed lookup of the sprint field falls back to one search per sprint for that build, no gap, and is tried again at the next build', async () => {
    let failures = 1;
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-1'] },
        intercept: url => (url.endsWith('/rest/api/3/field') && failures-- > 0 ? new Response('', { status: 503 }) : undefined)
    }));
    const first = await buildSelectionData('P', project);
    assert.deepEqual(first.sprintIssues, { 7: ['PROJ-1'] });
    assert.deepEqual(first.incomplete, []);
    assert.deepEqual(logs.error, ['Error looking up the sprint field: Request failed with status code 503']);
    assert.equal(urlsMatching(requests, /sprint%20%3D/).length, 1);
    const second = await buildSelectionData('P', project);
    assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 2);
    assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 1);
    assert.equal(second.dataHash, first.dataHash); // the same data either way
});

test('a sprint field whose values name none of the sprints searched is dropped until a restart: that build and the next search sprint by sprint', async () => {
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-1', 'PROJ-2'] },
        // The field of an older Jira: text, not objects
        intercept: url => (jqlOf(url)?.startsWith('sprint in')
            ? new Response(JSON.stringify({ issues: [{ key: 'PROJ-1', fields: { [sprintFieldId]: ['com.atlassian.greenhopper.service.sprint.Sprint@1[id=7,state=ACTIVE]'] } }], isLast: true }), { status: 200 })
            : undefined)
    }));
    const first = await buildSelectionData('P', project);
    assert.deepEqual(first.sprintIssues, { 7: ['PROJ-1', 'PROJ-2'] });
    assert.deepEqual(first.incomplete, []);
    await buildSelectionData('P', project);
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
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        boards: { PROJ: [{ id: 1, name: 'Board 1', type: 'scrum', self: 'https://example.test/board/1' }] },
        sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }
    }));
    await buildSelectionData('P', project, entries);
    assert.deepEqual(stored, { PROJ: [{ id: 1, name: 'Board 1' }], OTHER: [] });
    await buildSelectionData('P', project, entries);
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
        const { buildSelectionData, requests } = setUp(fakeAtlassian({ boards, sprints, sprintIssues }));
        const build = () => getCachedSelectionData('FIGURE_JIRA', entries => buildSelectionData('FIGURE_JIRA', secollab, entries));
        const first = await build();
        mock.timers.tick(121 * 1000); // the project entry expired, the boards entries kept
        await build();
        assert.equal(urlsMatching(requests, /board\?projectKeyOrId/).length, 3); // at the first build only
        assert.equal(urlsMatching(requests, /\/sprint\?state=active/).length, 6); // each board, at each build
        assert.equal(urlsMatching(requests, /sprint%20in%20/).length, 8); // 4 per build
        assert.equal(urlsMatching(requests, /\/rest\/api\/3\/field$/).length, 1);
        assert.equal(Object.values(first.sprintIssues).flat().length, 367);

        const perSprint = setUp(fakeAtlassian({ boards, sprints, sprintIssues, fields: [] })); // today's way
        await perSprint.buildSelectionData('FIGURE_JIRA', secollab);
        assert.equal(urlsMatching(perSprint.requests, /sprint%20%3D/).length, 7);
    } finally {
        mock.timers.reset();
    }
});

const commitsUrls = requests => urlsMatching(requests, /\/commits\?/);

test('the commit counts are remembered per repository: a project sharing a repository with another fetches none for its pull requests', async () => {
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1, { repo: 'repo-a' })]], 'repo-b': [[pullRequest(2, { repo: 'repo-b' })]], 'repo-c': [[pullRequest(3, { repo: 'repo-c' })]] },
        commits: (repo, include) => (include.startsWith('feat') ? 4 : 1)
    }));
    const projectA = { ...project, repositories: ['repo-a', 'repo-c'] }, projectB = { ...project, repositories: ['repo-b', 'repo-c'] };
    const first = await buildSelectionData('A', projectA);
    assert.equal(commitsUrls(requests).length, 4);
    await buildSelectionData('B', projectB);
    assert.equal(commitsUrls(requests).length, 6); // repo-b's pull request only: repo-c's counts are known
    assert.ok(logs.performance.includes('Commit counts for selection B - repo-b: 1 fetched, 0 shared, 0 kept; repo-c: 0 fetched, 0 shared, 1 kept'));
    await new Promise(resolve => setTimeout(resolve, 2));
    const third = await buildSelectionData('A', projectA);
    assert.equal(commitsUrls(requests).length, 6); // B replaced repo-b's and repo-c's counts, never repo-a's
    assert.notEqual(third, first); // a new response each build, with a new time
    assert.ok(Date.parse(third.lastRefreshTime) > Date.parse(first.lastRefreshTime));
    assert.deepEqual(third.pullRequests.map(pr => [pr.commitsAhead, pr.commitsBehind]), [[4, 1], [4, 1]]);
    assert.equal(third.dataHash, first.dataHash);
});

test('a Jira change alone fetches no commit count; a moved commit fetches the counts of its pull request only', async () => {
    let count = 2;
    const pullRequests = { 'repo-a': [[pullRequest(1), pullRequest(2)]] };
    const issues = [issue('PROJ-1'), issue('PROJ-2')];
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests, issues, commits: () => count }));
    const oneRepository = { ...project, repositories: ['repo-a'] };
    const first = await buildSelectionData('P', oneRepository);
    assert.deepEqual(commitsUrls(requests).sort(), [
        `${bitbucket('repo-a')}/commits?include=feat-1&exclude=master&pagelen=100`,
        `${bitbucket('repo-a')}/commits?include=feat-2&exclude=master&pagelen=100`,
        `${bitbucket('repo-a')}/commits?include=master&exclude=feat-1&pagelen=100`,
        `${bitbucket('repo-a')}/commits?include=master&exclude=feat-2&pagelen=100`
    ]);

    // An issue moved: the hash changes, the counts stay
    count = 5;
    issues[0] = issue('PROJ-1', { summary: 'Moved to review' });
    const second = await buildSelectionData('P', oneRepository);
    assert.notEqual(second.dataHash, first.dataHash);
    assert.equal(commitsUrls(requests).length, 4);
    assert.deepEqual(second.pullRequests.map(pr => [pr.commitsAhead, pr.commitsBehind]), [[2, 2], [2, 2]]);

    // A push to the source branch of the first pull request: its two counts only
    pullRequests['repo-a'][0][0] = pullRequest(1, { hash: 's1-moved' });
    const third = await buildSelectionData('P', oneRepository);
    assert.deepEqual(commitsUrls(requests).slice(4), [
        `${bitbucket('repo-a')}/commits?include=feat-1&exclude=master&pagelen=100`,
        `${bitbucket('repo-a')}/commits?include=master&exclude=feat-1&pagelen=100`
    ]);
    assert.deepEqual(third.pullRequests.map(pr => [pr.commitsAhead, pr.commitsBehind]), [[5, 5], [2, 2]]);
});

test('a failed count is fetched again at the next build, and so is a pull request without its commit hashes', async () => {
    let failures = 1;
    const withoutHashes = pullRequest(2);
    delete withoutHashes.destination.commit;
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1), withoutHashes]] },
        commits: () => 3,
        intercept: url => (url.includes('include=feat-1') && failures-- > 0 ? new Response('', { status: 500 }) : undefined)
    }));
    const oneRepository = { ...project, repositories: ['repo-a'] };
    const first = await buildSelectionData('P', oneRepository);
    assert.deepEqual(first.pullRequests.map(pr => [pr.commitsAhead, pr.commitsBehind]), [[null, 3], [3, 3]]);
    const second = await buildSelectionData('P', oneRepository);
    assert.deepEqual(second.pullRequests.map(pr => [pr.commitsAhead, pr.commitsBehind]), [[3, 3], [3, 3]]);
    assert.notEqual(second.dataHash, first.dataHash); // the hash covers the counts: the page renders the count fetched again
    assert.equal(commitsUrls(requests).length, 8); // both pull requests twice
    await buildSelectionData('P', oneRepository);
    assert.equal(commitsUrls(requests).filter(url => url.includes('feat-1')).length, 4); // the first one is now remembered
    assert.equal(commitsUrls(requests).filter(url => url.includes('feat-2')).length, 6); // not the one without hashes
});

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

test('a build ended by a rate-limit pause keeps the counts it fetched for the next build', async () => {
    let paused = true;
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1), pullRequest(2), pullRequest(3)]] },
        commits: () => 1,
        intercept: url => {
            if (paused && url.includes('feat-3')) throw new RateLimitError();
            return undefined;
        }
    }), { maxConcurrentCommitRequests: 1 });
    const oneRepository = { ...project, repositories: ['repo-a'] };
    await assert.rejects(buildSelectionData('P', oneRepository), RateLimitError);
    paused = false;
    const before = commitsUrls(requests).length;
    const data = await buildSelectionData('P', oneRepository);
    assert.deepEqual(commitsUrls(requests).slice(before).map(url => new URL(url).searchParams.get('include')), ['feat-3', 'master']);
    assert.deepEqual(data.pullRequests.map(pr => pr.commitsAhead), [1, 1, 1]);
});

test('the branch names are escaped in the commits requests', async () => {
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1, { source: 'fix/a&b#1+c', destination: 'release/2.0' })]] },
        commits: (repo, include) => (include === 'fix/a&b#1+c' ? 2 : 0)
    }));
    const data = await buildSelectionData('P', { ...project, repositories: ['repo-a'] });
    assert.deepEqual(commitsUrls(requests), [
        `${bitbucket('repo-a')}/commits?include=fix%2Fa%26b%231%2Bc&exclude=release%2F2.0&pagelen=100`,
        `${bitbucket('repo-a')}/commits?include=release%2F2.0&exclude=fix%2Fa%26b%231%2Bc&pagelen=100`
    ]);
    assert.equal(data.pullRequests[0].commitsAhead, 2);
});

test('a request that hangs fails the build after the timeout instead of holding it', async () => {
    const atlassian = fakeAtlassian();
    const hanging = {
        requests: atlassian.requests,
        fetch: (url, options) => (url.includes('/pullrequests')
            ? new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)))
            : atlassian.fetch(url, options))
    };
    const { buildSelectionData } = setUp(hanging, { timeoutMs: 20 });
    await assert.rejects(buildSelectionData('P', project), { name: 'TimeoutError' });
});

test('no more commit requests at once than the limit', async () => {
    const atlassian = fakeAtlassian({ pullRequests: { 'repo-a': [Array.from({ length: 10 }, (_, i) => pullRequest(i + 1))] } });
    let inFlight = 0, maxInFlight = 0;
    const tracked = {
        requests: atlassian.requests,
        fetch: async (url, options) => {
            if (!url.includes('/commits?')) return atlassian.fetch(url, options);
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            await new Promise(resolve => setImmediate(resolve));
            inFlight--;
            return atlassian.fetch(url, options);
        }
    };
    const { buildSelectionData, requests } = setUp(tracked, { maxConcurrentCommitRequests: 3 });
    await buildSelectionData('P', { ...project, repositories: ['repo-a'] });
    assert.equal(commitsUrls(requests).length, 20);
    assert.equal(maxInFlight, 3);
});

test('a repository\'s known counts are replaced by those of its pull requests in the build: a merged pull request\'s counts go', async () => {
    const listed = [pullRequest(1), pullRequest(2)];
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [listed] }, commits: () => 2 }));
    const oneRepository = { ...project, repositories: ['repo-a'] };
    await buildSelectionData('P', oneRepository);
    listed.pop(); // pull request 2 merged
    await buildSelectionData('P', oneRepository);
    assert.equal(commitsUrls(requests).length, 4);
    listed.push(pullRequest(2)); // listed again with the same commits
    await buildSelectionData('P', oneRepository);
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
    const { buildSelectionData, requests, logs } = setUp(holding, { maxConcurrentCommitRequests: 20 });
    const builds = Promise.all([
        buildSelectionData('A', { ...project, repositories: ['repo-a', 'repo-c'] }),
        buildSelectionData('B', { ...project, repositories: ['repo-b', 'repo-c'] })
    ]);
    await untilHeld(holding, 10); // A: 1, 3, 4; B: 2, 4 (3 shared)
    holding.release();
    const [a, b] = await builds;
    assert.equal(commitsUrls(requests).length, 10); // 12 without the sharing
    assert.equal(commitsUrls(requests).filter(url => url.includes('feat-3')).length, 2);
    assert.equal(commitsUrls(requests).filter(url => url.includes('feat-4')).length, 4); // no key, nothing shared
    assert.deepEqual([a, b].map(data => data.pullRequests.find(pr => pr.id === 3)).map(pr => [pr.commitsAhead, pr.commitsBehind]), [[3, 3], [3, 3]]);
    assert.ok(logs.performance.includes('Commit counts for selection B - repo-b: 1 fetched, 0 shared, 0 kept; repo-c: 1 fetched, 1 shared, 0 kept'));
});

test('a failed count in flight reaches every build awaiting it, none sends it again, the next build does', async () => {
    let failures = 1;
    const holding = holdingCommits(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1, { repo: 'repo-a' })]], 'repo-b': [[pullRequest(2, { repo: 'repo-b' })]], 'repo-c': [[pullRequest(3, { repo: 'repo-c' })]] },
        commits: () => 3,
        intercept: url => (url.includes('include=feat-3') && failures-- > 0 ? new Response('', { status: 500 }) : undefined)
    }));
    const { buildSelectionData, requests } = setUp(holding);
    const projectA = { ...project, repositories: ['repo-a', 'repo-c'] };
    const builds = Promise.all([buildSelectionData('A', projectA), buildSelectionData('B', { ...project, repositories: ['repo-b', 'repo-c'] })]);
    await untilHeld(holding, 6);
    holding.release();
    const [a, b] = await builds;
    assert.deepEqual([a, b].map(data => data.pullRequests.find(pr => pr.id === 3)).map(pr => [pr.commitsAhead, pr.commitsBehind]), [[null, 3], [null, 3]]);
    assert.equal(commitsUrls(requests).filter(url => url.includes('include=feat-3')).length, 1);
    await buildSelectionData('A', projectA);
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
        const { buildSelectionData, logs } = setUp(holding);
        const builds = Promise.allSettled([
            buildSelectionData('A', { ...project, repositories: ['repo-a', 'repo-c'] }),
            buildSelectionData('B', { ...project, repositories: ['repo-b', 'repo-c'] })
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
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[pullRequest(1)], [pullRequest(2)]] }, commits: () => 1 }));
    const first = await buildSelectionData('P', project, entries);
    assert.deepEqual(read, ['repo-a', 'repo-b']);
    assert.deepEqual(urlsMatching(requests, /pullrequests/), [pullRequestsUrl('repo-a'), `${pullRequestsUrl('repo-a')}&page=2`]); // repo-b came from its entry
    assert.deepEqual(first.pullRequests.map(pr => pr.id), [1, 2, 7]);
    const second = await buildSelectionData('P', project, entries);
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
    await today.buildSelectionData('SECOLLAB', secollab);
    await today.buildSelectionData('OSLC', oslc);
    assert.equal(urlsMatching(today.requests, /pullrequests/).length, 8);

    const cached = setUp(fakeAtlassian({ pullRequests: listings }));
    await getCachedSelectionData('FIGURE_SECOLLAB', entries => cached.buildSelectionData('FIGURE_SECOLLAB', secollab, entries));
    assert.equal(commitsUrls(cached.requests).length, 206); // 103 pull requests, two counts each
    await getCachedSelectionData('FIGURE_OSLC', entries => cached.buildSelectionData('FIGURE_OSLC', oslc, entries));
    assert.equal(urlsMatching(cached.requests, /pullrequests/).length, 7);
    assert.equal(urlsMatching(cached.requests, /\/products\.web\.oslc\/pullrequests/).length, 1);
    assert.equal(commitsUrls(cached.requests).length, 210); // products.web.common's and products.oslc's only
});

test('the sprints are fetched alongside the pull requests and the issues, not after them', async () => {
    const { buildSelectionData, requests } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)], [pullRequest(2)]] },
        boards: { PROJ: [{ id: 1, name: 'Board 1' }] },
        sprints: { 1: [{ id: 7, name: 'Sprint 7' }] },
        sprintIssues: { 7: ['PROJ-1'] }
    }));
    const data = await buildSelectionData('P', project);
    const urls = requests.map(request => request.url);
    assert.ok(urls.findIndex(url => url.includes('/agile/')) < urls.findIndex(url => url.includes('&page=2')));
    assert.deepEqual(data.sprintIssues, { 7: ['PROJ-1'] });
});

test('a failed commits request leaves the count null and is logged; a failed pull-request page fails the build', async () => {
    const failing = fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        intercept: url => (url.includes('/commits?include=feat-1') ? new Response('', { status: 500, statusText: 'Internal Server Error' }) : undefined)
    });
    const { buildSelectionData, logs } = setUp(failing);
    const data = await buildSelectionData('P', project);
    assert.deepEqual([data.pullRequests[0].commitsAhead, data.pullRequests[0].commitsBehind], [null, 0]);
    assert.deepEqual(logs.error, ['Error fetching commits ahead for feat-1 compared to master in repo-a: Request failed with status code 500']);

    const broken = setUp(fakeAtlassian({ intercept: url => (url.includes('/pullrequests') ? new Response('', { status: 401 }) : undefined) }));
    await assert.rejects(broken.buildSelectionData('P', project), { message: 'Request failed with status code 401' });
    // Both repositories are listed at once, both fail
    assert.deepEqual(broken.logs.error, ['Error in fetchPullRequests: Request failed with status code 401', 'Error in fetchPullRequests: Request failed with status code 401']);
});

test('a Jira failure: the sprints of a project are skipped and logged, a failed sprint page ends that sprint, a failed orphan search fails the build', async () => {
    const skipped = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        boards: { PROJ: [{ id: 1, name: 'Board 1' }], OTHER: [{ id: 3, name: 'Board 3' }] },
        sprints: { 1: [{ id: 7, name: 'Sprint 7' }], 3: [{ id: 9, name: 'Sprint 9' }] },
        sprintIssues: { 7: ['PROJ-1'], 9: Array.from({ length: 150 }, (_, i) => `OTHER-${i}`) },
        intercept: url => {
            if (url.includes('projectKeyOrId=PROJ')) throw new Error('boards unreachable');
            if (url.includes('sprint%20in%20') && url.includes('nextPageToken')) return new Response('', { status: 502 });
            return undefined;
        }
    }));
    const data = await skipped.buildSelectionData('P', project);
    assert.deepEqual(data.sprints, [{ id: 9, name: 'Sprint 9' }]);
    assert.equal(data.sprintIssues[9].length, 100); // the first page is kept, the failed second one ends the sprint
    assert.deepEqual(data.incomplete, ['sprints']);
    assert.deepEqual(skipped.logs.error, ['Error fetching sprints for project PROJ: boards unreachable', 'Error fetching the issues of sprints 9: Request failed with status code 502']);
    assert.ok(skipped.logs.access.includes('Retrieved a total of 100 issues for sprint 9'));

    const orphans = setUp(fakeAtlassian({ intercept: url => (url.includes('In%20Review') ? new Response('', { status: 403 }) : undefined) }));
    await assert.rejects(orphans.buildSelectionData('P', project), { message: 'Request failed with status code 403' });
    assert.deepEqual(orphans.logs.error, ['Error fetching orphaned issues: Request failed with status code 403']);
});

test('a boards response without a list skips the project\'s sprints and the build goes on', async () => {
    const { buildSelectionData, logs } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        boards: { OTHER: [{ id: 3, name: 'Board 3' }] },
        sprints: { 3: [{ id: 9, name: 'Sprint 9' }] },
        intercept: url => (url.includes('projectKeyOrId=PROJ') ? new Response('{"total":0}', { status: 200 }) : undefined)
    }));
    const data = await buildSelectionData('P', project);
    assert.deepEqual(data.sprints, [{ id: 9, name: 'Sprint 9' }]);
    assert.deepEqual(data.incomplete, []); // no board is no failure
    assert.deepEqual(logs.error, []);
});

test('boards Jira refuses (400, 403, 404: a project the account cannot browse) are no boards, not a gap, and are kept like an answer; a 5xx is still a gap', async () => {
    const refusal = '{"errorMessages":["You must have the browse project permission to view this project."],"errors":{}}';
    for (const status of [400, 403, 404]) {
        const stored = {};
        const { buildSelectionData, logs, requests } = setUp(fakeAtlassian({
            pullRequests: { 'repo-a': [[pullRequest(1)]] },
            boards: { OTHER: [{ id: 3, name: 'Board 3' }] },
            sprints: { 3: [{ id: 9, name: 'Sprint 9' }] },
            intercept: url => (url.includes('projectKeyOrId=PROJ') ? new Response(refusal, { status }) : undefined)
        }));
        const entries = {
            repository: (repositoryName, listPullRequests) => listPullRequests(),
            boards: async (jiraProject, fetchBoards) => stored[jiraProject] ?? (stored[jiraProject] = await fetchBoards())
        };
        const data = await buildSelectionData('P', project, entries);
        assert.deepEqual(data.sprints, [{ id: 9, name: 'Sprint 9' }], `${status}`);
        assert.deepEqual(data.incomplete, [], `${status}: a refusal is no gap`);
        assert.deepEqual(stored.PROJ, [], `${status}: the refusal is kept as no boards`);
        assert.deepEqual(logs.error, [`Boards of Jira project PROJ refused (Request failed with status code ${status}: ${refusal}): no sprints from it until its boards are asked again`]);
        const boardsRequests = () => requests.filter(({ url }) => url.includes('projectKeyOrId=PROJ')).length;
        await buildSelectionData('P', project, entries);
        assert.equal(boardsRequests(), 1, `${status}: the kept refusal sends no second boards request`);
    }

    const failed = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        boards: { OTHER: [{ id: 3, name: 'Board 3' }] },
        sprints: { 3: [{ id: 9, name: 'Sprint 9' }] },
        intercept: url => (url.includes('projectKeyOrId=PROJ') ? new Response('', { status: 503 }) : undefined)
    }));
    const data = await failed.buildSelectionData('P', project);
    assert.deepEqual(data.incomplete, ['sprints'], 'a 5xx may pass: retried soon');
    assert.deepEqual(failed.logs.error, ['Error fetching sprints for project PROJ: Request failed with status code 503']);
});

test('a failed sprints request of one board skips that board only and is logged; a long Jira error body is cut at 200 characters', async () => {
    const skipped = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        boards: { PROJ: [{ id: 1, name: 'Board 1' }, { id: 2, name: 'Board 2' }], OTHER: [{ id: 3, name: 'Board 3' }] },
        sprints: { 1: [{ id: 7, name: 'Sprint 7' }], 2: [{ id: 8, name: 'Sprint 8' }], 3: [{ id: 9, name: 'Sprint 9' }] },
        intercept: url => (url.includes('/board/2/sprint') ? new Response('', { status: 502 }) : undefined)
    }));
    const data = await skipped.buildSelectionData('P', project);
    assert.deepEqual(data.sprints, [{ id: 7, name: 'Sprint 7' }, { id: 9, name: 'Sprint 9' }]); // the other boards keep their sprints
    assert.deepEqual(data.incomplete, ['sprints']);
    assert.deepEqual(skipped.logs.error, ['Error fetching the sprints of board Board 2 (project PROJ): Request failed with status code 502']);

    const long = setUp(fakeAtlassian({ intercept: url => (url.includes('In%20Review') ? new Response('x'.repeat(500), { status: 500 }) : undefined) }));
    await assert.rejects(long.buildSelectionData('P', project), { message: `Request failed with status code 500: ${'x'.repeat(200)}` });
});

test('a commits request that throws gives a null count; a failed Jira batch fails the build with the body; a failed parents fetch is logged and the build goes on', async () => {
    const thrown = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        intercept: url => { if (url.includes('/commits?include=master')) throw new Error('socket hang up'); }
    }));
    const data = await thrown.buildSelectionData('P', project);
    assert.deepEqual([data.pullRequests[0].commitsAhead, data.pullRequests[0].commitsBehind], [0, null]);
    assert.deepEqual(data.incomplete, []); // a failed count is fetched again at the next build anyway
    assert.deepEqual(thrown.logs.error, ['Error fetching commits ahead for master compared to feat-1 in repo-a: socket hang up']);

    const batch = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        intercept: url => (url.includes('issueKey%20in') ? new Response('{"errorMessages":["bad jql"]}', { status: 400, statusText: 'Bad Request' }) : undefined)
    }));
    await assert.rejects(batch.buildSelectionData('P', project), { message: 'Request failed with status code 400: {"errorMessages":["bad jql"]}' });
    assert.deepEqual(batch.logs.error, ['Error in fetchJiraIssuesDetails: Request failed with status code 400: {"errorMessages":["bad jql"]}']);

    const parents = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        issues: [issue('PROJ-1', { parent: 'PROJ-500' })],
        intercept: url => { if (url.includes('key%20IN')) throw new Error('Jira unreachable'); }
    }));
    const withoutParents = await parents.buildSelectionData('P', project);
    assert.deepEqual(withoutParents.jiraIssuesDetails.map(i => i.key), ['PROJ-1']);
    assert.deepEqual(withoutParents.incomplete, ['parents']);
    assert.deepEqual(parents.logs.error, ['Error fetching parent issues: Jira unreachable']);
});

test('the gaps of a build are named in a fixed order, belong to that build only, and change the hash on their own', async () => {
    // A board whose sprints another board lists too: the data is the same with or without the failure
    let failing = true;
    const { buildSelectionData } = setUp(fakeAtlassian({
        pullRequests: { 'repo-a': [[pullRequest(1)]] },
        issues: [issue('PROJ-1', { parent: 'PROJ-500' })],
        parents: [issue('PROJ-500', { type: 'Epic' })],
        boards: { PROJ: [{ id: 1, name: 'Board 1' }, { id: 2, name: 'Board 2' }] },
        sprints: { 1: [{ id: 7, name: 'Sprint 7' }], 2: [{ id: 7, name: 'Sprint 7' }] },
        intercept: url => {
            if (!failing) return undefined;
            if (url.includes('/board/2/sprint') || url.includes('key%20IN')) return new Response('', { status: 502 });
            return undefined;
        }
    }));
    const partial = await buildSelectionData('P', project);
    assert.deepEqual(partial.incomplete, ['parents', 'sprints']);
    failing = false;
    const complete = await buildSelectionData('P', project);
    assert.deepEqual(complete.incomplete, []);
    assert.deepEqual(complete.sprints, partial.sprints);
    failing = true;
    const sprintsOnly = await buildSelectionData('P', { ...project, jiraRegex: /(OTHER-\d+)/g }); // no linked issue, no parent to fetch
    assert.deepEqual(sprintsOnly.incomplete, ['sprints']);
    failing = false;
    const sprintsComplete = await buildSelectionData('P', { ...project, jiraRegex: /(OTHER-\d+)/g });
    assert.deepEqual(sprintsComplete.sprints, sprintsOnly.sprints);
    assert.notEqual(sprintsComplete.dataHash, sprintsOnly.dataHash); // the page re-renders when only the completeness changed
});

// Holds every pull-request listing until released, counting those held at once
function holdingListings(atlassian) {
    let release;
    const released = new Promise(resolve => { release = resolve; });
    const state = { held: 0, mostAtOnce: 0, release, requests: atlassian.requests };
    state.fetch = async (url, options) => {
        if (url.includes('/pullrequests?')) {
            state.held++;
            state.mostAtOnce = Math.max(state.mostAtOnce, state.held);
            await released;
            state.held--;
        }
        return atlassian.fetch(url, options);
    };
    return state;
}

test('a selection reads its repositories 4 at a time, joined in the selection\'s order', async () => {
    const names = ['repo-1', 'repo-2', 'repo-3', 'repo-4', 'repo-5', 'repo-6'];
    const holding = holdingListings(fakeAtlassian({ pullRequests: Object.fromEntries(names.map((name, i) => [name, [[pullRequest(i + 1, { repo: name })]]])) }));
    const { buildSelectionData } = setUp(holding);
    const build = buildSelectionData('S', { ...project, repositories: names });
    for (let turn = 0; holding.held < 4 && turn < 1000; turn++) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(holding.held, 4);
    holding.release();
    const data = await build;
    assert.equal(holding.mostAtOnce, 4);
    assert.deepEqual(data.pullRequests.map(pr => pr.destination.repository.name), names);
});

test('a scan sends one request, the first 50 open pull requests of a repository, titles and branches only, and answers the Jira projects of their keys, the title first (#160)', async () => {
    const { scanRepository, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[
        { title: 'PROJ-1 fix', source: { branch: { name: 'feature/OTHER-2' } } },
        { title: 'no key', source: { branch: { name: 'FR_251205_OTHER-3_Slug' } } },
        { title: 'release-3 and xSE-4', source: { branch: { name: 'main' } } }
    ], [{ title: 'SE-9 on the second page', source: { branch: { name: 'x' } } }]] } }));
    assert.deepEqual(await scanRepository('repo-a', issueKeyRegex(['OTHER', 'PROJ', 'SE'])), ['OTHER', 'PROJ']);
    assert.deepEqual(requests.map(request => request.url), [`${bitbucket('repo-a')}/pullrequests?state=OPEN&pagelen=50&fields=values.title,values.source.branch.name`]);
    assert.equal(requests[0].options.headers.Authorization, `Basic ${bbAuth}`);
});

test('scans share the 4 slots of the listings; a failed scan rejects, a rate-limit pause passes through (#160)', async () => {
    const names = ['repo-1', 'repo-2', 'repo-3', 'repo-4', 'repo-5'];
    const holding = holdingListings(fakeAtlassian({ pullRequests: Object.fromEntries(names.map(name => [name, [[{ title: 'PROJ-1', source: { branch: { name: 'x' } } }]]])) }));
    const { scanRepository, listRepositoryPullRequests } = setUp(holding);
    const regex = issueKeyRegex(['PROJ']);
    const scans = [scanRepository('repo-1', regex), scanRepository('repo-2', regex), listRepositoryPullRequests('repo-3'), scanRepository('repo-4', regex), scanRepository('repo-5', regex)];
    for (let turn = 0; holding.held < 4 && turn < 1000; turn++) await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(holding.held, 4);
    holding.release();
    const answers = await Promise.all(scans);
    assert.deepEqual([answers[0], answers[1], answers[3], answers[4]], [['PROJ'], ['PROJ'], ['PROJ'], ['PROJ']]);
    assert.equal(holding.mostAtOnce, 4);

    const failing = setUp(fakeAtlassian({ intercept: url => (url.includes('/repo-x/') ? new Response('', { status: 500 }) : undefined) }));
    await assert.rejects(failing.scanRepository('repo-x', regex), /Request failed with status code 500/);
    const paused = setUp({ requests: [], fetch: async () => { throw new RateLimitError(); } });
    await assert.rejects(paused.scanRepository('repo-a', regex), RateLimitError);
});

test('a selection without a Jira project sends no orphaned-issue search and no sprint request; the issues of its pull requests are searched in every tracked Jira project', async () => {
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[pullRequest(1)]] }, issues: [{ key: 'PROJ-1', fields: { summary: 'One' } }] }));
    const data = await buildSelectionData('repo-a|', { ...project, repositories: ['repo-a'], jiraProjects: [], trackedJiraProjects: ['OTHER', 'PROJ'] });
    assert.deepEqual(urlsMatching(requests, /agile/), []);
    assert.equal(urlsMatching(requests, /In%20Review/).length, 0);
    assert.deepEqual(urlsMatching(requests, /issueKey%20in/).map(jqlOf), ['issueKey in (PROJ-1) AND project in (OTHER,PROJ)']);
    assert.deepEqual([data.orphanedIssues, data.sprints, data.sprintIssues], [[], [], {}]);
    assert.equal(data.jiraIssuesDetails.length, 1);
});

test('a selection without a repository: the sprints and the orphaned issues of its Jira projects, no Bitbucket request', async () => {
    const { buildSelectionData, requests } = setUp(fakeAtlassian({ boards: { PROJ: [{ id: 1, name: 'Board 1' }] }, sprints: { 1: [{ id: 7, name: 'Sprint 7' }] }, sprintIssues: { 7: ['PROJ-9'] } }));
    const data = await buildSelectionData('|PROJ', { ...project, repositories: [], jiraProjects: ['PROJ'] });
    assert.deepEqual(urlsMatching(requests, /bitbucket/), []);
    assert.deepEqual(data.pullRequests, []);
    assert.deepEqual(data.sprints, [{ id: 7, name: 'Sprint 7' }]);
    assert.deepEqual(urlsMatching(requests, /In%20Review/).map(jqlOf), ['project in (PROJ) AND status = "In Review" ORDER BY priority DESC, updated DESC']);
});

test('§10 figures, PR 2: one tab showing everything tracked lists 7 pages; a second tab, then a selection sharing its repositories, list none within 120 s', async () => {
    // The cache is the module's, and the §10 test of PR 1 cached these repositories less than 120 s
    // ago in this process: the clock starts past their expiry
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 121 * 1000 });
    try {
        const prs = (repo, from, count) => Array.from({ length: count }, (_, i) => pullRequest(from + i, { repo }));
        const listings = {
            'products.oslc': [prs('products.oslc', 1, 9)],
            'products.secollab': [prs('products.secollab', 1, 50), prs('products.secollab', 51, 50)],
            'products.secollab.client': [prs('products.secollab.client', 1, 2)],
            'products.secollab.packaging': [[]],
            'products.web.common': [prs('products.web.common', 1, 5)],
            'products.web.oslc': [prs('products.web.oslc', 1, 10)]
        };
        const jiraPart = { jiraProjects: ['FIGURE_PR2'], jiraRegex: /(FIGURE_PR2-\d+)/gi };
        const everything = { ...jiraPart, repositories: Object.keys(listings) };
        const secollab = { ...jiraPart, repositories: ['products.secollab', 'products.secollab.client', 'products.secollab.packaging', 'products.web.oslc'] };
        const { buildSelectionData, requests } = setUp(fakeAtlassian({ pullRequests: listings }));
        const build = (key, selection) => getCachedSelectionData(key, entries => buildSelectionData(key, selection, entries));
        await build('FIGURE_PR2_ALL', everything);
        assert.equal(urlsMatching(requests, /pullrequests/).length, 7);
        await build('FIGURE_PR2_ALL', everything); // a second tab: the selection entry
        await build('FIGURE_PR2_SECOLLAB', secollab); // another selection: its repository entries
        assert.equal(urlsMatching(requests, /pullrequests/).length, 7);
    } finally {
        mock.timers.reset();
    }
});

test('each pull request carries the counts of its review comments, on a copy, and the hash follows them (#168)', async () => {
    const remark = (id, raw) => ({ id, content: { raw } });
    const comments = { 'repo-a/1': [remark(1, '[🔵 Suggestion] x'), remark(2, 'ok')] };
    const reviewed = { ...pullRequest(1), comment_count: 2, updated_on: '2026-12-29T08:00:00Z' }, plain = pullRequest(2);
    let time = 0;
    const { buildSelectionData, requests, logs } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[reviewed, plain]] }, comments, commits: () => 1 }), { now: () => time });
    const entry = [reviewed, plain];
    const entries = { repository: async () => entry, boards: async () => [] };
    const oneRepository = { ...project, repositories: ['repo-a'] };
    const first = await buildSelectionData('P', oneRepository, entries);
    assert.deepEqual(first.pullRequests.map(pr => [pr.id, pr.commitsAhead, pr.reviewComments]), [
        [1, 1, { levels: [{ level: 'Suggestion', circle: '🔵', count: 1 }], other: 1 }],
        [2, 1, { levels: [], other: 0 }]
    ]);
    assert.ok(entry.every(pr => !('reviewComments' in pr))); // the entry is shared: never written on
    const [request, ...others] = requests.filter(({ url }) => url.includes('/comments?'));
    assert.equal(others.length, 0);
    assert.equal(request.options.headers.Authorization, `Basic ${bbAuth}`);
    assert.ok(logs.performance.includes('Review comments for selection P - repo-a: 1 fetched, 0 shared, 0 kept'));
    assert.equal((await buildSelectionData('P', oneRepository, entries)).dataHash, first.dataHash);
    comments['repo-a/1'].pop();
    time = 60 * 60 * 1000;
    assert.notEqual((await buildSelectionData('P', oneRepository, entries)).dataHash, first.dataHash);
});

test('a comments read that fails leaves null and is no gap; a rate-limit pause in one ends the build (#168)', async () => {
    let failure = () => new Response('', { status: 500 });
    const reviewed = { ...pullRequest(1), comment_count: 1, updated_on: 'u1' };
    const { buildSelectionData } = setUp(fakeAtlassian({ pullRequests: { 'repo-a': [[reviewed]] }, intercept: url => (url.includes('/comments?') ? failure() : undefined) }));
    const data = await buildSelectionData('P', { ...project, repositories: ['repo-a'] });
    assert.deepEqual([data.pullRequests[0].reviewComments, data.incomplete], [null, []]);
    failure = () => { throw new RateLimitError(); };
    await assert.rejects(buildSelectionData('P', { ...project, repositories: ['repo-a'] }), RateLimitError);
});

test('a build reads the comments of no more pull requests at once than maxConcurrentCommentReads (#168)', async () => {
    const pullRequests = Array.from({ length: 8 }, (_, i) => ({ ...pullRequest(i + 1), comment_count: 1, updated_on: 'u1' }));
    const atlassian = fakeAtlassian({ pullRequests: { 'repo-a': [pullRequests] } });
    let inFlight = 0, most = 0;
    const fetch = async (url, options) => {
        if (!url.includes('/comments?')) return atlassian.fetch(url, options);
        most = Math.max(most, ++inFlight);
        await new Promise(resolve => setImmediate(resolve));
        inFlight--;
        return atlassian.fetch(url, options);
    };
    const { buildSelectionData, requests } = setUp({ ...atlassian, fetch }, { maxConcurrentCommentReads: 3 });
    await buildSelectionData('P', { ...project, repositories: ['repo-a'] });
    assert.deepEqual([urlsMatching(requests, /\/comments\?/).length, most], [8, 3]);
});
