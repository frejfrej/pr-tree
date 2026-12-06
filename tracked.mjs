import path from 'path';
import * as fsPromises from 'fs/promises';
import { writeFileDurably, removeTemporaryFilesOfStoppedProcesses } from './durable-file.mjs';

/**
 * The tracked repositories and Jira projects of the dashboard: read from
 * tracked.json at start (written from projects.js at a first start, changed by
 * the admin page's Save), their mappings (the Jira projects the pull requests
 * of each repository mention, grown by the builds, replaced and dated by the
 * scans, merged by an import, written durably), and the names a request may carry
 * (selectionFromRequest). A hand edit made while the server runs is read at
 * the next start; a Save made before then overwrites the hand-edited tracked
 * sets, while hand-edited mappings and unknown fields are kept, since each
 * write reads the file first. The file is the store's document; fixture mode's
 * document is memory. It does not fetch anything.
 */

const repositoryPattern = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
const jiraProjectPattern = /^[A-Z][A-Z0-9_]*$/;

export const isRepositoryName = name => typeof name === 'string' && repositoryPattern.test(name);
export const isJiraProjectKey = key => typeof key === 'string' && jiraProjectPattern.test(key);

export class TrackedFileError extends Error {
    constructor(message) {
        super(message);
        this.name = 'TrackedFileError';
    }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The parsed content of tracked.json, or a TrackedFileError saying why not.
// Fields not known are kept as read.
function parseTracked(text, source) {
    const fail = reason => { throw new TrackedFileError(`${source}: ${reason}`); };
    let value;
    try {
        value = JSON.parse(text);
    } catch (error) {
        fail(`not JSON (${error.message})`);
    }
    if (!isObject(value)) fail('not an object');
    if (value.version !== 1) fail(`version ${value.version}, not 1`);
    if (!Array.isArray(value.repositories)) fail('repositories is not a list');
    if (!Array.isArray(value.jiraProjects)) fail('jiraProjects is not a list');
    for (const name of value.repositories) {
        if (!isRepositoryName(name)) fail(`"${name}" is not a repository name`);
    }
    for (const key of value.jiraProjects) {
        if (!isJiraProjectKey(key)) fail(`"${key}" is not a Jira project key`);
    }
    const mappings = value.mappings === undefined ? {} : value.mappings;
    if (!isObject(mappings)) fail('mappings is not an object');
    for (const [name, mapping] of Object.entries(mappings)) {
        if (!isRepositoryName(name)) fail(`"${name}" is not a repository name`);
        if (!isObject(mapping) || !Array.isArray(mapping.jiraProjects)
            || !mapping.jiraProjects.every(isJiraProjectKey)
            || (mapping.updatedAt !== undefined && typeof mapping.updatedAt !== 'string')) {
            fail(`the mapping of "${name}" does not list Jira project keys`);
        }
    }
    return { ...value, mappings };
}

const serialize = value => JSON.stringify(value, null, 2) + '\n';

// A document the store reads and writes: a file, or memory
function fileDocument(filePath, fileSystem) {
    const name = path.basename(filePath);
    return {
        name,
        async read() {
            try {
                return await fileSystem.readFile(filePath, 'utf8');
            } catch (error) {
                if (error.code === 'ENOENT') return undefined;
                throw new TrackedFileError(`${name}: cannot be read (${error.message})`);
            }
        },
        write: text => writeFileDurably(filePath, text, { fileSystem })
    };
}

function memoryDocument(name, initial) {
    let text = initial;
    return { name, read: async () => text, write: async next => { text = next; } };
}

/**
 * Opens the tracked set: reads tracked.json, or, when it is missing, builds it
 * from the union of projects.js (nothing when there is none) and writes it at
 * once. An invalid or unreadable file rejects with a TrackedFileError and is
 * left as it was.
 * @param {object} options
 * @param {string} options.filePath - tracked.json
 * @param {() => object | null} options.readProjects - projects.js, read at a first start only; null: nothing tracked
 * @param {{ access: Function, error: Function }} options.log
 * @param {object} [options.fileSystem] - fs/promises, for the tests
 * @returns {Promise<object>} the store: the repositories and jiraProjects sets, body(), allMappings(), addMappings, replaceMappings, mergeMappings, save, revision (see createStore)
 */
export async function openTrackedStore({ filePath, readProjects, log, fileSystem = fsPromises }) {
    removeTemporaryFilesOfStoppedProcesses(filePath);
    const document = fileDocument(filePath, fileSystem);

    let tracked;
    const text = await document.read();
    if (text !== undefined) {
        tracked = parseTracked(text, document.name);
    } else {
        const projects = readProjects();
        const repositories = new Set();
        const jiraProjects = new Set();
        for (const project of Object.values(projects ?? {})) {
            for (const name of project.repositories) repositories.add(name);
            for (const key of project.jiraProjects) jiraProjects.add(key);
        }
        tracked = parseTracked(JSON.stringify({ version: 1, repositories: [...repositories].sort(), jiraProjects: [...jiraProjects].sort(), mappings: {} }), 'projects.js');
        try {
            await document.write(serialize(tracked));
            log.access(projects == null
                ? `${document.name} written: nothing tracked (no projects.js), choose the repositories in the admin page`
                : `${document.name} written from projects.js: ${tracked.repositories.length} repositories, ${tracked.jiraProjects.length} Jira projects`);
        } catch (error) {
            log.error(`Error writing ${document.name}: ${error.message}`);
        }
    }
    return createStore({ document, tracked, log });
}

/**
 * The tracked set of fixture mode: the same rules over a document held in
 * memory, no file.
 * @param {object} content - what tracked.json would hold
 * @param {{ log?: { access: Function, error: Function } }} [options]
 */
export function createMemoryTrackedStore(content, { log = { access() {}, error() {} } } = {}) {
    const source = 'the fixture tracked set';
    const tracked = parseTracked(JSON.stringify(content), source);
    return createStore({ document: memoryDocument(source, serialize(tracked)), tracked, log });
}

// The store: the tracked sets, each repository's mapping in memory, and the
// queued writes of the document that keep them in step
function createStore({ document, tracked, log }) {
    const repositories = new Set(tracked.repositories);
    const jiraProjects = new Set(tracked.jiraProjects);
    // each repository's mapping as read at start, plus what was added since
    const memory = new Map(Object.entries(tracked.mappings).map(([name, mapping]) => [name, new Set(mapping.jiraProjects)]));
    // each repository's date, as read or set by a scan
    const dates = new Map(Object.entries(tracked.mappings).filter(([, mapping]) => mapping.updatedAt !== undefined).map(([name, mapping]) => [name, mapping.updatedAt]));
    // the additions and the scans' replacements not written yet
    const pending = new Map();
    const replacements = new Map();
    let revision = 0;
    let writing = Promise.resolve();

    // One repository's mapping replaced and dated, as a scan does (valid: sorted keys)
    function replaceOne(name, valid, updatedAt) {
        memory.set(name, new Set(valid));
        dates.set(name, updatedAt);
        pending.delete(name);
        replacements.set(name, { jiraProjects: valid, updatedAt });
    }

    // One key added to a repository's mapping, as a build does; whether it was new
    function growOne(name, key) {
        if (!memory.has(name)) memory.set(name, new Set());
        if (memory.get(name).has(key)) return false;
        memory.get(name).add(key);
        if (!pending.has(name)) pending.set(name, new Set());
        pending.get(name).add(key);
        return true;
    }

    // The keys that fit the pattern, once each, sorted
    const validKeys = keys => [...new Set([...keys].filter(isJiraProjectKey))].sort();

    // The string when Date.parse reads it, else undefined
    const parsedDate = value => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : undefined);

