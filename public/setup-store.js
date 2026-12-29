/**
 * The setup of the person using the dashboard, kept by their browser
 * (localStorage, one entry): the people sharing a server each have their own,
 * and the server knows none. Read at the load by the dashboard and the admin
 * page, written by the "Your setup" tab's Save. The defaults and what is valid
 * are setup-rules.js's. It touches no DOM and fetches nothing.
 */

import { readStorage, writeStorage } from './local-storage.js';
import { setupOf, setupRefusal } from './setup-rules.js';

export const SETUP_STORAGE_KEY = 'prTree.setup';

/** The setup of this browser, the defaults for what it does not hold; never throws */
export const readSetup = () => setupOf(readStorage(SETUP_STORAGE_KEY));

/**
 * Keeps a setup, whole, in this browser.
 * @returns {string | null} why it is not kept (what was there stays), or null
 */
export function saveSetup(setup) {
    const refusal = setupRefusal(setup);
    if (refusal) return refusal;
    const text = JSON.stringify(setup);
    writeStorage(SETUP_STORAGE_KEY, text);
    // writeStorage never throws: a blocked or full storage shows when read back
    return readStorage(SETUP_STORAGE_KEY) === text ? null : 'this browser does not let the dashboard keep data (a private window, blocked site data or a full storage)';
}
