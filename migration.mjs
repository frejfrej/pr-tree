/**
 * The export of the server's state for a migration, and the reading of an
 * import against the catalogue's names (#164): what is tracked, the mappings
 * from repositories to Jira projects, and the SYNC results of the current rule
 * version, in one JSON document.
 *
 * Pure: it reads and writes no file, calls no fetch and never sees config.js
 * (credentials are not part of an export). A name from the file is matched
 * through a Set before it is kept, and an object built from such names is a
 * Map or comes from Object.fromEntries, never an assignment (`constructor`,
 * `__proto__` and `toString` are names like any other, #105). The routes of
 * index.mjs hand the result to the tracked store and the sync cache, which do
 * the merging and the writing.
 */

const exportFormat = 'pr-tree-export';
const exportVersion = 1;
const syncKeyPattern = /^([A-Za-z0-9._-]+)\/([0-9a-f]{7,40})\.\.([0-9a-f]{7,40})$/;
const dayMs = 86400000;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

/**
 * The document of an export.
 * @param {{ tracked: { repositories: string[], jiraProjects: string[], mappings: Map<string, { jiraProjects: string[], updatedAt?: string }> }, syncResults: Object<string, object>, ruleVersion: number, now: Date }} state
 * @returns {object}
 */
export const buildExport = ({ tracked, syncResults, ruleVersion, now }) => ({
    format: exportFormat,
    version: exportVersion,
    exportedAt: now.toISOString(),
    tracked: {
        repositories: tracked.repositories,
        jiraProjects: tracked.jiraProjects,
        mappings: Object.fromEntries(tracked.mappings)
    },
    syncResults: { conflictRuleVersion: ruleVersion, entries: syncResults }
});

/**
 * Whether a parsed request body has the envelope of an export (its parts
 * checked for their type only; readImport checks the names and the contents).
 * @param {unknown} body
 * @returns {boolean}
 */
export const isExportEnvelope = (body) => {
    if (!isObject(body) || body.format !== exportFormat || body.version !== exportVersion) return false;
    const { tracked, syncResults } = body;
    if (!isObject(tracked)) return false;
    for (const list of [tracked.repositories, tracked.jiraProjects]) {
        if (list !== undefined && !Array.isArray(list)) return false;
    }
    if (tracked.mappings !== undefined && !isObject(tracked.mappings)) return false;
    if (syncResults === undefined) return true;
    return isObject(syncResults) && Number.isInteger(syncResults.conflictRuleVersion) && isObject(syncResults.entries);
};

/** A date of the file as ISO 8601, a date after now as now; null when it does not parse. */
const fileDate = (value, now) => {
    if (typeof value !== 'string') return null;
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : new Date(Math.min(time, now)).toISOString();
};

/** The strings of a list, once each, sorted: the Set's names first, the others second. */
const splitNames = (list, known) => {
    const kept = [];
    const unknown = [];
    for (const name of new Set(Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [])) {
        (known.has(name) ? kept : unknown).push(name);
    }
    return { kept: kept.sort(), unknown: unknown.sort() };
};

const readMappings = (mappings, { repositories, jiraProjects, now }) => {
    const kept = new Map();
    let dropped = 0;
    for (const [name, value] of Object.entries(mappings ?? {})) {
        if (!repositories.has(name) || !isObject(value) || !Array.isArray(value.jiraProjects)) {
            dropped++;
            continue;
        }
        const mapping = { jiraProjects: splitNames(value.jiraProjects, jiraProjects).kept };
        const updatedAt = fileDate(value.updatedAt, now);
        if (updatedAt !== null) mapping.updatedAt = updatedAt;
        kept.set(name, mapping);
    }
    return { kept, dropped };
};

/** The kept form of a SYNC result of either stored shape, or null. */
const readSyncResult = (value, now, oldest) => {
    if (!isObject(value)) return null;
    const computedAt = fileDate(value.computedAt, now);
    if (computedAt === null || Date.parse(computedAt) < oldest) return null;
    if (value.reason !== undefined && typeof value.reason !== 'string') return null;
    if (value.error === true) {
        if (value.conflicts !== undefined || typeof value.reason !== 'string') return null;
        return { error: true, reason: value.reason, computedAt };
    }
    if (typeof value.conflicts !== 'boolean' || (value.files !== undefined && !isStringList(value.files))) return null;
    const result = { conflicts: value.conflicts };
    if (value.files !== undefined) result.files = value.files;
    if (value.reason !== undefined) result.reason = value.reason;
    result.computedAt = computedAt;
    return result;
};

const readSyncResults = (syncResults, { repositories, ruleVersion, now, maxAgeDays }) => {
    const kept = new Map();
    if (syncResults === undefined) return { kept, dropped: 0 };
    const entries = Object.entries(syncResults.entries);
    if (syncResults.conflictRuleVersion !== ruleVersion) return { kept, dropped: entries.length };
    const oldest = now - maxAgeDays * dayMs;
    for (const [key, value] of entries) {
        const match = syncKeyPattern.exec(key);
        const result = match && repositories.has(match[1]) ? readSyncResult(value, now, oldest) : null;
        if (result !== null) kept.set(key, result);
    }
    return { kept, dropped: entries.length - kept.size };
};

/**
 * What an import file holds that this server's catalogue knows: the tracked
 * names (the others listed as unknown), the mappings and the SYNC results of
 * the current rule version, the file's dates as ISO 8601 clamped to now. Any
 * other content is dropped and counted.
 * @param {object} body an export envelope (isExportEnvelope true)
 * @param {{ repositories: Set<string>, jiraProjects: Set<string>, ruleVersion: number, now: number, maxAgeDays?: number }} context now in epoch ms
 * @returns {{ tracked: { repositories: string[], jiraProjects: string[] }, unknown: { repositories: string[], jiraProjects: string[] }, mappings: Map<string, { jiraProjects: string[], updatedAt?: string }>, mappingsDropped: number, syncEntries: Map<string, object>, syncDropped: number }}
 */
export const readImport = (body, { repositories, jiraProjects, ruleVersion, now, maxAgeDays = 90 }) => {
    const trackedRepositories = splitNames(body.tracked.repositories, repositories);
    const trackedJiraProjects = splitNames(body.tracked.jiraProjects, jiraProjects);
    const mappings = readMappings(body.tracked.mappings, { repositories, jiraProjects, now });
    const sync = readSyncResults(body.syncResults, { repositories, ruleVersion, now, maxAgeDays });
    return {
        tracked: { repositories: trackedRepositories.kept, jiraProjects: trackedJiraProjects.kept },
        unknown: { repositories: trackedRepositories.unknown, jiraProjects: trackedJiraProjects.unknown },
        mappings: mappings.kept,
        mappingsDropped: mappings.dropped,
        syncEntries: sync.kept,
        syncDropped: sync.dropped
    };
};