    // One write: the pending mappings, then the change; resolves whether it wrote (with strict it rejects on a failure instead)
    async function writeDocument(change, strict) {
        if (pending.size === 0 && replacements.size === 0 && !change) return false;
        const taken = new Map(pending);
        const snapshot = new Map([...pending].map(([name, keys]) => [name, new Set(keys)]));
        const replaced = new Map(replacements);
        try {
            const fileText = await document.read();
            let content;
            if (fileText === undefined) {
                const mappings = new Map([...memory].map(([name, keys]) => [name, { jiraProjects: [...keys].sort(), ...(dates.has(name) ? { updatedAt: dates.get(name) } : {}) }]));
                content = { version: 1, repositories: [...repositories].sort(), jiraProjects: [...jiraProjects].sort(), mappings: Object.fromEntries(mappings) };
            } else {
                const current = parseTracked(fileText, document.name);
                const mappings = new Map(Object.entries(current.mappings));
                for (const [name, replacement] of replaced) {
                    mappings.set(name, { ...mappings.get(name), jiraProjects: replacement.jiraProjects, updatedAt: replacement.updatedAt });
                }
                for (const [name, keys] of snapshot) {
                    const existing = mappings.get(name);
                    mappings.set(name, { ...existing, jiraProjects: [...new Set([...(existing?.jiraProjects ?? []), ...keys])].sort() });
                }
                content = { ...current, mappings: Object.fromEntries(mappings) };
            }
            if (change) content = change(content);
            await document.write(serialize(content));
        } catch (error) {
            if (strict) throw error;
            log.error(error instanceof TrackedFileError ? `${error.message}: the mappings are written at the next change` : `Error writing ${document.name}: ${error.message}`);
            return false;
        }
        for (const [name, keys] of snapshot) {
            // a scan deleted the entry, or a later growth made a new one: not this write's
            if (pending.get(name) !== taken.get(name)) continue;
            const left = pending.get(name);
            for (const key of keys) left.delete(key);
            if (left.size === 0) pending.delete(name);
        }
        for (const [name, written] of replaced) {
            if (replacements.get(name) === written) replacements.delete(name);
        }
        return true;
    }

