/**
 * The page's preferences in localStorage (theme, sidebar, collapse state,
 * setup),
 * and in the tab's sessionStorage the dashboard view the admin page goes back
 * to and the confirmation a Save leaves for the dashboard (taken once), read
 * and written without ever throwing: in a private window or with blocked site
 * data the storage is unavailable, and the preference is then simply not
 * remembered.
 */

export function readStorage(key) {
    try {
        return localStorage.getItem(key);
    } catch (error) {
        return null;
    }
}

export function writeStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch (error) {
        // Storage unavailable (private window, blocked site data) or full: the preference is not remembered
    }
}

export function removeStorage(key) {
    try {
        localStorage.removeItem(key);
    } catch (error) {
        // Storage unavailable: nothing was remembered
    }
}

/** Every key of the storage starting with the prefix; none when the storage is unavailable */
export function storageKeys(prefix) {
    try {
        const keys = [];
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key !== null && key.startsWith(prefix)) keys.push(key);
        }
        return keys;
    } catch (error) {
        return [];
    }
}

/** The tab's sessionStorage entry; null when absent or when the storage is unavailable */
export function readSessionStorage(key) {
    try {
        return sessionStorage.getItem(key);
    } catch (error) {
        return null;
    }
}

export function writeSessionStorage(key, value) {
    try {
        sessionStorage.setItem(key, value);
    } catch (error) {
        // Storage unavailable (private window, blocked site data) or full: the entry is not remembered
    }
}

/** The tab's sessionStorage entry, removed once read; null when absent or when the storage is unavailable */
export function takeSessionStorage(key) {
    try {
        const value = sessionStorage.getItem(key);
        if (value !== null) sessionStorage.removeItem(key);
        return value;
    } catch (error) {
        return null;
    }
}
