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
    raiseAllCacheTtls
} from './cache.mjs';
import { parseFixtureOptions, fixtureConfig, createFixtureSource } from './fixtures/index.mjs';
import { RateLimitError, createAtlassianFetch } from './atlassian-fetch.mjs';
import { createSyncStatuses } from './sync-statuses.mjs';
import { createProjectData } from './project-data.mjs';
import { issueKeyRegex, jiraProjectsByRepository } from './project-assembly.mjs';
import { openTrackedStore, selectionFromRequest, TrackedFileError } from './tracked.mjs';
import { openSyncCache } from './sync-cache.mjs';
import { conflictRuleVersion } from './conflicts.mjs';
import { createLogFile } from './log-file.mjs';
import { securityHeaders } from './security-headers.mjs';
import { hostnameMatcher, createRequestGuard, canonicalHostname, isWildcardHost, loopbackHostnames } from './request-guard.mjs';
import { pageBuildHeader, pageBuildOf } from './page-build.mjs';

// Fixture mode (--fixtures): generated data instead of Atlassian, no config.js needed
const fixtureOptions = parseFixtureOptions();
const config = fixtureOptions.enabled ? fixtureConfig() : (await import('./config.js')).default;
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

// The tracked repositories and Jira projects (tracked.mjs): tracked.json, written from projects.js
// when it is missing; fixture mode has its own and never touches the file. A name from a URL
// reaches an Atlassian URL only after an exact match against these sets (#105, #159)
let tracked;
if (fixtureSource) {
    tracked = fixtureSource.tracked;
} else {
    try {
        tracked = await openTrackedStore({
            filePath: path.join(__dirname, 'tracked.json'),
            readProjects: () => createRequire(import.meta.url)('./projects.js'),
            log: { access: message => log(message, accessLogStream), error: message => log(message, errorLogStream) }
        });
    } catch (error) {
        if (!(error instanceof TrackedFileError)) throw error;
        const remedy = error.message.startsWith('projects.js') ? 'fix projects.js, then start again' : 'fix the file or remove it (projects.js is read when it is missing), then start again';
        log(`${error.message}: ${remedy}`, errorLogStream);
        process.exit(1);
    }
}
const trackedJiraProjects = [...tracked.jiraProjects].sort();
const trackedIssueKeys = issueKeyRegex(trackedJiraProjects);

app.get('/api/cache/stats', (req, res) => {
    const stats = getCacheStats();
    res.json(stats);
});

app.get('/api/tracked', (req, res) => {
    res.json(tracked.body());
});

async function buildSelection(selection, entries) {
    if (fixtureSource) {
        return fixtureSource.buildSelectionData(selection);
    }
    const data = await projectData.buildSelectionData(
        selection.key,
        { repositories: selection.repositories, jiraProjects: selection.jiraProjects, jiraRegex: trackedIssueKeys, trackedJiraProjects },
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

    try {
        const data = await getCachedSelectionData(selection.key, entries => buildSelection(selection, entries));

        // The end of a pause in progress, read at each answer: the cached data may predate it
        res.json({ ...data, rateLimitedUntil: atlassian.pause().rateLimitedUntil, mappings: tracked.body().repositories });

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