// cache.mjs
import NodeCache from 'node-cache';

// The default TTL of an entry: 2 minutes (120 seconds)
const defaultTtl = 120;

// Initialize cache with the default TTL
const cache = new NodeCache({
    stdTTL: defaultTtl,
    checkperiod: 60, // Check for expired keys every 60 seconds
    useClones: false // Store references instead of cloning objects
});

// Cache keys for different types of data
const CACHE_KEYS = {
    PROJECT_DATA: (projectName) => `project_${projectName}`,
    SYNC_STATUSES: (projectName) => `sync_statuses_${projectName}`,
    SELECTION_DATA: (selectionKey) => `selection_${selectionKey}`,
    PROJECTS_LIST: 'projects_list',
    REPOSITORY: (repositoryName) => `repository_${repositoryName}`,
    BOARDS: (jiraProject) => `boards_${jiraProject}`
};

// The builds in flight, by cache key
const pendingBuilds = new Map();

/**
 * The cached value of a key, or the value built on a miss. Concurrent calls
 * for one key share one build: a second browser tab, or the SYNC load during
 * a page load, would otherwise send every Atlassian request of the build again.
 * A failure (a RateLimitError included) reaches every call sharing the build
 * and is not cached: the next call builds again.
 * @param {string} key - Cache key
 * @param {() => Promise<{ data: any, ttl?: number, keep?: boolean }>} build - the value and its TTL in seconds (the default TTL when undefined); `keep: false` caches nothing, the calls sharing the build still get the value
 * @returns {Promise<any>} Cached or freshly built data
 */
async function getOrBuild(key, build) {
    const cachedData = cache.get(key);
    if (cachedData !== undefined) {
        return cachedData;
    }

    let pending = pendingBuilds.get(key);
    if (!pending) {
        pending = (async () => {
            const { data, ttl, keep = true } = await build();
            if (keep) cache.set(key, data, ttl);
            return data;
        })().finally(() => pendingBuilds.delete(key));
        pendingBuilds.set(key, pending);
    }
    return pending;
}

/**
 * Get projects list from cache or fetch from source
 * @param {function} fetchProjects - Function to fetch projects if cache miss
 * @returns {Promise<Array>} List of projects
 */
export async function getCachedProjects(fetchProjects) {
    return getOrBuild(CACHE_KEYS.PROJECTS_LIST, async () => ({ data: await fetchProjects(), ttl: 300 })); // 5 minutes TTL
}

// The TTL of project data a tolerated Jira failure left with gaps (its
// `incomplete`, project-data.mjs): short, so the next request after it retries
// the failed part, but long enough for the SYNC load started after a page load
const partialProjectDataTtl = 30;

// The least a project entry is kept, even when a repository entry it read
// expired during its build: the SYNC load after a page load reads the project
// entry (index.mjs) and must still share it
const projectDataFloorTtl = 30;

// How long the scrum boards of a Jira project are kept: boards rarely change,
// and a new one shows within the hour
const boardsTtl = 3600;

/**
 * The entries one build reads, and the earliest expiry among the repository
 * entries it read. The project entry and the selection entry are capped by it.
 * @returns {{ entries: { repository: (repositoryName: string, listPullRequests: () => Promise<object[]>) => Promise<object[]>, boards: (jiraProject: string, fetchBoards: () => Promise<{ id: number, name: string }[]>) => Promise<{ id: number, name: string }[]> }, firstRepositoryExpiry: () => number }}
 *   firstRepositoryExpiry in epoch ms, Infinity when no repository entry was read
 */
function buildEntries() {
    let firstExpiry = Infinity;
    const entries = {
        // The open pull requests of a repository, every page, shared by every
        // project listing it and kept the default TTL. The array is the entry
        // itself: the caller never changes it
        async repository(repositoryName, listPullRequests) {
            const key = CACHE_KEYS.REPOSITORY(repositoryName);
            const pullRequests = await getOrBuild(key, async () => ({ data: await listPullRequests() }));
            const expiry = cache.getTtl(key); // epoch ms, 0 when it never expires, undefined when gone already
            firstExpiry = Math.min(firstExpiry, expiry === undefined ? Date.now() : expiry === 0 ? Infinity : expiry);
            return pullRequests;
        },
        // The scrum boards of a Jira project, { id, name } each, kept an hour
        boards(jiraProject, fetchBoards) {
            return getOrBuild(CACHE_KEYS.BOARDS(jiraProject), async () => ({ data: await fetchBoards(), ttl: boardsTtl }));
        }
    };
    return { entries, firstRepositoryExpiry: () => firstExpiry };
}

/**
 * Get project data from cache or fetch from source. The build gets the entries
 * it reads its repositories and boards through (a build that ignores them works
 * as before). The data is kept for the default TTL, or for 30 seconds when it
 * names gaps in `incomplete`, and never past the first expiry among the
 * repository entries the build read, so that its Bitbucket data is never older
 * than theirs; but never under 30 seconds, since the SYNC route reads this entry
 * and the SYNC load after a page load must still share it (#157, spec §6.1)
 * @param {string} projectName - Project identifier
 * @param {(entries: object) => Promise<Object>} fetchProjectData - Function to fetch project data if cache miss, given the entries
 * @returns {Promise<Object>} Project data
 */
