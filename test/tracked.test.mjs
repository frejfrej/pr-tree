/**
 * The tracked set and its file: tracked.json read at start (or written from
 * projects.js at a first start), the mappings the builds grow, and the names
 * a request may carry, the Saves of the admin page and the mappings its scans
 * date.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openTrackedStore, createMemoryTrackedStore, selectionFromRequest, configRequiresProjects, TrackedFileError } from '../tracked.mjs';
import { pathToFileURL } from 'node:url';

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

// Holds the first rename of a write until released: the writes queued meanwhile must wait for it
function holdingFirstRename() {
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
    return { fileSystem, renameReached, release, reads: () => reads, resetReads: () => { reads = 0; } };
}
const turns = async count => { for (let turn = 0; turn < count; turn++) await new Promise(resolve => setImmediate(resolve)); };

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

test('a save replaces the tracked sets in the file and in place in memory, keeps the mappings, their dates and the fields not known, and counts the changes of the Jira projects (#160)', async t => {
    const filePath = trackedFile(t, {
        version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'],
        mappings: { 'repo-a': { jiraProjects: ['PROJ'], updatedAt: '2026-12-01T10:00:00Z' }, 'repo-x': { jiraProjects: ['OTHER'] } },
        note: 'kept'
    });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const { repositories, jiraProjects } = store;
    assert.equal(store.revision, 0);
    await store.save({ repositories: ['repo-x', 'repo-a', 'repo-x'], jiraProjects: ['PROJ'] });
    assert.equal(store.revision, 0, 'the same Jira projects');
    assert.equal(store.repositories, repositories, 'the same Set, changed in place: index.mjs holds it');
    assert.deepEqual([...store.repositories].sort(), ['repo-a', 'repo-x']);
    await store.save({ repositories: ['repo-x'], jiraProjects: ['OTHER', 'PROJ'] });
    assert.equal(store.revision, 1);
    assert.equal(store.jiraProjects, jiraProjects);
    assert.deepEqual(readJson(filePath), {
        version: 1, repositories: ['repo-x'], jiraProjects: ['OTHER', 'PROJ'],
        mappings: { 'repo-a': { jiraProjects: ['PROJ'], updatedAt: '2026-12-01T10:00:00Z' }, 'repo-x': { jiraProjects: ['OTHER'] } },
        note: 'kept'
    });
    assert.deepEqual(store.body(), { repositories: [{ name: 'repo-x', jiraProjects: ['OTHER'] }], jiraProjects: ['OTHER', 'PROJ'] });
});

test('a save over an invalid tracked.json, one that cannot be written, or one naming what a tracked set cannot hold is refused: the file and the sets stay as they were, and the next save goes through (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    let failRename = false;
    const fileSystem = { ...fsPromises, rename: async (...args) => { if (failRename) throw new Error('disk full'); return fsPromises.rename(...args); } };
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem });
    writeFileSync(filePath, '{ "version": 1, "repositories": ['); // a hand edit half saved
    await assert.rejects(store.save({ repositories: ['repo-b'], jiraProjects: ['PROJ'] }),
        error => error instanceof TrackedFileError && /^tracked\.json: not JSON/.test(error.message));
    assert.equal(readFileSync(filePath, 'utf8'), '{ "version": 1, "repositories": [');
    writeFileSync(filePath, JSON.stringify({ version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} }));
    failRename = true;
    await assert.rejects(store.save({ repositories: ['repo-b'], jiraProjects: ['OTHER'] }), /disk full/);
    failRename = false;
    await assert.rejects(store.save({ repositories: ['../repo'], jiraProjects: [] }), /"\.\.\/repo" is not a repository name/);
    await assert.rejects(store.save({ repositories: [], jiraProjects: ['proj'] }), /"proj" is not a Jira project key/);
    assert.deepEqual([[...store.repositories], [...store.jiraProjects], store.revision], [['repo-a'], ['PROJ'], 0]);
    assert.deepEqual(readJson(filePath).repositories, ['repo-a']);
    await store.save({ repositories: ['repo-b'], jiraProjects: ['PROJ'] });
    assert.deepEqual(readJson(filePath).repositories, ['repo-b']);
});

test('a save waits for a mapping write in flight, and both reach the file (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    const holding = holdingFirstRename();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem: holding.fileSystem });
    holding.resetReads();
    const grown = store.addMappings(new Map([['repo-a', ['PROJ']]]));
    await holding.renameReached;
    const saved = store.save({ repositories: ['repo-a', 'repo-b'], jiraProjects: ['OTHER', 'PROJ'] });
    await turns(20);
    assert.equal(holding.reads(), 1, 'the save waits for the write in flight');
    assert.deepEqual([...store.repositories], ['repo-a'], 'nothing changed before its write');
    holding.release();
    assert.deepEqual(await Promise.all([grown, saved]), [true, undefined]);
    assert.deepEqual(readJson(filePath), { version: 1, repositories: ['repo-a', 'repo-b'], jiraProjects: ['OTHER', 'PROJ'], mappings: { 'repo-a': { jiraProjects: ['PROJ'] } } });
});

test('a scan replaces and dates the mapping of each repository it read, tracked or not, untracked Jira projects kept; memory first; a later growth adds to it, keeping the date (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: { 'repo-a': { jiraProjects: ['OLD', 'PROJ'] } } });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const date = '2026-12-05T14:00:00.000Z';
    const written = store.replaceMappings(new Map([['repo-a', ['WEB', 'PROJ']], ['repo-z', []], ['bad name', ['PROJ']], ['repo-b', ['proj', 'WEB']]]), date);
    // Before any await: the answer of the scan reads them
    assert.deepEqual(store.body().repositories, [{ name: 'repo-a', jiraProjects: ['PROJ'] }]);
    const scanned = {
        'repo-a': { jiraProjects: ['PROJ', 'WEB'], updatedAt: date },
        'repo-b': { jiraProjects: ['WEB'], updatedAt: date },
        'repo-z': { jiraProjects: [], updatedAt: date }
    };
    assert.deepEqual(Object.fromEntries(store.allMappings()), scanned);
    assert.equal(await written, true);
    assert.deepEqual(readJson(filePath).mappings, scanned);
    assert.equal(await store.addMappings(new Map([['repo-a', ['OTHER']]])), true);
    assert.deepEqual(readJson(filePath).mappings['repo-a'], { jiraProjects: ['OTHER', 'PROJ', 'WEB'], updatedAt: date });
    assert.deepEqual(store.allMappings().get('repo-a'), { jiraProjects: ['OTHER', 'PROJ', 'WEB'], updatedAt: date });
});

test('a scan during a mapping write in flight: the write ends cleanly, the scan\'s mapping replaces what it wrote (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {} });
    const holding = holdingFirstRename();
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-a', ['GROWN']]]));
    await holding.renameReached;
    const replaced = store.replaceMappings(new Map([['repo-a', ['SCANNED']]]), '2026-12-05T14:00:00.000Z');
    holding.release();
    assert.deepEqual(await Promise.all([grown, replaced]), [true, true]);
    assert.deepEqual(lines.error, []);
    assert.deepEqual(readJson(filePath).mappings['repo-a'], { jiraProjects: ['SCANNED'], updatedAt: '2026-12-05T14:00:00.000Z' });
});

test('a growth found again after a scan replaced its mapping during a write reaches the file: the write in flight clears only the pending entry it took (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['K', 'L'], mappings: {} });
    const holding = holdingFirstRename();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-a', ['K']]]));
    await holding.renameReached;
    const replaced = store.replaceMappings(new Map([['repo-a', ['L']]]), '2026-12-05T14:00:00.000Z');
    const grownAgain = store.addMappings(new Map([['repo-a', ['K']]]));
    holding.release();
    await Promise.all([grown, replaced, grownAgain]);
    const expected = { jiraProjects: ['K', 'L'], updatedAt: '2026-12-05T14:00:00.000Z' };
    assert.deepEqual(store.allMappings().get('repo-a'), expected);
    assert.deepEqual(readJson(filePath).mappings['repo-a'], expected);
});

test('two scans of the same repository around a write in flight: the second scan\'s keys and date reach the file, the write in flight clears only the replacement it took (#160)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['K', 'L'], mappings: {} });
    const holding = holdingFirstRename();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log, fileSystem: holding.fileSystem });
    const first = store.replaceMappings(new Map([['repo-a', ['K']]]), '2026-12-05T14:00:00.000Z');
    await holding.renameReached;
    const second = store.replaceMappings(new Map([['repo-a', ['L']]]), '2026-12-05T15:00:00.000Z');
    holding.release();
    assert.deepEqual(await Promise.all([first, second]), [true, true]);
    const expected = { jiraProjects: ['L'], updatedAt: '2026-12-05T15:00:00.000Z' };
    assert.deepEqual(readJson(filePath).mappings['repo-a'], expected);
    assert.deepEqual(store.allMappings().get('repo-a'), expected);
});

test('the in-memory store of fixture mode keeps the same rules and writes no file (#160)', async () => {
    const store = createMemoryTrackedStore({ version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: { 'repo-a': { jiraProjects: ['PROJ'] } } });
    assert.deepEqual(store.body(), { repositories: [{ name: 'repo-a', jiraProjects: ['PROJ'] }], jiraProjects: ['PROJ'] });
    assert.equal(await store.addMappings(new Map([['repo-a', ['OTHER']]])), true);
    await store.save({ repositories: ['repo-a', 'repo-b'], jiraProjects: ['OTHER', 'PROJ'] });
    assert.equal(store.revision, 1);
    assert.deepEqual(store.body().repositories, [{ name: 'repo-a', jiraProjects: ['OTHER', 'PROJ'] }, { name: 'repo-b', jiraProjects: [] }]);
    assert.throws(() => createMemoryTrackedStore({ version: 1, repositories: ['../x'], jiraProjects: [] }),
        error => error instanceof TrackedFileError && /^the fixture tracked set: "\.\.\/x" is not a repository name/.test(error.message));
});

test('a first start with neither tracked.json nor projects.js tracks nothing and writes the empty file (#160)', async t => {
    const filePath = trackedFile(t);
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: () => null, log });
    assert.deepEqual(store.body(), { repositories: [], jiraProjects: [] });
    assert.deepEqual(readJson(filePath), { version: 1, repositories: [], jiraProjects: [], mappings: {} });
    assert.match(lines.access.at(-1), /^tracked\.json written: nothing tracked \(no projects\.js\), choose the repositories in the admin page/);
});

test('a config.js still requiring ./projects is recognised, with the two lines to remove; any other failure is not (#160)', async t => {
    const directory = mkdtempSync(path.join(tmpdir(), 'pr-tree-config-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(path.join(directory, 'config.js'), "const projects = require('./projects');\nmodule.exports = { projects: projects };\n");
    writeFileSync(path.join(directory, 'other.js'), "require('./no-such-module');\nmodule.exports = {};\n");
    const failureOf = file => import(pathToFileURL(path.join(directory, file)).href).then(() => null, error => error);
    assert.equal(configRequiresProjects(await failureOf('config.js')),
        "config.js requires ./projects, which is gone: remove the lines `const projects = require('./projects');` and `projects: projects,` from config.js, then start again");
    assert.equal(configRequiresProjects(await failureOf('other.js')), null);
    assert.equal(configRequiresProjects(new SyntaxError('Unexpected token')), null);
    assert.equal(configRequiresProjects(undefined), null);
});

test('an import merges the mappings: absent here, taken; both dated, the later wins whole; one dated, the keys united under its date; both undated, united; each counted merged or kept; memory first; the tracked sets untouched (#164)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['PROJ'], mappings: {
        'repo-a': { jiraProjects: ['A1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-b': { jiraProjects: ['B1'], updatedAt: '2026-12-03T00:00:00.000Z' },
        'repo-c': { jiraProjects: ['C1'] },
        'repo-d': { jiraProjects: ['D1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-e': { jiraProjects: ['E1'] },
        'repo-h': { jiraProjects: ['H1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-i': { jiraProjects: ['I1'] },
        'repo-j': { jiraProjects: ['J1', 'J2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-k': { jiraProjects: ['K1'], updatedAt: 'yesterday' }
    } });
    const store = await openTrackedStore({ filePath, readProjects: notRead, log: logs().log });
    const found = new Map([
        ['repo-a', { jiraProjects: ['A2'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-b', { jiraProjects: ['B2'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-c', { jiraProjects: ['C2'], updatedAt: '2026-11-01T00:00:00.000Z' }],
        ['repo-d', { jiraProjects: ['D2'] }],
        ['repo-e', { jiraProjects: ['E2'] }],
        ['repo-f', { jiraProjects: ['F1'], updatedAt: '2026-12-04T00:00:00.000Z' }],
        ['repo-g', { jiraProjects: ['lower', 'G1'] }],
        ['repo-h', { jiraProjects: ['H2'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['repo-i', { jiraProjects: ['I1'], updatedAt: '2026-12-02T00:00:00.000Z' }],
        ['repo-j', { jiraProjects: ['J1'] }],
        ['repo-k', { jiraProjects: ['K2'], updatedAt: '2026-12-01T00:00:00.000Z' }],
        ['repo-l', { jiraProjects: [] }],
        ['bad name', { jiraProjects: ['X'] }]
    ]);
    const { merged, kept, written } = store.mergeMappings(found);
    const expected = {
        'repo-a': { jiraProjects: ['A2'], updatedAt: '2026-12-02T00:00:00.000Z' },
        'repo-b': { jiraProjects: ['B1'], updatedAt: '2026-12-03T00:00:00.000Z' },
        'repo-c': { jiraProjects: ['C1', 'C2'], updatedAt: '2026-11-01T00:00:00.000Z' },
        'repo-d': { jiraProjects: ['D1', 'D2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-e': { jiraProjects: ['E1', 'E2'] },
        'repo-f': { jiraProjects: ['F1'], updatedAt: '2026-12-04T00:00:00.000Z' },
        'repo-g': { jiraProjects: ['G1'] },
        'repo-h': { jiraProjects: ['H1'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-i': { jiraProjects: ['I1'], updatedAt: '2026-12-02T00:00:00.000Z' },
        'repo-j': { jiraProjects: ['J1', 'J2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-k': { jiraProjects: ['K1', 'K2'], updatedAt: '2026-12-01T00:00:00.000Z' },
        'repo-l': { jiraProjects: [] }
    };
    assert.deepEqual([merged, kept], [9, 3], 'a, c, d, e, f, g, i, k, l merged; b, h, j kept; the bad name in neither');
    assert.deepEqual(Object.fromEntries(store.allMappings()), expected, 'memory before any await');
    assert.equal(await written, true);
    const file = readJson(filePath);
    assert.deepEqual(file.mappings, expected);
    assert.deepEqual([file.repositories, file.jiraProjects, store.revision], [['repo-a'], ['PROJ'], 0]);
    const again = store.mergeMappings(found);
    assert.deepEqual([again.merged, again.kept, await again.written], [0, 12, false], 'the same mappings again: nothing changed, nothing written');
});

test('an import\'s merge during a mapping write in flight ends cleanly, and both reach the file (#164)', async t => {
    const filePath = trackedFile(t, { version: 1, repositories: ['repo-a'], jiraProjects: ['K', 'L'], mappings: {} });
    const holding = holdingFirstRename();
    const { lines, log } = logs();
    const store = await openTrackedStore({ filePath, readProjects: notRead, log, fileSystem: holding.fileSystem });
    const grown = store.addMappings(new Map([['repo-b', ['K']]]));
    await holding.renameReached;
    const { written } = store.mergeMappings(new Map([
        ['repo-a', { jiraProjects: ['L'], updatedAt: '2026-12-05T14:00:00.000Z' }],
        ['repo-b', { jiraProjects: ['L'] }]
    ]));
    holding.release();
    assert.deepEqual(await Promise.all([grown, written]), [true, true]);
    assert.deepEqual(lines.error, []);
    assert.deepEqual(readJson(filePath).mappings, { 'repo-a': { jiraProjects: ['L'], updatedAt: '2026-12-05T14:00:00.000Z' }, 'repo-b': { jiraProjects: ['K', 'L'] } });
});