    // Queued behind the writes already asked for; the queue never rejects
    function write(change, { strict }) {
        const result = writing.then(() => writeDocument(change, strict));
        writing = result.catch(() => {});
        return result;
    }

    return {
        repositories,
        jiraProjects,
        // the count of the Saves that changed the tracked Jira projects (index.mjs keys the selection entries by it)
        get revision() {
            return revision;
        },
        body() {
            return {
                repositories: [...repositories].sort().map(name => ({
                    name,
                    jiraProjects: [...(memory.get(name) ?? [])].filter(key => jiraProjects.has(key)).sort()
                })),
                jiraProjects: [...jiraProjects].sort()
            };
        },
        /**
         * Every mapping, sorted by repository: the Jira projects and, when a
         * scan or the file dated it, updatedAt.
         * @returns {Map<string, { jiraProjects: string[], updatedAt?: string }>}
         */
        allMappings() {
            return new Map([...memory].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, keys]) => [
                name,
                { jiraProjects: [...keys].sort(), ...(dates.has(name) ? { updatedAt: dates.get(name) } : {}) }
            ]));
        },
        /**
         * Adds the Jira projects the builds found per repository to the mappings:
         * memory at once (before any await, the answer of the build carries
         * them), the file after the writes already queued. Names outside the
         * patterns are skipped. Resolves whether it wrote; never rejects.
         * @param {Map<string, Iterable<string>>} found
         * @returns {Promise<boolean>}
         */
        addMappings(found) {
            let added = false;
            for (const [name, keys] of found) {
                if (!isRepositoryName(name)) continue;
                for (const key of keys) {
                    if (!isJiraProjectKey(key)) continue;
                    if (growOne(name, key)) added = true;
                }
            }
            if (!added) return Promise.resolve(false);
            return write(null, { strict: false });
        },
        /**
         * Replaces and dates the mapping of each repository a scan read: memory
         * at once, the file after the writes already queued. Names outside the
         * patterns are skipped. Resolves whether it wrote; never rejects.
         * @param {Map<string, Iterable<string>>} found
         * @param {string} updatedAt - the scan's date, ISO 8601
         * @returns {Promise<boolean>}
         */
        replaceMappings(found, updatedAt) {
            let replaced = false;
            for (const [name, keys] of found) {
                if (!isRepositoryName(name)) continue;
                replaceOne(name, validKeys(keys), updatedAt);
                replaced = true;
            }
            if (!replaced) return Promise.resolve(false);
            return write(null, { strict: false });
        },
        /**
         * Merges the mappings of an import, memory at once, the file after the
         * writes already queued. A name outside the pattern counts in neither
         * number. A repository absent here is taken. Both sides dated: the
         * later date wins whole (an equal or earlier one is kept). Only the
         * file's side dated (a date here that does not parse counts as none):
         * the keys united under the file's date. Otherwise the keys here lack
         * are added, the date here kept. Merged: taken, replaced, dated or
         * given a key; kept: left as it was.
         * @param {Map<string, { jiraProjects: string[], updatedAt?: string }>} found
         * @returns {{ merged: number, kept: number, written: Promise<boolean> }} written never rejects
         */
        mergeMappings(found) {
            let merged = 0;
            let kept = 0;
            for (const [name, mapping] of found) {
                if (!isRepositoryName(name)) continue;
                const keys = validKeys(mapping.jiraProjects);
                const date = parsedDate(mapping.updatedAt);
                const here = memory.get(name);
                const hereDate = parsedDate(dates.get(name));
                if (!here) {
                    if (date) {
                        replaceOne(name, keys, date);
                    } else {
                        memory.set(name, new Set(keys));
                        pending.set(name, new Set(keys));
                    }
                    merged++;
                } else if (date && hereDate) {
                    if (Date.parse(date) > Date.parse(hereDate)) {
                        replaceOne(name, keys, date);
                        merged++;
                    } else {
                        kept++;
                    }
                } else if (date) {
                    replaceOne(name, [...new Set([...here, ...keys])].sort(), date);
                    merged++;
                } else {
                    let grown = false;
                    for (const key of keys) {
                        if (growOne(name, key)) grown = true;
                    }
                    if (grown) merged++;
                    else kept++;
                }
            }
            return { merged, kept, written: merged > 0 ? write(null, { strict: false }) : Promise.resolve(false) };
        },
        /**
         * Replaces the tracked sets, in the document and then in place in
         * memory. Rejects, changing nothing, when a name does not fit its
         * pattern, the document is invalid or cannot be written.
         * @param {{ repositories: string[], jiraProjects: string[] }} tracked
         * @returns {Promise<void>}
         */
        async save({ repositories: names, jiraProjects: keys }) {
            for (const name of names) {
                if (!isRepositoryName(name)) throw new Error(`"${name}" is not a repository name`);
            }
            for (const key of keys) {
                if (!isJiraProjectKey(key)) throw new Error(`"${key}" is not a Jira project key`);
            }
            const sortedNames = [...new Set(names)].sort();
            const sortedKeys = [...new Set(keys)].sort();
            await write(content => ({ ...content, repositories: sortedNames, jiraProjects: sortedKeys }), { strict: true });
            const jiraChanged = sortedKeys.join('\n') !== [...jiraProjects].sort().join('\n');
            repositories.clear();
            for (const name of sortedNames) repositories.add(name);
            jiraProjects.clear();
            for (const key of sortedKeys) jiraProjects.add(key);
            if (jiraChanged) revision += 1;
            log.access(`${document.name} saved: ${sortedNames.length} repositories, ${sortedKeys.length} Jira projects`);
        }
    };
}

