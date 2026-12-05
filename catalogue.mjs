import { isRepositoryName, isJiraProjectKey } from './tracked.mjs';
import { RateLimitError } from './atlassian-fetch.mjs';

/**
 * What the admin page lists: every repository of the workspace (its Bitbucket
 * project, its last update) and every Jira project of the site (its name),
 * read page by page through the injected fetch (atlassianFetch), only the
 * names tracked.json can hold. The server keeps the result in cache.mjs for an
 * hour and joins it with the tracked set at each answer (joinCatalogue); the
 * scan of the repositories' Jira projects is scanRepositories. It reads no
 * config.js. Nothing is written but the mappings scanRepositories hands to the store.
 */

// The most pages of Jira projects one read takes (100 each): an endpoint that
// ignored startAt would answer the same page until a 429 paused the dashboard
// for 10 minutes (CLAUDE.md pitfall 4)
const maxJiraProjectPages = 50;

/**
 * @param {object} options
 * @param {typeof fetch} options.fetch - sends a request to Atlassian (the server passes atlassianFetch)
 * @param {string} options.workspace - the Bitbucket workspace slug
 * @param {string} options.bbAuth - the Base64 credentials of the Bitbucket Authorization header
 * @param {string} options.jiraSiteName - the subdomain of atlassian.net
 * @param {string} options.jiraAuth - the Base64 credentials of the Jira Authorization header
 * @param {{ access: (message: string) => void, error: (message: string) => void, performance: (message: string) => void }} options.log - the logs
 * @param {number} [options.timeoutMs=30000] - the timeout of one request
 */
export function createCatalogue({ fetch, workspace, bbAuth, jiraSiteName, jiraAuth, log, timeoutMs = 30000 }) {
    let requests = 0;

    // One GET with its credentials: the parsed body of an ok response, otherwise
    // an error with the status, the body drained first so the socket is released
    async function getJson(url, auth) {
        requests++;
        const response = await fetch(url, {
            method: 'GET',
            signal: AbortSignal.timeout(timeoutMs),
            headers: { 'Authorization': `Basic ${auth}`, 'Accept': 'application/json' }
        });
        if (response.ok) return response.json();
        await response.text().catch(() => '');
        throw new Error(`Request failed with status code ${response.status}`);
    }

    async function readRepositories() {
        const repositories = [];
        let url = `https://api.bitbucket.org/2.0/repositories/${workspace}?pagelen=100&fields=next,values.slug,values.project.key,values.project.name,values.updated_on`;
        while (url) {
            const page = await getJson(url, bbAuth);
            for (const value of page.values ?? []) {
                repositories.push({
                    name: value.slug,
                    project: value.project ? { key: value.project.key, name: value.project.name } : null,
                    updatedOn: value.updated_on ?? null
                });
            }
            url = page.next ?? null;
        }
        return repositories;
    }

    async function readJiraProjects() {
        const projects = [];
        let startAt = 0;
        for (let pages = 0; ; pages++) {
            if (pages === maxJiraProjectPages) throw new Error(`Catalogue: more than ${maxJiraProjectPages} pages of Jira projects`);
            const page = await getJson(`https://${jiraSiteName}.atlassian.net/rest/api/3/project/search?maxResults=100&startAt=${startAt}`, jiraAuth);
            const values = page.values ?? [];
            for (const value of values) projects.push({ key: value.key, name: value.name });
            startAt += values.length;
            if (page.isLast === true || values.length === 0) return projects;
        }
    }

    const byName = key => (first, second) => (first[key] < second[key] ? -1 : first[key] > second[key] ? 1 : 0);

    async function readCatalogue() {
        const startTime = Date.now();
        requests = 0;
        const [allRepositories, allProjects] = await Promise.all([readRepositories(), readJiraProjects()]);
        const repositories = allRepositories.filter(entry => isRepositoryName(entry.name));
        const jiraProjects = allProjects.filter(entry => isJiraProjectKey(entry.key));
        const leftOut = [
            ...allRepositories.filter(entry => !isRepositoryName(entry.name)).map(entry => entry.name),
            ...allProjects.filter(entry => !isJiraProjectKey(entry.key)).map(entry => entry.key)
        ];
        if (leftOut.length > 0) {
            log.error(`Catalogue: left out, not names tracked.json can hold: ${leftOut.map(name => JSON.stringify(name)).join(', ')}`);
        }
        repositories.sort(byName('name'));
        jiraProjects.sort(byName('key'));
        log.performance(`Catalogue: ${repositories.length} repositories, ${jiraProjects.length} Jira projects, ${requests} requests - Duration: ${Date.now() - startTime}ms`);
        return { repositories, jiraProjects };
    }

    return { readCatalogue };
}

/**
 * The answer of GET /api/catalogue: each catalogue name with its tracked state
 * (and each repository's mapping, null when none), and the tracked names the
 * catalogue lacks (`missing`). The catalogue's other fields (readAt) are kept.
 */
export function joinCatalogue(catalogue, store) {
    const mappings = store.allMappings();
    const repositories = catalogue.repositories.map(entry => ({ ...entry, tracked: store.repositories.has(entry.name), mapping: mappings.get(entry.name) ?? null }));
    const jiraProjects = catalogue.jiraProjects.map(entry => ({ ...entry, tracked: store.jiraProjects.has(entry.key) }));
    const inCatalogue = { repositories: new Set(catalogue.repositories.map(entry => entry.name)), jiraProjects: new Set(catalogue.jiraProjects.map(entry => entry.key)) };
    const missing = {
        repositories: [...store.repositories].filter(name => !inCatalogue.repositories.has(name)).sort(),
        jiraProjects: [...store.jiraProjects].filter(key => !inCatalogue.jiraProjects.has(key)).sort()
    };
    return { ...catalogue, repositories, jiraProjects, missing };
}

/**
 * The work of POST /api/scan once the route checked the names: each name once,
 * its Jira projects scanned (scanRepository, which logs a failure), the
 * mappings found replaced and dated in the store (memory at once, the write
 * logs its own failure). A rate-limit pause ends the scan: what was scanned is
 * kept, the scans still queued are refused without being sent.
 * @returns {Promise<{ scanned: Object<string, { jiraProjects: string[], updatedAt: string }>, failed: string[], rateLimited: boolean }>}
 */
export async function scanRepositories({ names, jiraRegex, scanRepository, store, now = () => new Date() }) {
    const unique = [...new Set(names)];
    const results = await Promise.allSettled(unique.map(name => scanRepository(name, jiraRegex)));
    const found = new Map();
    const failed = [];
    let rateLimited = false;
    results.forEach((result, index) => {
        if (result.status === 'fulfilled') found.set(unique[index], result.value);
        else if (result.reason instanceof RateLimitError) rateLimited = true;
        else failed.push(unique[index]);
    });
    const updatedAt = now().toISOString();
    if (found.size > 0) store.replaceMappings(found, updatedAt);
    const scanned = Object.fromEntries([...found].map(([name, jiraProjects]) => [name, { jiraProjects, updatedAt }]));
    return { scanned, failed, rateLimited };
}
