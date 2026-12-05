/**
 * The catalogue against a fake Atlassian: every repository of the workspace
 * and every Jira project of the site, every page, only the names a tracked
 * set may hold; and the answer of /api/catalogue joined with the tracked set (#160).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogue, joinCatalogue, scanRepositories } from '../catalogue.mjs';
import { RateLimitError } from '../atlassian-fetch.mjs';

const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const repositoriesUrl = 'https://api.bitbucket.org/2.0/repositories/ws?pagelen=100&fields=next,values.slug,values.project.key,values.project.name,values.updated_on';
const projectSearchUrl = startAt => `https://site.atlassian.net/rest/api/3/project/search?maxResults=100&startAt=${startAt}`;
const repository = (slug, project = 'CORE', updated = '2026-12-01T10:00:00.000000+00:00') => ({ slug, project: { key: project, name: `${project} name` }, updated_on: updated });

// Bitbucket's pages follow `next` (the first URL plus page=n); Jira's are asked by `startAt` and say `isLast`
function fakeAtlassian({ repositoryPages = [[]], projectPages = [[]], intercept = () => undefined } = {}) {
    const requests = [];
    async function fetch(url, options) {
        requests.push({ url, options });
        const replaced = intercept(url);
        if (replaced) return replaced;
        const { origin, pathname, searchParams } = new URL(url);
        if (origin === 'https://api.bitbucket.org' && pathname === '/2.0/repositories/ws') {
            const page = Number(searchParams.get('page') ?? 1);
            const body = { values: repositoryPages[page - 1] };
            if (page < repositoryPages.length) body.next = `${repositoriesUrl}&page=${page + 1}`;
            return json(body);
        }
        if (origin === 'https://site.atlassian.net' && pathname === '/rest/api/3/project/search') {
            const startAt = Number(searchParams.get('startAt'));
            let index = 0;
            for (let seen = 0; seen < startAt; index++) seen += projectPages[index].length;
            return json({ startAt, maxResults: 100, isLast: index === projectPages.length - 1, values: projectPages[index] });
        }
        throw new Error(`unexpected request: ${url}`);
    }
    return { fetch, requests };
}
function setUp(atlassian) {
    const logs = { access: [], error: [], performance: [] };
    const catalogue = createCatalogue({
        fetch: atlassian.fetch, workspace: 'ws', bbAuth: 'YmI6YmI=', jiraSiteName: 'site', jiraAuth: 'amlyYTpqaXJh',
        log: { access: m => logs.access.push(m), error: m => logs.error.push(m), performance: m => logs.performance.push(m) }
    });
    return { ...catalogue, logs, requests: atlassian.requests };
}

test('the catalogue reads every repository of the workspace and every Jira project of the site, page by page, each with its credentials, sorted', async () => {
    const { readCatalogue, requests } = setUp(fakeAtlassian({
        repositoryPages: [[repository('repo-b'), repository('repo-a', 'TOOLS', '2026-11-02T08:00:00.000000+00:00')], [repository('repo-c')]],
        projectPages: [[{ key: 'WEB', name: 'Web', id: '1' }, { key: 'ATL', name: 'Atlas', id: '2' }], [{ key: 'PROJ', name: 'Project', id: '3' }]]
    }));
    assert.deepEqual(await readCatalogue(), {
        repositories: [
            { name: 'repo-a', project: { key: 'TOOLS', name: 'TOOLS name' }, updatedOn: '2026-11-02T08:00:00.000000+00:00' },
            { name: 'repo-b', project: { key: 'CORE', name: 'CORE name' }, updatedOn: '2026-12-01T10:00:00.000000+00:00' },
            { name: 'repo-c', project: { key: 'CORE', name: 'CORE name' }, updatedOn: '2026-12-01T10:00:00.000000+00:00' }
        ],
        jiraProjects: [{ key: 'ATL', name: 'Atlas' }, { key: 'PROJ', name: 'Project' }, { key: 'WEB', name: 'Web' }]
    });
    assert.deepEqual(requests.map(request => request.url).sort(), [repositoriesUrl, `${repositoriesUrl}&page=2`, projectSearchUrl(0), projectSearchUrl(2)].sort());
    for (const { url, options } of requests) {
        assert.equal(options.headers.Authorization, url.startsWith('https://api.bitbucket.org') ? 'Basic YmI6YmI=' : 'Basic amlyYTpqaXJh', url);
    }
});

test('a name a tracked set cannot hold is left out, logged in one line (#160)', async () => {
    const { readCatalogue, logs } = setUp(fakeAtlassian({
        repositoryPages: [[repository('repo-a'), repository('..'), repository('bad name')]],
        projectPages: [[{ key: 'PROJ', name: 'Project' }, { key: 'lower', name: 'Odd' }]]
    }));
    const catalogue = await readCatalogue();
    assert.deepEqual(catalogue.repositories.map(entry => entry.name), ['repo-a']);
    assert.deepEqual(catalogue.jiraProjects.map(entry => entry.key), ['PROJ']);
    assert.deepEqual(logs.error, ['Catalogue: left out, not names tracked.json can hold: "..", "bad name", "lower"']);
});

test('a failed page fails the catalogue; a rate-limit pause passes through', async () => {
    const failing = setUp(fakeAtlassian({
        repositoryPages: [[repository('repo-a')], [repository('repo-b')]],
        intercept: url => (url.endsWith('&page=2') ? new Response('', { status: 502 }) : undefined)
    }));
    await assert.rejects(failing.readCatalogue(), /Request failed with status code 502/);
    const paused = setUp({ requests: [], fetch: async () => { throw new RateLimitError(); } });
    await assert.rejects(paused.readCatalogue(), RateLimitError);
});

test('a Jira that never says its last page stops the read after 50 pages (#160)', async () => {
    const { readCatalogue, requests } = setUp(fakeAtlassian({
        intercept: url => (url.includes('/project/search') ? json({ isLast: false, values: [{ key: 'SAME', name: 'Same' }] }) : undefined)
    }));
    await assert.rejects(readCatalogue(), { message: 'Catalogue: more than 50 pages of Jira projects' });
    assert.equal(requests.filter(request => request.url.includes('/project/search')).length, 50);
});

test('the answer of /api/catalogue: each name with its tracked state and its mapping, and the tracked names the catalogue lacks (#160)', () => {
    const catalogue = {
        readAt: '2026-12-05T13:00:00.000Z',
        repositories: [{ name: 'repo-a', project: { key: 'CORE', name: 'Core' }, updatedOn: 'x' }, { name: 'constructor', project: { key: 'CORE', name: 'Core' }, updatedOn: 'y' }],
        jiraProjects: [{ key: 'ATL', name: 'Atlas' }, { key: 'PROJ', name: 'Project' }]
    };
    const store = {
        repositories: new Set(['repo-a', 'repo-gone']),
        jiraProjects: new Set(['PROJ', 'GONE']),
        allMappings: () => new Map([['repo-a', { jiraProjects: ['ATL'], updatedAt: '2026-12-04T10:00:00.000Z' }], ['repo-gone', { jiraProjects: [] }]])
    };
    assert.deepEqual(joinCatalogue(catalogue, store), {
        readAt: '2026-12-05T13:00:00.000Z',
        repositories: [
            { name: 'repo-a', project: { key: 'CORE', name: 'Core' }, updatedOn: 'x', tracked: true, mapping: { jiraProjects: ['ATL'], updatedAt: '2026-12-04T10:00:00.000Z' } },
            { name: 'constructor', project: { key: 'CORE', name: 'Core' }, updatedOn: 'y', tracked: false, mapping: null }
        ],
        jiraProjects: [{ key: 'ATL', name: 'Atlas', tracked: false }, { key: 'PROJ', name: 'Project', tracked: true }],
        missing: { repositories: ['repo-gone'], jiraProjects: ['GONE'] }
    });
});

test('scanRepositories: each name once, the mappings found replaced and dated in the store, a failure listed, a rate-limit pause ending the scan with what was scanned kept (#160)', async () => {
    const replaced = [];
    const store = { replaceMappings: (found, updatedAt) => { replaced.push([[...found], updatedAt]); return Promise.resolve(true); } };
    const asked = [];
    const scanRepository = async name => {
        asked.push(name);
        if (name === 'repo-fail') throw new Error('Request failed with status code 500');
        if (name === 'repo-pause') throw new RateLimitError();
        return name === 'repo-a' ? ['PROJ'] : [];
    };
    const now = () => new Date('2026-12-05T14:00:00.000Z');
    const result = await scanRepositories({ names: ['repo-a', 'repo-b', 'repo-a', 'repo-fail', 'repo-pause'], jiraRegex: /x/g, scanRepository, store, now });
    assert.deepEqual(asked, ['repo-a', 'repo-b', 'repo-fail', 'repo-pause']);
    assert.deepEqual(result, {
        scanned: { 'repo-a': { jiraProjects: ['PROJ'], updatedAt: '2026-12-05T14:00:00.000Z' }, 'repo-b': { jiraProjects: [], updatedAt: '2026-12-05T14:00:00.000Z' } },
        failed: ['repo-fail'],
        rateLimited: true
    });
    assert.deepEqual(replaced, [[[['repo-a', ['PROJ']], ['repo-b', []]], '2026-12-05T14:00:00.000Z']]);
    const none = await scanRepositories({ names: ['repo-pause'], jiraRegex: /x/g, scanRepository, store, now });
    assert.deepEqual([none, replaced.length], [{ scanned: {}, failed: [], rateLimited: true }, 1]);
});

test('names a plain object holds already are names like any other (#105): a tracked toString or constructor the catalogue lacks is missing, a scanned __proto__ is a field of the answer (#160)', async () => {
    const catalogue = { readAt: 'x', repositories: [{ name: 'repo-a', project: null, updatedOn: 'y' }], jiraProjects: [{ key: 'PROJ', name: 'Project' }] };
    const store = { repositories: new Set(['repo-a', 'toString', 'constructor']), jiraProjects: new Set(['PROJ', 'VALUEOF']), allMappings: () => new Map() };
    assert.deepEqual(joinCatalogue(catalogue, store).missing, { repositories: ['constructor', 'toString'], jiraProjects: ['VALUEOF'] });
    const replaced = [];
    const result = await scanRepositories({
        names: ['__proto__', 'constructor'],
        jiraRegex: /x/g,
        scanRepository: async name => (name === '__proto__' ? ['PROJ'] : []),
        store: { replaceMappings: found => { replaced.push([...found.keys()]); return Promise.resolve(true); } },
        now: () => new Date('2026-12-05T14:00:00.000Z')
    });
    assert.deepEqual(Object.keys(result.scanned), ['__proto__', 'constructor']);
    assert.deepEqual(result.scanned.__proto__, { jiraProjects: ['PROJ'], updatedAt: '2026-12-05T14:00:00.000Z' });
    assert.equal(Object.getPrototypeOf(result.scanned), Object.prototype);
    assert.deepEqual(replaced, [['__proto__', 'constructor']]);
});
