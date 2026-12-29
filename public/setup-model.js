/**
 * The setup of the person using the dashboard, the pure parts shared by the
 * dashboard and the admin page: the clone of a repository, the edits of the
 * "Your setup" tab and its unsaved summary. It touches no DOM and fetches
 * nothing.
 */

import { isClonePath } from './setup-rules.mjs';

// The setup's fields and their names in the unsaved summary
const fieldNames = [
    ['git', 'the Git tool'],
    ['claude', 'Claude'],
    ['prompt', 'the prompt'],
    ['clonesFolder', 'the clones folder'],
    ['clonePaths', 'the clone paths']
];

/** The path of its own of a repository, or undefined */
export function ownClonePath(clonePaths, repositoryName) {
    // own property only: "constructor" and "__proto__" are repository names like any other (#105)
    return Object.hasOwn(clonePaths, repositoryName) ? clonePaths[repositoryName] : undefined;
}

/**
 * The clone of a repository: the path of its own, else the folder of the clones
 * joined with its name with the folder's own separator, else none.
 * @returns {string | null}
 */
export function cloneOf({ clonesFolder, clonePaths }, repositoryName) {
    const ownPath = ownClonePath(clonePaths, repositoryName);
    if (ownPath !== undefined) return ownPath;
    if (!clonesFolder) return null;
    const separator = clonesFolder.includes('\\') && !clonesFolder.includes('/') ? '\\' : '/';
    // A trailing separator is not doubled: "/" only under "/…", both kinds after a drive
    const folder = clonesFolder.replace(clonesFolder.startsWith('/') ? /\/+$/ : /[/\\]+$/, '');
    return `${folder}${separator}${repositoryName}`;
}

/** A path as typed, without the spaces around it nor the one pair of `"` of Windows' "Copy as path" */
export function typedPath(text) {
    return text.trim().replace(/^"(.*)"$/s, '$1');
}

/** New clone paths, the one of `name` set to `path`, or left out for ''; the others as they were */
export function withClonePath(clonePaths, name, path) {
    // never by assigning a key: a repository may be named __proto__
    const entries = new Map(Object.entries(clonePaths));
    if (path === '') entries.delete(name);
    else entries.set(name, path);
    return Object.fromEntries(entries);
}

/** Whether a path is filled in and refused (the server's rule) */
export const isInvalidPath = path => path !== '' && !isClonePath(path);

/** What the line of a repository says: its clone, "no clone", or that the path typed is not valid */
export function cloneText(setup, name) {
    // What is typed is looked at, not the joined path: "C:" or "//" joined with a name would read as valid
    const typed = ownClonePath(setup.clonePaths, name) ?? setup.clonesFolder;
    if (typed === '') return 'no clone';
    return isInvalidPath(typed) ? 'not a valid path' : cloneOf(setup, name);
}

export const twoDigits = number => String(number).padStart(2, '0');

/** How a Save's confirmation starts: `date` the local time */
export const savedAtText = date => `Saved at ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

// Two clone paths by their entries, whatever their order
function sameClonePaths(first, second) {
    const names = Object.keys(first);
    return names.length === Object.keys(second).length
        && names.every(name => Object.hasOwn(second, name) && first[name] === second[name]);
}

const isSame = (field, saved, draft) => field === 'clonePaths' ? sameClonePaths(saved[field], draft[field]) : saved[field] === draft[field];

const changedFields = (saved, draft) => fieldNames.filter(([field]) => !isSame(field, saved, draft)).map(([, name]) => name);

export const isSetupUnsaved = (saved, draft) => changedFields(saved, draft).length > 0;

export function setupUnsavedSummary(saved, draft) {
    const changed = changedFields(saved, draft);
    if (changed.length === 0) return 'No unsaved change';
    return `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}: ${changed.join(', ')}`;
}

/** What is said after a Save of the setup: `date` the local time */
export function setupSavedText(date) {
    return `${savedAtText(date)}: your setup. Dashboard tabs already open follow once reloaded.`;
}
