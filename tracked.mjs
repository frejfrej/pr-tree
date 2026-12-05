import path from 'path';
import * as fsPromises from 'fs/promises';
import { writeFileDurably, removeTemporaryFilesOfStoppedProcesses } from './durable-file.mjs';

/**
 * The tracked repositories and Jira projects of the dashboard: read from
 * tracked.json at start (written from projects.js at a first start, edited by
 * hand until the admin of PR 3), their mappings (the Jira projects the pull
 * requests of each repository mention, grown by the builds and written
 * durably), and the names a request may carry (selectionFromRequest). The
 * sets are the start's: a hand edit is read at the next start. It does not
 * fetch anything.
 */

const repositoryPattern = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
const jiraProjectPattern = /^[A-Z][A-Z0-9_]*$/;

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
        if (typeof name !== 'string' || !repositoryPattern.test(name)) fail(`"${name}" is not a repository name`);
    }
    for (const key of value.jiraProjects) {
        if (typeof key !== 'string' || !jiraProjectPattern.test(key)) fail(`"${key}" is not a Jira project key`);
    }
    const mappings = value.mappings === undefined ? {} : value.mappings;
    if (!isObject(mappings)) fail('mappings is not an object');
    for (const [name, mapping] of Object.entries(mappings)) {
        if (!repositoryPattern.test(name)) fail(`"${name}" is not a repository name`);
        if (!isObject(mapping) || !Array.isArray(mapping.jiraProjects)
            || !mapping.jiraProjects.every(key => typeof key === 'string' && jiraProjectPattern.test(key))
            || (mapping.updatedAt !== undefined && typeof mapping.updatedAt !== 'string')) {
            fail(`the mapping of "${name}" does not list Jira project keys`);
        }
    }
    return { ...value, mappings };
}

const serialize = value => JSON.stringify(value, null, 2) + '\n';

/**
 * Opens the tracked set: reads tracked.json, or, when it is missing, builds it
 * from the union of projects.js and writes it at once. An invalid or
 * unreadable file rejects with a TrackedFileError and is left as it was.
 * @param {object} options
 * @param {string} options.filePath - tracked.json
 * @param {() => object} options.readProjects - projects.js, read at a first start only
 * @param {{ access: Function, error: Function }} options.log
 * @param {object} [options.fileSystem] - fs/promises, for the tests
 */
export async function openTrackedStore({ filePath, readProjects, log, fileSystem = fsPromises }) {
    const fileName = path.basename(filePath);
    removeTemporaryFilesOfStoppedProcesses(filePath);

    let tracked;
    let text;
    try {
        text = await fileSystem.readFile(filePath, 'utf8');
    } catch (error) {
        if (error.code !== 'ENOENT') throw new TrackedFileError(`${fileName}: cannot be read (${error.message})`);
    }
    if (text !== undefined) {
        tracked = parseTracked(text, fileName);
    } else {
        const repositories = new Set();
        const jiraProjects = new Set();
        for (const project of Object.values(readProjects())) {
            for (const name of project.repositories) repositories.add(name);
            for (const key of project.jiraProjects) jiraProjects.add(key);
        }
        tracked = parseTracked(JSON.stringify({ version: 1, repositories: [...repositories].sort(), jiraProjects: [...jiraProjects].sort(), mappings: {} }), 'projects.js');
        try {
            await writeFileDurably(filePath, serialize(tracked), { fileSystem });
            log.access(`${fileName} written from projects.js: ${tracked.repositories.length} repositories, ${tracked.jiraProjects.length} Jira projects`);
        } catch (error) {
            log.error(`Error writing ${fileName}: ${error.message}`);
        }
    }

    const repositories = new Set(tracked.repositories);
    const jiraProjects = new Set(tracked.jiraProjects);
    // each repository's mapping as read at start, plus what was added since
    const memory = new Map(Object.entries(tracked.mappings).map(([name, mapping]) => [name, new Set(mapping.jiraProjects)]));
    // the additions not written yet
    const pending = new Map();
    let writing = Promise.resolve();

    // Writes the pending additions; resolves whether it wrote, never rejects
    async function writePending() {
        if (pending.size === 0) return false;
        const snapshot = new Map([...pending].map(([name, keys]) => [name, new Set(keys)]));
        try {
            let fileText;
            try {
                fileText = await fileSystem.readFile(filePath, 'utf8');
            } catch (error) {
                if (error.code !== 'ENOENT') throw new TrackedFileError(`${fileName}: cannot be read (${error.message})`);
            }
            let content;
            if (fileText === undefined) {
                const mappings = new Map([...memory].map(([name, keys]) => [name, { jiraProjects: [...keys].sort() }]));
                content = { version: 1, repositories: [...repositories].sort(), jiraProjects: [...jiraProjects].sort(), mappings: Object.fromEntries(mappings) };
            } else {
                const current = parseTracked(fileText, fileName);
                const mappings = new Map(Object.entries(current.mappings));
                for (const [name, keys] of snapshot) {
                    const existing = mappings.get(name);
                    mappings.set(name, { ...existing, jiraProjects: [...new Set([...(existing?.jiraProjects ?? []), ...keys])].sort() });
                }
                content = { ...current, mappings: Object.fromEntries(mappings) };
            }
            await writeFileDurably(filePath, serialize(content), { fileSystem });
        } catch (error) {
            log.error(error instanceof TrackedFileError ? `${error.message}: the mappings are written at the next change` : `Error writing ${fileName}: ${error.message}`);
            return false;
        }
        for (const [name, keys] of snapshot) {
            const left = pending.get(name);
            for (const key of keys) left.delete(key);
            if (left.size === 0) pending.delete(name);
        }
        return true;
    }

    return {
        repositories,
        jiraProjects,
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
                if (!repositoryPattern.test(name)) continue;
                for (const key of keys) {
                    if (!jiraProjectPattern.test(key)) continue;
                    if (!memory.has(name)) memory.set(name, new Set());
                    if (memory.get(name).has(key)) continue;
                    memory.get(name).add(key);
                    if (!pending.has(name)) pending.set(name, new Set());
                    pending.get(name).add(key);
                    added = true;
                }
            }
            if (!added) return Promise.resolve(false);
            const result = writing.then(writePending);
            writing = result;
            return result;
        }
    };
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
