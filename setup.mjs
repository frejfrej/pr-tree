/**
 * The setup of the person using the dashboard, kept in setup.json: which Git
 * tool they use. It is read once, at the start, and never stops it: it holds
 * preferences, so a file that cannot be read or holds no setup gives the
 * defaults, a field missing or invalid its own default, and both are logged
 * (a missing field is not). The file is left as it is until a Save, which
 * replaces it whole. The file is the store's document; fixture mode's document
 * is memory. It does not fetch anything, and serves nothing.
 */

import { serialize } from './durable-file.mjs';

// A row per field of the setup: the refusals, the file's reading and the defaults walk it
const fields = new Map([
    ['git', {
        defaultValue: 'cli',
        expected: '"cli" or "sourcetree"',
        isValid: value => value === 'cli' || value === 'sourcetree'
    }]
]);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalidReason = name => `${name} must be ${fields.get(name).expected}`;

/**
 * Why a Save's body is not a setup, or null. A setup is an object holding every
 * field and no other one.
 * @param {unknown} body
 * @returns {{ error: string, field?: string } | null}
 */
export function setupRefusal(body) {
    if (!isObject(body)) return { error: 'The setup must be an object' };
    for (const name of Object.keys(body)) {
        if (!fields.has(name)) return { error: 'Unknown field', field: name };
    }
    for (const [name, { isValid }] of fields) {
        if (!Object.hasOwn(body, name)) return { error: 'Missing field', field: name };
        if (!isValid(body[name])) return { error: invalidReason(name), field: name };
    }
    return null;
}

// The setup the text of the file holds, the defaults taking the place of what it does not
function readSetup(text, source, logError) {
    const setup = Object.fromEntries([...fields].map(([name, { defaultValue }]) => [name, defaultValue]));
    if (text === undefined) return setup;
    let value;
    try {
        value = JSON.parse(text);
    } catch (error) {
        // the message quotes the file, line breaks included
        logError(`${source}: not JSON (${error.message.replace(/\s+/g, ' ')}): the defaults are used`);
        return setup;
    }
    if (!isObject(value)) {
        logError(`${source}: not an object: the defaults are used`);
        return setup;
    }
    for (const name of Object.keys(value)) {
        // a name edited by hand may hold a line break
        if (!fields.has(name)) logError(`${source}: unknown field ${JSON.stringify(name)}, ignored`);
    }
    for (const [name, { isValid }] of fields) {
        if (!Object.hasOwn(value, name)) continue;
        if (isValid(value[name])) setup[name] = value[name];
        else logError(`${source}: ${invalidReason(name)}: its default is used`);
    }
    return setup;
}

/**
 * Reads the setup of the document. Never rejects.
 * @param {object} options
 * @param {{ name: string, read: () => Promise<string | undefined>, write: (text: string) => Promise<void> }} options.document
 * @param {{ access: Function, error: Function }} options.log
 * @returns {Promise<{ body: () => { git: string }, save: (setup: { git: string }) => Promise<void> }>} body is a copy; save takes a setup setupRefusal accepts, one at a time, and rejects, changing nothing, when the write fails
 */
export async function createSetup({ document, log }) {
    let text;
    try {
        text = await document.read();
    } catch (error) {
        log.error(`${error.message}: the defaults are used`);
    }
    let current = readSetup(text, document.name, log.error);
    let queue = Promise.resolve();
    return {
        body: () => ({ ...current }),
        save(setup) {
            const next = Object.fromEntries([...fields.keys()].map(name => [name, setup[name]]));
            const written = queue.then(async () => {
                await document.write(serialize(next));
                current = next;
                log.access(`${document.name} saved`);
            });
            // a failed write rejects its own Save only
            queue = written.catch(() => {});
            return written;
        }
    };
}
