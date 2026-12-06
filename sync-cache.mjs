import { readFileSync } from 'fs';
import * as fsPromises from 'fs/promises';
import { writeFileDurably, removeTemporaryFilesOfStoppedProcesses } from './durable-file.mjs';

/**
 * The conflicts of pull requests by "repo/destHash..sourceHash", kept on disk
 * across server restarts: a result only depends on the two commits, so it
 * never changes, as long as the conflict rule does not: the file keys start
 * with the rule version ("2:repo/destHash..sourceHash"), added here, and
 * only the entries of the version given at open are visible. Entries computed
 * more than maxAgeDays ago are dropped when the file is written (merged pull
 * requests leave their hashes behind), and so are those of any other rule
 * version. Only successful results are meant to be stored; a failure is
 * retried by the caller at the next load. A save is durable: the new file
 * reaches the disk before it replaces the old one, so a power loss leaves
 * one or the other, never an empty file. The temporary files that a stopped
 * process left behind ("sync-cache.json.<pid>.tmp" of a pid no longer
 * running) are removed at open. An import merges entries, keeping the fresh
 * ones already known; the export reads the fresh ones.
 */

export const syncCacheVersion = 1;
const dayMs = 24 * 60 * 60 * 1000;

/**
 * Opens (reads) the cache file. A missing file is an empty cache; an
 * unreadable one or another version is reported through onError and ignored.
 * @param {string} filePath - the JSON file
 * @param {object} options
 * @param {number} options.ruleVersion - the version of the conflict rule (conflictRuleVersion): the prefix of the keys, the other versions dropped at save
 * @param {number} [options.maxAgeDays=90] - entries older than this are dropped at save
 * @param {() => number} [options.now] - clock, for the tests
 * @param {(error: Error) => void} [options.onError] - called when the file cannot be used
 * @param {{ open: Function, rename: Function, unlink: Function }} [options.fileSystem] - the functions of fs/promises a save uses, for the tests (the read at open is the real file system's)
 */
export function openSyncCache(filePath, { ruleVersion, maxAgeDays = 90, now = () => Date.now(), onError = () => {}, fileSystem = fsPromises } = {}) {
    if (!Number.isInteger(ruleVersion)) throw new TypeError('openSyncCache needs the ruleVersion of its keys');
    const prefix = `${ruleVersion}:`;
    const entries = new Map(); // by file key, every version
    let dirty = false;
    let saving = Promise.resolve(false);

    try {
        const stored = JSON.parse(readFileSync(filePath, 'utf8'));
        if (stored && stored.version === syncCacheVersion && stored.entries && typeof stored.entries === 'object') {
            for (const [key, entry] of Object.entries(stored.entries)) {
                if (entry && typeof entry === 'object' && !Array.isArray(entry)) entries.set(key, entry);
            }
        } else {
            onError(new Error(`unexpected content in ${filePath}`));
        }
    } catch (error) {
        if (error.code !== 'ENOENT') onError(error);
    }

    // Computed within maxAgeDays; an unparsable date is not fresh
    const fresh = entry => Date.parse(entry.computedAt) >= now() - maxAgeDays * dayMs;

    // The entries too old to matter (an unparsable date goes too) and those
    // of another rule version, never looked up
    function prune() {
        for (const [key, entry] of entries) {
            if (!fresh(entry) || !key.startsWith(prefix)) entries.delete(key);
        }
    }

    removeTemporaryFilesOfStoppedProcesses(filePath);

    // The durable write (durable-file.mjs); a failure leaves the entries pending
    async function write(content) {
        try {
            await writeFileDurably(filePath, content, { fileSystem });
        } catch (error) {
            dirty = true; // the next save writes the entries again
            throw error;
        }
        return true;
    }

    return {
        /** The number of results of the current rule version */
        get size() {
            let count = 0;
            for (const key of entries.keys()) if (key.startsWith(prefix)) count++;
            return count;
        },
        /** The stored result of "repo/destHash..sourceHash" without its timestamp, null when unknown */
        get(key) {
            const entry = entries.get(prefix + key);
            if (!entry) return null;
            const { computedAt, ...result } = entry;
            return result;
        },
        set(key, result) {
            entries.set(prefix + key, { ...result, computedAt: new Date(now()).toISOString() });
            dirty = true;
        },
        /**
         * The fresh entries of the current rule version for an export: keys
         * without the version, values as stored (with computedAt), sorted by key.
         * @returns {Object<string, object>}
         */
        entriesForExport() {
            return Object.fromEntries([...entries]
                .filter(([key, entry]) => key.startsWith(prefix) && fresh(entry))
                .map(([key, entry]) => [key.slice(prefix.length), entry])
                .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
        },
        /**
         * Merges imported entries into memory (the caller calls save()): a fresh
         * entry known here is kept; any other is stored with its own computedAt.
         * @param {Map<string, object>} imported - by key without the version
         * @returns {{ added: number, kept: number }}
         */
        mergeEntries(imported) {
            let added = 0;
            let kept = 0;
            for (const [key, entry] of imported) {
                const known = entries.get(prefix + key);
                if (known && fresh(known)) {
                    kept++;
                } else {
                    entries.set(prefix + key, entry);
                    added++;
                }
            }
            if (added > 0) dirty = true;
            return { added, kept };
        },
        /**
         * Writes the entries as they are now when something changed, after the
         * writes already queued (one at a time: they share the temporary file);
         * resolves to whether it wrote. Rejects when the write fails; the
         * entries then stay pending for the next save.
         */
        async save() {
            if (!dirty) return saving.then(() => false, () => false);
            prune();
            const content = JSON.stringify({ version: syncCacheVersion, entries: Object.fromEntries(entries) });
            dirty = false;
            saving = saving.then(() => write(content), () => write(content));
            return saving;
        }
    };
}
