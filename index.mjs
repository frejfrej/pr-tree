import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';
import { createRequire } from 'module';

import {
    getCachedSelectionData,
    getCachedRepository,
    getCachedSyncStatuses,
    syncStatusesKeep,
    getCacheStats,
    raiseAllCacheTtls,
    getCachedCatalogue
} from './cache.mjs';
import { parseFixtureOptions, fixtureConfig, createFixtureSource } from './fixtures/index.mjs';
import { RateLimitError, createAtlassianFetch } from './atlassian-fetch.mjs';
import { createSyncStatuses } from './sync-statuses.mjs';
import { createProjectData } from './project-data.mjs';
import { createCatalogue, joinCatalogue, scanRepositories } from './catalogue.mjs';
import { issueKeyRegex, jiraProjectsByRepository } from './project-assembly.mjs';
import { openTrackedStore, selectionFromRequest, TrackedFileError, configRequiresProjects } from './tracked.mjs';
import { createSetup, setupRefusal } from './setup.mjs';
import { fileDocument, memoryDocument } from './durable-file.mjs';
import { buildExport, isExportEnvelope, readImport } from './migration.mjs';
import { openSyncCache } from './sync-cache.mjs';
import { conflictRuleVersion } from './conflicts.mjs';
import { createLogFile } from './log-file.mjs';
import { securityHeaders } from './security-headers.mjs';
import { hostnameMatcher, createRequestGuard, canonicalHostname, isWildcardHost, loopbackHostnames } from './request-guard.mjs';
import { pageBuildHeader, pageBuildOf } from './page-build.mjs';

// config.js, outside fixture mode. One still requiring projects.js, which is gone, ends the start
// with the two lines to remove from it (Decision 11); any other failure is thrown as it is
async function readConfig() {
    try {
        return (await import('./config.js')).default;
    } catch (error) {
        const message = configRequiresProjects(error);
        if (!message) throw error;
        console.error(`${new Date().toISOString()} - ${message}`);
        process.exit(1);
    }
}

// Fixture mode (--fixtures): generated data instead of Atlassian, no config.js needed
const fixtureOptions = parseFixtureOptions();
const config = fixtureOptions.enabled ? fixtureConfig() : await readConfig();
const fixtureSource = fixtureOptions.enabled ? createFixtureSource({ scale: fixtureOptions.scale, chainDepth: fixtureOptions.chainDepth }) : null;

