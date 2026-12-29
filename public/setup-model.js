/**
 * The setup of the person using the dashboard, the pure parts shared by the
 * dashboard and the admin page. It touches no DOM and fetches nothing.
 */

// The setup's fields and their names in the unsaved summary
const fieldNames = [['git', 'the Git tool']];

/**
 * The clone of a repository: the path of its own, else the folder of the clones
 * joined with its name with the folder's own separator, else none.
 * @returns {string | null}
 */
export function cloneOf({ clonesFolder, clonePaths }, repositoryName) {
    // own property only: "constructor" and "__proto__" are repository names like any other (#105)
    if (Object.hasOwn(clonePaths, repositoryName)) return clonePaths[repositoryName];
    if (!clonesFolder) return null;
    const separator = clonesFolder.includes('\\') && !clonesFolder.includes('/') ? '\\' : '/';
    // A trailing separator is not doubled: "/" only under "/…", both kinds after a drive
    const folder = clonesFolder.replace(clonesFolder.startsWith('/') ? /\/+$/ : /[/\\]+$/, '');
    return `${folder}${separator}${repositoryName}`;
}

export const twoDigits = number => String(number).padStart(2, '0');

/** How a Save's confirmation starts: `date` the local time */
export const savedAtText = date => `Saved at ${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`;

const changedFields = (saved, draft) => fieldNames.filter(([field]) => saved[field] !== draft[field]).map(([, name]) => name);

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