export async function getCachedProjectData(projectName, fetchProjectData) {
    return getOrBuild(CACHE_KEYS.PROJECT_DATA(projectName), async () => {
        const { entries, firstRepositoryExpiry } = buildEntries();
        const data = await fetchProjectData(entries);
        const baseTtl = data?.incomplete?.length ? partialProjectDataTtl : defaultTtl;
        const untilRepositories = Math.max(projectDataFloorTtl, Math.floor((firstRepositoryExpiry() - Date.now()) / 1000));
        return { data, ttl: Math.min(baseTtl, untilRepositories) };
    });
}

/**
 * Get the data of a selection from cache or build it. The build gets the entries
 * it reads its repositories and boards through. The data is kept for the default
 * TTL, or for 30 seconds when it names gaps in `incomplete`, and never past the
 * first expiry among the repository entries the build read, so that its Bitbucket
 * data is never older than theirs. There is no floor: the SYNC route reads the
 * repository entries, not this one (spec §6.1), so an entry whose repository
 * entry expired during its build is not kept at all (the calls sharing the build
 * still get it).
 * @param {string} selectionKey - the selection's key
 * @param {(entries: object) => Promise<Object>} build - builds the selection data on a miss, given the entries
 * @returns {Promise<Object>} Selection data
 */
export async function getCachedSelectionData(selectionKey, build) {
    return getOrBuild(CACHE_KEYS.SELECTION_DATA(selectionKey), async () => {
        const { entries, firstRepositoryExpiry } = buildEntries();
        const data = await build(entries);
        const baseTtl = data?.incomplete?.length ? partialProjectDataTtl : defaultTtl;
        const untilRepositories = Math.floor((firstRepositoryExpiry() - Date.now()) / 1000);
        if (untilRepositories < 1) return { data, keep: false };
        return { data, ttl: Math.min(baseTtl, untilRepositories) };
    });
}

/**
 * The open pull requests of a repository from the repository entry the
 * selection builds read (the SYNC route shares them), or listed on a miss
 * @param {string} repositoryName
 * @param {() => Promise<object[]>} listPullRequests - lists them on a miss
 * @returns {Promise<object[]>} The entry itself: never changed by the caller
 */
export async function getCachedRepository(repositoryName, listPullRequests) {
    return buildEntries().entries.repository(repositoryName, listPullRequests);
}

/**
 * Get sync statuses (conflicts for every pull request of a project) from cache
 * or fetch from source. The fetch function decides the TTL: the server keeps
 * only the responses built during an Atlassian rate-limit window, until it
 * closes; the calls made while a computation runs share it either way.
 * @param {string} projectName - Project identifier
 * @param {function} fetchSyncStatuses - Async function returning { data, ttl, keep } on cache miss (ttl in seconds, keep false to cache nothing)
 * @returns {Promise<Object>} Sync statuses data
 */
export async function getCachedSyncStatuses(projectName, fetchSyncStatuses) {
    return getOrBuild(CACHE_KEYS.SYNC_STATUSES(projectName), fetchSyncStatuses);
}

/**
 * How long a SYNC response is kept (#49): until the end of the rate-limit pause
 * it was built in, so the clicks meanwhile send nothing; outside a pause not at
 * all, so each click on the load button computes again
 * @param {{ rateLimited: boolean, remainingMs: number }} pause - the pause when the response was built (atlassian.pause())
 * @returns {{ ttl: number } | { keep: false }} to spread into the build's answer to getCachedSyncStatuses
 */
export function syncStatusesKeep(pause) {
    return pause.rateLimited ? { ttl: Math.max(1, Math.ceil(pause.remainingMs / 1000)) } : { keep: false };
}

/**
 * Raise the TTL of every cached entry so that nothing expires before the given
 * number of seconds from now. Entries expiring later are left untouched.
 * Used to keep serving cached data while Atlassian requests are paused after an HTTP 429.
 * @param {number} seconds - Minimum remaining TTL in seconds
 */
export function raiseAllCacheTtls(seconds) {
    const target = Date.now() + seconds * 1000;
    for (const key of cache.keys()) {
        const expiry = cache.getTtl(key); // epoch ms, 0 when the key never expires
        if (expiry !== undefined && expiry !== 0 && expiry < target) {
            cache.ttl(key, seconds);
        }
    }
}

/**
 * Get cache statistics: node-cache's counters, and each entry with its expiry
 * (an ISO time, null when it never expires), sorted by key
 * @returns {{ hits: number, misses: number, keys: number, ksize: number, vsize: number, entries: { key: string, expiresAt: string | null }[] }} Cache statistics
 */
export function getCacheStats() {
    // First: getTtl purges an expired key node-cache still holds, so that
    // `keys` below counts the same entries
    const entries = cache.keys().sort().flatMap(key => {
        const expiry = cache.getTtl(key);
        if (expiry === undefined) return [];
        return [{ key, expiresAt: expiry === 0 ? null : new Date(expiry).toISOString() }];
    });
    return { ...cache.getStats(), entries };
}