const app = express();
const port = process.env.PORT || 3000;
// The loopback interface, IPv4 and IPv6, unless PR_TREE_HOST opens another one (0.0.0.0 for every interface)
const host = process.env.PR_TREE_HOST || '127.0.0.1';
const hostnames = hostnameMatcher({
    host,
    extraHosts: (process.env.PR_TREE_ALLOWED_HOSTS || '').split(',').map(name => name.trim()).filter(Boolean),
    networkInterfaces: os.networkInterfaces,
    machineName: os.hostname()
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const jiraAuth = Buffer.from(`${config.jira.username}:${config.jira.apiKey}`).toString('base64');
const bbAuth = Buffer.from(`${config.bitbucket.username}:${config.bitbucket.password}`).toString('base64');

// Read package.json to get the version
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
const version = packageJson.version;
const releaseDate = packageJson.releaseDate || new Date().toISOString().split('T')[0]; // Use current date if not specified
const author = packageJson.author;
const license = packageJson.license;

// Every answer of the app, a refusal included, carries the Content-Security-Policy and the
// other security headers (security-headers.mjs; Express's own error pages keep its stricter
// default-src 'none'); Express does not announce itself
app.disable('x-powered-by');
app.use(securityHeaders);

// Before anything is served: requests addressed to another name (DNS rebinding) and
// /api requests sent by a page of another site get a 403 (request-guard.mjs)
app.use(createRequestGuard({ isAllowedHostname: hostnames.isAllowed, log: message => log(message, errorLogStream) }));

// Serve all files in the public folder of the dashboard, wherever it is started from (#107)
const publicDirectory = path.join(__dirname, 'public');
app.use(express.static(publicDirectory));

// Every /api answer names the page this server serves (page-build.mjs): a tab still running
// an earlier page asks for a reload instead of misreading the answers (#125)
const pageBuild = pageBuildOf(publicDirectory);
app.use('/api', (req, res, next) => {
    res.set(pageBuildHeader, pageBuild);
    next();
});

// The help modal fetches the README from the root. This route is the only
// thing served from the project directory: a static middleware mounted on it
// served config.js (the credentials), the logs and the sources too.
app.get('/README.md', (req, res) => {
    // The root keeps the dotfile check to the file name: under a dot-folder (a
    // worktree in .claude/, an install in ~/.local) an absolute path is refused
    res.sendFile('README.md', { root: __dirname }, error => {
        if (!error) return;
        // Without this callback Express would answer with the error and its absolute path
        log(`Error serving README.md: ${error.message}`, errorLogStream);
        if (!res.headersSent) res.status(404).send('Not Found');
    });
});

// Serve the version details
app.get('/api/version', (req, res) => {
    res.json({ version, releaseDate, author, license });
});

// The log files (log-file.mjs): written line by line, rotated at 10 MB, three old files kept
// (access.log.1 to .3); a file that cannot be written is reported on the console instead of
// crashing the server
const openLogFile = name => createLogFile(path.join(__dirname, name), {
    maxBytes: 10 * 1024 * 1024,
    keep: 3,
    onError: message => console.error(`${new Date().toISOString()} - ${message}`)
});
const accessLogStream = openLogFile('access.log');
const errorLogStream = openLogFile('error.log');
const performanceLogStream = openLogFile('performance.log');

// Logging function
function log(message, logStream) {
    const timestamp = new Date().toISOString();
    const logMessage = `${timestamp} - ${message}\n`;
    console.log(logMessage.trim()); // Log to console
    logStream.write(logMessage); // Log to file
}

// Custom logging middleware for access logs
app.use((req, res, next) => {
    const logMessage = `${req.method} ${req.path} - Query: ${JSON.stringify(req.query)} - IP: ${req.ip}`;
    log(logMessage, accessLogStream);
    next();
});

// A conflict result never changes for a pair of commits: the results are kept
// on disk and survive restarts (sync-cache.mjs); failures and partial results
// are computed again at the next load. The keys start with the version of the
// conflict rule (sync-cache.mjs adds it): the entries of another version are
// never looked up again, and go the next time the file is written.
const syncCache = openSyncCache(path.join(__dirname, 'sync-cache.json'), {
    ruleVersion: conflictRuleVersion,
    onError: error => log(`sync-cache.json ignored: ${error.message}`, errorLogStream)
});
log(`sync-cache.json: ${syncCache.size} conflict results loaded`, accessLogStream);

// Atlassian rate-limit circuit breaker (atlassian-fetch.mjs): after an HTTP 429,
// no request is sent to Atlassian and cached data keeps being served until 10
// minutes after the last 429 received.
const rateLimitBackoffSeconds = 600;
const atlassian = createAtlassianFetch({
    fetch,
    origins: ['https://api.bitbucket.org', `https://${config.jira.siteName}.atlassian.net`],
    backoffSeconds: rateLimitBackoffSeconds,
    onRateLimit: (url, until) => {
        raiseAllCacheTtls(rateLimitBackoffSeconds);
        log(`HTTP 429 received from ${url} - Atlassian requests paused until ${new Date(until).toISOString()}`, errorLogStream);
    }
});

// Every Atlassian request goes through this wrapper so a single 429 pauses them all.
async function atlassianFetch(url, options) {
    if (fixtureSource) {
        throw new Error(`Fixture mode: no request is sent to Atlassian (${url})`);
    }
    return atlassian.fetch(url, options);
}

// The SYNC computation (sync-statuses.mjs): every request goes through atlassianFetch
const { computeSyncStatuses } = createSyncStatuses({
    fetch: atlassianFetch,
    workspace: config.bitbucket.workspace,
    bbAuth,
    log: {
        error: message => log(message, errorLogStream),
        performance: message => log(message, performanceLogStream)
    },
    syncCache
});

// The selection data (project-data.mjs): the Bitbucket and Jira fetchers and the response of /api/pull-requests
const projectData = createProjectData({
    fetch: atlassianFetch,
    workspace: config.bitbucket.workspace,
    bbAuth,
    jiraSiteName: config.jira.siteName,
    jiraAuth,
    approvalFields: { approvers: config.jira.approversField, approvedBy: config.jira.approvedByField },
    log: {
        access: message => log(message, accessLogStream),
        error: message => log(message, errorLogStream),
        performance: message => log(message, performanceLogStream)
    }
});

// The catalogue of the admin page (catalogue.mjs): every repository of the workspace and every Jira
// project of the site, read through atlassianFetch, kept an hour (cache.mjs), dated by readAt;
// fixture mode reads the generator's
const catalogue = createCatalogue({
    fetch: atlassianFetch,
    workspace: config.bitbucket.workspace,
    bbAuth,
    jiraSiteName: config.jira.siteName,
    jiraAuth,
    log: {
        access: message => log(message, accessLogStream),
        error: message => log(message, errorLogStream),
        performance: message => log(message, performanceLogStream)
    }
});
const readCachedCatalogue = ({ refresh = false } = {}) => getCachedCatalogue(async () => ({
    readAt: new Date().toISOString(),
    ...(fixtureSource ? fixtureSource.readCatalogue() : await catalogue.readCatalogue())
}), { refresh });

// The tracked repositories and Jira projects (tracked.mjs): tracked.json, written when it is missing
// (from projects.js when the user kept one, empty otherwise), changed by the admin page's Save;
// fixture mode has its own and never touches the file. A name from a URL reaches an Atlassian URL
// only after an exact match against these sets (#105, #159)
let tracked;
if (fixtureSource) {
    tracked = fixtureSource.tracked;
} else {
    try {
        tracked = await openTrackedStore({
            filePath: path.join(__dirname, 'tracked.json'),
            readProjects: () => (fs.existsSync(path.join(__dirname, 'projects.js')) ? createRequire(import.meta.url)('./projects.js') : null),
            log: { access: message => log(message, accessLogStream), error: message => log(message, errorLogStream) }
        });
    } catch (error) {
        if (!(error instanceof TrackedFileError)) throw error;
        const remedy = error.message.startsWith('projects.js') ? 'fix projects.js, then start again' : 'fix the file or remove it (a start without it tracks nothing, or reads projects.js when there is one), then start again';
        log(`${error.message}: ${remedy}`, errorLogStream);
        process.exit(1);
    }
}

// The setup of the person using the dashboard (setup.mjs): setup.json, written by the admin page's
// Save only; fixture mode holds it in memory and never touches the file
const setup = await createSetup({
    document: fixtureSource ? memoryDocument('the fixture setup') : fileDocument(path.join(__dirname, 'setup.json')),
    log: { access: message => log(message, accessLogStream), error: message => log(message, errorLogStream) }
});

app.get('/api/cache/stats', (req, res) => {
    const stats = getCacheStats();
    res.json(stats);
});

app.get('/api/tracked', (req, res) => {
    res.json(tracked.body());
});

app.get('/api/setup', (req, res) => {
    res.json(setup.body());
});

// A failure of the catalogue, a scan or a Save, logged: a 503 naming the end of the pause after a
// 429, a 500 with the given body otherwise
function answerFailure(res, logLine, error, otherwise) {
    log(logLine, errorLogStream);
    if (error instanceof RateLimitError) {
        res.status(503).json({ error: error.message, rateLimitedUntil: atlassian.pause().rateLimitedUntil });
    } else {
        res.status(500).json(otherwise);
    }
}

// The admin page's list: the catalogue joined with the tracked set at each answer; ?refresh=1
// reads it again (during a pause the read fails and the entry kept serves the next plain request)
app.get('/api/catalogue', async (req, res) => {
    const refresh = new URL(req.originalUrl, 'http://localhost').searchParams.get('refresh') === '1';
    try {
        res.json(joinCatalogue(await readCachedCatalogue({ refresh }), tracked));
    } catch (error) {
        answerFailure(res, `Error reading the catalogue: ${error.message}`, error, { error: 'Internal Server Error' });
    }
});

// The guards of the write routes, in this order (Decision 9). The request guard, first in the
// chain, has refused another site already; JSON only, so no form of another site can send one
// without a preflight; the page's build, so a stale tab writes nothing (§6.6); then the body, read
// here only, 100 kB at most (the import alone takes 2 MB: a full export passes 100 kB). Each
// refusal is JSON, never Express's HTML page, and writes nothing
const requireJson = (req, res, next) => {
    if (/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'] ?? '')) return next();
    res.status(415).json({ error: 'JSON only' });
};
// The /api middleware has set the server's own build on the answer already
const samePageBuild = (req, res, next) => {
    const sent = req.get(pageBuildHeader);
    if (sent && sent !== pageBuild) {
        res.status(409).json({ error: 'Page build' });
        return;
    }
    next();
};
const jsonBodyWithin = (limit, overText) => {
    const parseJson = express.json({ limit });
    return (req, res, next) => parseJson(req, res, error => {
        if (!error) return next();
        const status = [413, 415].includes(error.status) ? error.status : 400;
        res.status(status).json({ error: status === 413 ? overText : status === 415 ? 'JSON only' : 'Body is not JSON' });
    });
};
const writeGuards = [requireJson, samePageBuild, jsonBodyWithin('100kb', 'Body over 100 kB')];
const importGuards = [requireJson, samePageBuild, jsonBodyWithin('2mb', 'Body over 2 MB')];

// The first name a Set does not hold, or undefined: a name from a request body reaches an
// Atlassian URL or tracked.json only after this exact match (#105: constructor and __proto__ are
// names like any other)
const firstUnknown = (names, known) => names.find(name => !known.has(name));

// The catalogue's names, as the Sets a request's names are matched against
const catalogueNames = listed => ({
    repositories: new Set(listed.repositories.map(repository => repository.name)),
    jiraProjects: new Set(listed.jiraProjects.map(project => project.key))
});

// The Jira projects of each repository given, read from its open pull requests against the keys of
// every Jira project of the catalogue; the mappings found are replaced and dated (catalogue.mjs).
// A 429 ends the scan: what was read is answered with the 503
app.post('/api/scan', writeGuards, async (req, res) => {
    const startTime = Date.now();
    const names = req.body?.repositories;
    if (!Array.isArray(names) || names.length < 1 || names.length > 100 || !names.every(name => typeof name === 'string')) {
        res.status(400).json({ error: 'From 1 to 100 repository names' });
        return;
    }
    try {
        const { repositories, jiraProjects } = await readCachedCatalogue();
        const name = firstUnknown(names, new Set(repositories.map(repository => repository.name)));
        if (name !== undefined) {
            res.status(400).json({ error: 'Not in the catalogue', name });
            return;
        }
        const jiraRegex = issueKeyRegex(jiraProjects.map(project => project.key));
        const { scanned, failed, rateLimited } = await scanRepositories({ names, jiraRegex, scanRepository: (fixtureSource ?? projectData).scanRepository, store: tracked });
        log(`Scan of ${names.length} repositories: ${Object.keys(scanned).length} read, ${failed.length} failed - Duration: ${Date.now() - startTime}ms`, performanceLogStream);
        if (rateLimited) {
            res.status(503).json({ error: new RateLimitError().message, rateLimitedUntil: atlassian.pause().rateLimitedUntil, scanned, failed });
            return;
        }
        res.json({ scanned, failed });
    } catch (error) {
        answerFailure(res, `Error reading the catalogue: ${error.message}`, error, { error: 'Internal Server Error' });
    }
});

// The admin page's Save: the tracked sets replaced, names of the catalogue only. The next build of
// a selection reads the Jira projects tracked now (the revision in its cache key); the store logs
// the save
app.put('/api/tracked', writeGuards, async (req, res) => {
    const { repositories, jiraProjects } = req.body ?? {};
    const isNameList = value => Array.isArray(value) && value.every(name => typeof name === 'string');
    if (!isNameList(repositories) || !isNameList(jiraProjects)) {
        res.status(400).json({ error: 'repositories and jiraProjects must be lists of names' });
        return;
    }
    try {
        const known = catalogueNames(await readCachedCatalogue());
        const name = firstUnknown(repositories, known.repositories) ?? firstUnknown(jiraProjects, known.jiraProjects);
        if (name !== undefined) {
            res.status(400).json({ error: 'Not in the catalogue', name });
            return;
        }
        await tracked.save({ repositories, jiraProjects });
        res.json(tracked.body());
    } catch (error) {
        // A tracked.json invalid on disk says why: the admin page shows it
        answerFailure(res, `Error saving the tracked set: ${error.message}`, error, { error: error.message });
    }
});

// The server's state for a migration, never config.js (§5.3). Fixture mode exports no SYNC result:
// the sync cache it opens is the checkout's real one (§5.5)
// The admin page's Save of the setup: replaced whole, known fields and listed values only
app.put('/api/setup', writeGuards, async (req, res) => {
    const refusal = setupRefusal(req.body);
    if (refusal) {
        res.status(400).json(refusal);
        return;
    }
    try {
        await setup.save(req.body);
        res.json(setup.body());
    } catch (error) {
        answerFailure(res, `Error saving the setup: ${error.message}`, error, { error: error.message });
    }
});

app.get('/api/export', (req, res) => {
    res.json(buildExport({
        tracked: { repositories: [...tracked.repositories].sort(), jiraProjects: [...tracked.jiraProjects].sort(), mappings: tracked.allMappings() },
        syncResults: fixtureSource ? {} : syncCache.entriesForExport(),
        ruleVersion: conflictRuleVersion,
        now: new Date()
    }));
});

// An export read back: the mappings and the SYNC results are merged at once, the tracked sets
// never (the page ticks the names, the user saves, §5.4); names of the catalogue only. The mapping
// write and the SYNC save are not awaited: each logs its own failure (Decision 8)
app.post('/api/import', importGuards, async (req, res) => {
    if (!isExportEnvelope(req.body)) {
        res.status(400).json({ error: 'Not a pr-tree export' });
        return;
    }
    try {
        const read = readImport(req.body, {
            ...catalogueNames(await readCachedCatalogue()),
            ruleVersion: conflictRuleVersion,
            now: Date.now()
        });
        const mappings = tracked.mergeMappings(read.mappings);
        const sync = fixtureSource ? { added: 0, kept: 0 } : syncCache.mergeEntries(read.syncEntries);
        if (sync.added > 0) {
            syncCache.save().catch(error => log(`Error writing sync-cache.json: ${error.message}`, errorLogStream));
        }
        log(`Import: ${read.tracked.repositories.length} repositories and ${read.tracked.jiraProjects.length} Jira projects known, ${mappings.merged} mappings merged, ${sync.added} SYNC results added`, accessLogStream);
        res.json({
            tracked: read.tracked,
            mappings: { merged: mappings.merged, kept: mappings.kept, dropped: read.mappingsDropped },
            syncResults: { added: sync.added, kept: sync.kept, dropped: read.syncDropped + (fixtureSource ? read.syncEntries.size : 0) },
            unknown: read.unknown
        });
    } catch (error) {
        answerFailure(res, `Error importing: ${error.message}`, error, { error: 'Internal Server Error' });
    }
});

// The issue keys a build reads are those of the Jira projects tracked when it starts
async function buildSelection(selection, entries) {
    const trackedJiraProjects = [...tracked.jiraProjects].sort();
    if (fixtureSource) {
        return fixtureSource.buildSelectionData(selection, { trackedJiraProjects });
    }
    const data = await projectData.buildSelectionData(
        selection.key,
        { repositories: selection.repositories, jiraProjects: selection.jiraProjects, jiraRegex: issueKeyRegex(trackedJiraProjects), trackedJiraProjects },
        entries
    );
    // Not awaited: it never rejects and logs its own failures
    tracked.addMappings(jiraProjectsByRepository(new Map(Object.entries(data.jiraIssuesMap))));
    return data;
}

app.get('/api/pull-requests', async (req, res) => {
    const startTime = Date.now();
    const parsed = selectionFromRequest(new URL(req.originalUrl, 'http://localhost').search, tracked);

    // A mistyped or stale link, or no name: no build, no error.log line
    if (!parsed.selection) {
        res.status(parsed.status).json(parsed.body);
        return;
    }
    const { selection } = parsed;
    // The revision of the tracked set as the request arrives: a Save that changes the tracked Jira
    // projects changes the key, so the next request builds with them; a build started before the
    // Save is kept under the old revision, which no later request asks for (Decision 5)
    const cacheKey = `r${tracked.revision}:${selection.key}`;

    try {
        const data = await getCachedSelectionData(cacheKey, entries => buildSelection(selection, entries));

        // The end of a pause in progress, read at each answer: the cached data may predate it; the
        // tracked set too, outside the data and its hash: a Save changes it at once
        res.json({ ...data, rateLimitedUntil: atlassian.pause().rateLimitedUntil, tracked: tracked.body() });

        const duration = Date.now() - startTime;
        log(`Completed processing for selection ${selection.key} - Duration: ${duration}ms`, performanceLogStream);
    } catch (error) {
        log(`Error processing pull requests: ${error.message}`, errorLogStream);
        if (error instanceof RateLimitError) {
            // null when the pause ended while the build was waiting: the page then retries at its next check
            res.status(503).json({ error: error.message, rateLimitedUntil: atlassian.pause().rateLimitedUntil });
        } else {
            res.status(500).send('Internal Server Error');
        }
    }
});

// Computes the sync (conflicts) status of every pull request of a selection in a
// single response, so the frontend makes one call when the user asks for it.
app.get('/api/sync-statuses', async (req, res) => {
    const startTime = Date.now();
    const parsed = selectionFromRequest(new URL(req.originalUrl, 'http://localhost').search, tracked, { jira: false });

    if (!parsed.selection) {
        res.status(parsed.status).json(parsed.body);
        return;
    }
    const { selection } = parsed;

    try {
        const syncStatuses = await getCachedSyncStatuses(selection.key, async () => {
            if (fixtureSource) {
                return { data: await fixtureSource.buildSyncStatuses(selection.repositories), ...syncStatusesKeep(atlassian.pause()) };
            }
            const pullRequests = (await Promise.all(selection.repositories.map(name => getCachedRepository(name, () => projectData.listRepositoryPullRequests(name))))).flat();
            const { statuses, stopped } = await computeSyncStatuses(selection.key, pullRequests);

            // Kept only until the end of a rate-limit pause (syncStatusesKeep, #49):
            // sync-cache.json already spares the pull requests whose commits did
            // not move, and the calls made during a computation share it
            const pause = atlassian.pause();
            const data = {
                lastRefreshTime: new Date().toISOString(),
                rateLimited: pause.rateLimited,
                rateLimitedUntil: pause.rateLimitedUntil,
                stopped,
                statuses: statuses
            };
            return { data, ...syncStatusesKeep(pause) };
        });

        res.json(syncStatuses);

        const duration = Date.now() - startTime;
        log(`Completed sync statuses for selection ${selection.key} - ${Object.keys(syncStatuses.statuses).length} pull requests - Duration: ${duration}ms`, performanceLogStream);
    } catch (error) {
        if (error instanceof RateLimitError) {
            // no cached pull requests to enumerate, just report the pause
            res.json({
                lastRefreshTime: new Date().toISOString(),
                rateLimited: true,
                rateLimitedUntil: new Date(atlassian.rateLimitedUntil()).toISOString(),
                stopped: null,
                statuses: {}
            });
            return;
        }
        log(`Error fetching sync statuses for selection ${selection.key}: ${error.message}`, errorLogStream);
        res.status(500).json({ error: 'Internal Server Error' });
    }
});

const server = app.listen(port, host, () => {
    // The port actually bound: PORT=0 lets the OS pick one (the server test does that)
    const boundPort = server.address().port;
    // localhost unless only another address is bound: the loopback interface is then not listened on
    const urlHost = isWildcardHost(host) || loopbackHostnames.includes(canonicalHostname(host)) ? 'localhost' : canonicalHostname(host);
    log(`Server is running at http://${urlHost}:${boundPort}`, accessLogStream);
    log(`Listening on ${host}, answering to the host names ${[...hostnames.names].join(', ')}`, accessLogStream);
    if (!process.env.PR_TREE_HOST) {
        // localhost may resolve to ::1 alone (an /etc/hosts entry): the IPv6 loopback answers too, on the same port
        app.listen(boundPort, '::1').on('error', error => log(`Not listening on ::1: ${error.message}`, errorLogStream));
    }
    if (fixtureSource) {
        log(`Fixture mode: serving generated data for ${tracked.repositories.size} repositories and ${tracked.jiraProjects.size} Jira projects (scale ${fixtureSource.scale}, deepest stack ${fixtureSource.chainDepth}), no Atlassian request will be made`, accessLogStream);
    }
});

// A SIGTERM (how the server test stops the server) ends the process normally: a process killed
// by the signal writes no coverage, and npm run test:coverage would list every module but this one.
// Nothing else to do first: the log files are written line by line (log-file.mjs), and Ctrl+C keeps
// its default, which stops the server even while its event loop is blocked
process.on('SIGTERM', () => process.exit(0));