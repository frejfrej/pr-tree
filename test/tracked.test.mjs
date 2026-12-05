/**
 * The tracked set and its file: tracked.json read at start (or written from
 * projects.js at a first start), the mappings the builds grow, and the names
 * a request may carry.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openTrackedStore, selectionFromRequest, TrackedFileError } from '../tracked.mjs';

const projects = {
    SECOLLAB: { repositories: ['products.secollab', 'products.web.oslc'], jiraProjects: ['SECOLLAB', 'PRDOSLC', 'WEBCMN'], jiraRegex: /x/gi },
    OSLC: { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN', 'PRDOSLC'], jiraRegex: /x/gi }
};
function trackedFile(t, content) {
    const directory = mkdtempSync(path.join(tmpdir(), 'pr-tree-tracked-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const filePath = path.join(directory, 'tracked.json');
    if (content !== undefined) writeFileSync(filePath, typeof content === 'string' ? content : JSON.stringify(content));
    return filePath;
}
function logs() {
    const lines = { access: [], error: [] };
    return { lines, log: { access: message => lines.access.push(message), error: message => lines.error.push(message) } };
}
const notRead = () => { throw new Error('projects.js read'); };
const readJson = filePath => JSON.parse(readFileSync(filePath, 'utf8'));

test('a first start without tracked.json tracks the union of projects.js and writes the file at once, the mappings empty', async t => {
    const filePath = trackedFile(t);
    let reads = 0;
    const store = await openTrackedStore({ filePath, readProjects: () => { reads++; return projects; }, log: logs().log });
    assert.equal(reads, 1);
    assert.deepEqual(store.body(), {
        repositories: [{ name: 'products.oslc', jiraProjects: [] }, { name: 'products.secollab', jiraProjects: [] }, { name: 'products.web.oslc', jiraProjects: [] }],
        jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
    });
    assert.deepEqual(readJson(filePath), { version: 1, repositories: ['products.oslc', 'products.secollab', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'], mappings: {} });
});

test('a start with tracked.json reads it, never projects.js; the answers list the tracked Jira projects of each tracked repository\'s mapping', async t => {
    const filePath = trackedFile(t, {
        version: 1, repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN', 'PRDOSLC'],
        mappings: { 'products.web.oslc': { jiraProjects: ['WEBOSLC', 'WEBCMN', 'PRDOSLC'], updatedAt: '2026-12-01T10:00:00Z' }, 'products.gone': { jiraProjects: ['WEBCMN'] } },
        note: 'a field this version does not know'
    });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    assert.deepEqual([...store.repositories].sort(), ['products.oslc', 'products.web.oslc']);
    assert.deepEqual(store.body(), {
        repositories: [{ name: 'products.oslc', jiraProjects: [] }, { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] }],
        jiraProjects: ['PRDOSLC', 'WEBCMN']
    });
});

test('an invalid tracked.json stops the start with the file name and the reason, and is left as it was', async t => {
    for (const [content, reason] of [
        ['{ "version": 1, ', /^tracked\.json: not JSON/],
        ['[]', /^tracked\.json: not an object/],
        ['{ "version": 2, "repositories": [], "jiraProjects": [] }', /^tracked\.json: version 2, not 1/],
        ['{ "version": 1, "repositories": "products.oslc", "jiraProjects": [] }', /^tracked\.json: repositories is not a list/],
        ['{ "version": 1, "repositories": ["../secrets"], "jiraProjects": [] }', /^tracked\.json: "\.\.\/secrets" is not a repository name/],
        ['{ "version": 1, "repositories": [".."], "jiraProjects": [] }', /^tracked\.json: "\.\." is not a repository name/],
        ['{ "version": 1, "repositories": [], "jiraProjects": ["SECOLLAB) OR (1=1"] }', /^tracked\.json: "SECOLLAB\) OR \(1=1" is not a Jira project key/],
        ['{ "version": 1, "repositories": [], "jiraProjects": [], "mappings": { "products.oslc": { "jiraProjects": "PRDOSLC" } } }', /^tracked\.json: the mapping of "products\.oslc"/]
    ]) {
        const filePath = trackedFile(t, content);
        await assert.rejects(openTrackedStore({ filePath, readProjects: notRead, log: logs().log }),
            error => error instanceof TrackedFileError && reason.test(error.message), content);
        assert.equal(readFileSync(filePath, 'utf8'), content);
    }
});

test('the mappings grow from the builds: written only when something was added, a hand edit made meanwhile kept, no date written', async t => {
    const filePath = trackedFile(t, {
        version: 1, repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'],
        mappings: { 'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T10:00:00Z' } }
    });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const before = readFileSync(filePath, 'utf8');
    assert.equal(await store.addMappings(new Map([['products.oslc', ['PRDOSLC']]])), false);
    assert.equal(await store.addMappings(new Map([['products oslc', ['PRDOSLC']], ['products.oslc', ['prdoslc', 'PRD-OSLC']]])), false); // outside the patterns: skipped
    assert.equal(readFileSync(filePath, 'utf8'), before);
    const edited = readJson(filePath);
    edited.repositories.push('products.web.common'); // read at the next start only
    writeFileSync(filePath, JSON.stringify(edited));
    const growing = store.addMappings(new Map([['products.web.oslc', new Set(['WEBCMN', 'PRDOSLC'])], ['products.oslc', ['PRDOSLC']]]));
    // In memory before the write: the answer of the build that found the mapping carries it (index.mjs does not await)
    assert.deepEqual(store.body().repositories[1], { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    assert.equal(await growing, true);
    const written = readJson(filePath);
    assert.deepEqual(written.repositories, ['products.oslc', 'products.web.oslc', 'products.web.common']);
    assert.deepEqual(written.mappings, {
        'products.oslc': { jiraProjects: ['PRDOSLC'], updatedAt: '2026-12-01T10:00:00Z' },
        'products.web.oslc': { jiraProjects: ['PRDOSLC', 'WEBCMN'] }
    });
    assert.deepEqual([...store.repositories].sort(), ['products.oslc', 'products.web.oslc']); // the start's
    assert.deepEqual(store.body().repositories[1], { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] });
});

test('two builds growing the mappings at once both reach the file, written one after the other', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ', 'OTHER'], mappings: {} });
    const { lines, log } = logs();
    // The first write is held at its rename: a second write started meanwhile would share its
    // temporary file, rename it first, and leave the first one's rename failing
    let reads = 0;
    let reachRename;
    const renameReached = new Promise(resolve => { reachRename = resolve; });
    let release;
    const released = new Promise(resolve => { release = resolve; });
    let renames = 0;
    const fileSystem = {
        ...fsPromises,
        readFile: async (...args) => { reads++; return fsPromises.readFile(...args); },
        rename: async (...args) => {
            if (++renames === 1) {
                reachRename();
                await released;
            }
            return fsPromises.rename(...args);
        }
    };
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem });
    reads = 0;
    const first = store.addMappings(new Map([['repo-a', ['PROJ']]]));
    await renameReached;
    const second = store.addMappings(new Map([['repo-b', ['OTHER']], ['repo-a', ['OTHER']]]));
    for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(reads, 1, 'the second write waits for the first');
    release();
    assert.deepEqual(await Promise.all([first, second]), [true, true]);
    assert.deepEqual(lines.error, []);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['OTHER', 'PROJ'] }, 'repo-b': { jiraProjects: ['OTHER'] } });
});

test('a mapping removed by hand while the server runs stays removed: a write adds the new mappings only', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ', 'OTHER'], mappings: {} });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    assert.equal(await store.addMappings(new Map([['repo-a', ['PROJ', 'OTHER']]])), true);
    const edited = readJson(filePath);
    edited.mappings['repo-a'].jiraProjects = ['PROJ']; // OTHER removed by hand
    writeFileSync(filePath, JSON.stringify(edited));
    assert.equal(await store.addMappings(new Map([['repo-a', ['PROJ', 'OTHER']], ['repo-b', ['OTHER']]])), true);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['PROJ'] }, 'repo-b': { jiraProjects: ['OTHER'] } });
});

test('a mapping write that finds tracked.json invalid skips the write, logged, and the next growth writes everything again', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ'], mappings: {} });
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log });
    writeFileSync(filePath, '{ "version": 1, "repositories": ['); // a hand edit half saved
    assert.equal(await store.addMappings(new Map([['repo-a', ['PROJ']]])), false);
    assert.equal(readFileSync(filePath, 'utf8'), '{ "version": 1, "repositories": [');
    assert.match(lines.error.at(-1), /^tracked\.json: not JSON .*the mappings are written at the next change/);
    writeFileSync(filePath, JSON.stringify({ version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ'], mappings: {} }));
    assert.equal(await store.addMappings(new Map([['repo-b', ['PROJ']]])), true);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['PROJ'] }, 'repo-b': { jiraProjects: ['PROJ'] } });
});

test('a failed write is logged and never thrown', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    const { lines, log } = logs();
    const fileSystem = { ...fsPromises, rename: async () => { throw new Error('disk full'); } };
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem });
    assert.equal(await store.addMappings(new Map([['repo-a', ['PROJ']]])), false);
    assert.match(lines.error.at(-1), /^Error writing tracked\.json: disk full/);
});

test('selectionFromRequest: tracked names only, matched exactly, each once and sorted; a 404 names the first unknown one, a 400 when none is given', () => {
    const store = { repositories: new Set(['repo-b', 'repo-a']), jiraProjects: new Set(['PROJ', 'OTHER']) };
    assert.deepEqual(selectionFromRequest('?repository=repo-b&repository=repo-a&repository=repo-b&jira=PROJ', store),
        { selection: { repositories: ['repo-a', 'repo-b'], jiraProjects: ['PROJ'], key: 'repo-a,repo-b|PROJ' } });
    assert.deepEqual(selectionFromRequest('jira=OTHER', store), { selection: { repositories: [], jiraProjects: ['OTHER'], key: '|OTHER' } });
    for (const name of ['constructor', '__proto__', '../repo-a', 'REPO-A', 'repo-a ']) {
        assert.deepEqual(selectionFromRequest(`repository=${encodeURIComponent(name)}`, store), { status: 404, body: { error: 'Not tracked', name } }, name);
    }
    assert.deepEqual(selectionFromRequest('jira=SECOLLAB)%20OR%20(1%3D1', store), { status: 404, body: { error: 'Not tracked', name: 'SECOLLAB) OR (1=1' } });
    for (const search of ['', '?repository=', '?repository=&jira=']) {
        assert.deepEqual(selectionFromRequest(search, store), { status: 400, body: { error: 'No repository or Jira project' } }, search);
    }
    assert.deepEqual(selectionFromRequest('repository=repo-a&jira=NOPE', store, { jira: false }), { selection: { repositories: ['repo-a'], jiraProjects: [], key: 'repo-a' } });
    assert.deepEqual(selectionFromRequest('jira=PROJ', store, { jira: false }), { status: 400, body: { error: 'No repository' } });
});