/**
 * Whether a config.js failure is the old `require('./projects')` that PR 3
 * removed: the message to print, otherwise null. index.mjs prints it when
 * config.js fails to load.
 * @param {unknown} error
 * @returns {string | null}
 */
export function configRequiresProjects(error) {
    if (error?.code === 'MODULE_NOT_FOUND' && /^Cannot find module '\.\/projects(?:\.js)?'/.test(error.message)) {
        return "config.js requires ./projects, which is gone: remove the lines `const projects = require('./projects');` and `projects: projects,` from config.js, then start again";
    }
    return null;
}

/**
 * The selection a request names (?repository=…&jira=…): tracked names only,
 * matched exactly, each once and sorted.
 * @param {string} search - the query string of the request
 * @param {{ repositories: Set<string>, jiraProjects: Set<string> }} store
 * @param {object} [options]
 * @param {boolean} [options.jira=true] - whether the request may name Jira projects
 */
export function selectionFromRequest(search, store, { jira = true } = {}) {
    const parameters = new URLSearchParams(search);
    const repositories = parameters.getAll('repository').filter(name => name !== '');
    const jiraProjects = jira ? parameters.getAll('jira').filter(name => name !== '') : [];
    for (const name of repositories) {
        if (!store.repositories.has(name)) return { status: 404, body: { error: 'Not tracked', name } };
    }
    for (const name of jiraProjects) {
        if (!store.jiraProjects.has(name)) return { status: 404, body: { error: 'Not tracked', name } };
    }
    if (repositories.length === 0 && jiraProjects.length === 0) {
        return { status: 400, body: { error: jira ? 'No repository or Jira project' : 'No repository' } };
    }
    const selection = { repositories: [...new Set(repositories)].sort(), jiraProjects: [...new Set(jiraProjects)].sort() };
    selection.key = jira ? `${selection.repositories.join(',')}|${selection.jiraProjects.join(',')}` : selection.repositories.join(',');
    return { selection };
}
