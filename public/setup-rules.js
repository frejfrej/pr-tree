/**
 * What a setup is: its defaults, the rule of a clone's path, what each field
 * may hold, and the reading of a stored one, which never fails: a field missing
 * or invalid gets its own default, an invalid entry of clonePaths is left out
 * alone, and an unknown field is ignored. Where it is stored is
 * setup-store.js's. It touches no DOM and fetches nothing.
 */

/** The setup of a browser that keeps none */
export const defaultSetup = {
    git: 'cli',
    claude: 'none',
    prompt: 'Fetch the branch `{branch}` from origin. If this clone has no uncommitted\n' +
        'changes, switch to it and pull; otherwise create a git worktree on it.\n' +
        'Then, in that checkout, run: simplify then /ai-skills:sowi-review {pullRequest}',
    clonesFolder: '',
    clonePaths: {}
};

// "/…" or "X:\…", "X:/…"; two leading separators, in any mix, are a network path
const absolutePattern = /^(?:\/(?![/\\])|[A-Za-z]:[/\\])/;
// Claude Code refuses these in a link
const invisiblePattern = /[\p{C}\p{Default_Ignorable_Code_Point}]/u;

/**
 * Whether a value may be the path of a clone or of the folder of the clones:
 * absolute, no network path, no ".." segment, nothing invisible.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isClonePath(value) {
    return typeof value === 'string' && absolutePattern.test(value)
        && !value.split(/[/\\]/).includes('..') && !invisiblePattern.test(value);
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pathRule = 'an absolute path, not a network path, without ".." nor invisible characters';

// A row per field: a Save's refusal and the reading walk it. fromStored saves what
// it can of a stored value isValid refuses, or answers undefined
const fields = new Map([
    ['git', {
        expected: '"cli" or "sourcetree"',
        isValid: value => value === 'cli' || value === 'sourcetree'
    }],
    ['claude', {
        expected: '"none", "desktop" or "cli"',
        isValid: value => value === 'none' || value === 'desktop' || value === 'cli'
    }],
    ['prompt', {
        expected: 'a text of 4,000 characters at most, not blank',
        // \p{Cs} with the u flag is half a surrogate pair, on which encodeURIComponent throws
        isValid: value => typeof value === 'string' && value.trim() !== '' && value.length <= 4000 && !/\p{Cs}/u.test(value)
    }],
    ['clonesFolder', {
        expected: `"" or ${pathRule}`,
        isValid: value => value === '' || isClonePath(value)
    }],
    ['clonePaths', {
        expected: `a path by repository name, each ${pathRule}`,
        isValid: value => isObject(value) && Object.values(value).every(isClonePath),
        // never by assigning a key: a repository may be named __proto__
        fromStored: value => isObject(value) ? Object.fromEntries(Object.entries(value).filter(([, path]) => isClonePath(path))) : undefined
    }]
]);

/** Why a setup cannot be kept, the first field that is not valid, or null */
export function setupRefusal(setup) {
    for (const [name, { expected, isValid }] of fields) {
        if (!isValid(setup[name])) return `${name} must be ${expected}`;
    }
    return null;
}

/**
 * The setup a stored text holds, the defaults taking the place of what it does not.
 * @param {string | null} text
 * @returns {typeof defaultSetup} a new object
 */
export function setupOf(text) {
    let stored;
    try {
        stored = JSON.parse(text);
    } catch (error) {
        // not JSON: the defaults
    }
    return Object.fromEntries([...fields].map(([name, { isValid, fromStored }]) => {
        const value = isObject(stored) && Object.hasOwn(stored, name) ? stored[name] : undefined;
        const kept = isValid(value) ? value : fromStored?.(value);
        return [name, kept ?? structuredClone(defaultSetup[name])];
    }));
}
