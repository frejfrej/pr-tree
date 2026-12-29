/**
 * The setup of the person using the dashboard, the pure parts shared by the
 * dashboard and the admin page. It touches no DOM and fetches nothing.
 */

/** The page's fallback, equal to the server's defaults (setup.mjs) */
export const defaultSetup = { git: 'cli' };

// The setup's fields and their names in the unsaved summary
const fieldNames = [['git', 'the Git tool']];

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
