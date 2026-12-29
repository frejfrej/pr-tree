import { readdirSync, unlinkSync } from 'fs';
import * as fsPromises from 'fs/promises';
import path from 'path';

/**
 * A file replaced durably: the new content reaches the disk before it
 * replaces the old file, so a crash or a power loss leaves the old content or
 * the new, never a truncated or empty one. The temporary files that a stopped
 * process left behind ("<file>.<pid>.tmp" of a pid no longer running) are
 * removed. A document (a named text, a file or memory) is read and written
 * through fileDocument and memoryDocument, a JSON one's text made by
 * serialize. Shared by sync-cache.mjs, tracked.mjs and setup.mjs; it knows
 * nothing of what the files hold, and does not queue writes: callers write
 * one at a time.
 */

/**
 * Writes content to filePath through a temporary file synced to the disk,
 * then a rename. The temporary file goes, and the error is rethrown, when the
 * write or the rename fails.
 * @param {string} filePath
 * @param {string} content
 * @param {object} [options]
 * @param {{ open: Function, rename: Function, unlink: Function }} [options.fileSystem] - the functions of fs/promises, for the tests
 * @param {number} [options.pid] - the process id in the temporary file's name
 */
export async function writeFileDurably(filePath, content, { fileSystem = fsPromises, pid = process.pid } = {}) {
    const temporary = temporaryFile(filePath, pid);
    try {
        const handle = await fileSystem.open(temporary, 'w');
        let closed = false;
        try {
            await handle.writeFile(content);
            await handle.sync();
            closed = true;
            await handle.close();
        } finally {
            // after a failed write or sync, its error is the one reported
            if (!closed) await handle.close().catch(() => {});
        }
        await fileSystem.rename(temporary, filePath);
    } catch (error) {
        await fileSystem.unlink(temporary).catch(() => {});
        throw error;
    }
    await syncDirectory(filePath, fileSystem);
}

/**
 * A document a store reads and writes: a file, replaced durably. Creating it
 * removes the temporary files of stopped processes.
 * @param {string} filePath
 * @param {object} [options]
 * @param {object} [options.fileSystem] - fs/promises, for the tests
 * @param {(message: string) => Error} [options.readError] - the error of a file that cannot be read
 * @returns {{ name: string, read: () => Promise<string | undefined>, write: (text: string) => Promise<void> }} read gives undefined for a missing file
 */
export function fileDocument(filePath, { fileSystem = fsPromises, readError = message => new Error(message) } = {}) {
    removeTemporaryFilesOfStoppedProcesses(filePath);
    const name = path.basename(filePath);
    return {
        name,
        async read() {
            try {
                return await fileSystem.readFile(filePath, 'utf8');
            } catch (error) {
                if (error.code === 'ENOENT') return undefined;
                throw readError(`${name}: cannot be read (${error.message})`);
            }
        },
        write: text => writeFileDurably(filePath, text, { fileSystem })
    };
}

/** The text of a stored JSON document */
export const serialize = value => JSON.stringify(value, null, 2) + '\n';

/** The same shape as fileDocument, held in memory: undefined until a write, or initial */
export function memoryDocument(name, initial) {
    let text = initial;
    return { name, read: async () => text, write: async next => { text = next; } };
}

// The rename itself on the disk; best effort: Windows opens a directory
// but cannot flush it, and some file systems refuse to sync one
async function syncDirectory(filePath, fileSystem) {
    let handle;
    try {
        handle = await fileSystem.open(path.dirname(filePath), 'r');
        await handle.sync();
    } catch {
        // the file is in place already
    } finally {
        await handle?.close().catch(() => {});
    }
}

function temporaryFile(filePath, pid) {
    return `${filePath}.${pid}.tmp`;
}

// A process killed during a write (Ctrl+C, a crash) leaves its temporary file;
// a pid still running may be another instance writing in the same directory
export function removeTemporaryFilesOfStoppedProcesses(filePath) {
    const directory = path.dirname(filePath);
    const prefix = `${path.basename(filePath)}.`;
    let names;
    try {
        names = readdirSync(directory);
    } catch {
        return;
    }
    for (const name of names) {
        if (!name.startsWith(prefix) || !name.endsWith('.tmp')) continue;
        const pid = name.slice(prefix.length, -'.tmp'.length);
        if (!/^[1-9]\d*$/.test(pid) || isRunning(Number(pid))) continue;
        try {
            unlinkSync(path.join(directory, name));
        } catch {
            // removed by another instance, or not ours to remove
        }
    }
}

function isRunning(pid) {
    try {
        process.kill(pid, 0); // signal 0: an existence check, nothing is sent
        return true;
    } catch (error) {
        return error.code === 'EPERM'; // running, under another user
    }
}
