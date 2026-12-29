/**
 * Fixture mode: the server answers from generated data instead of Atlassian.
 *
 *   node index.mjs --fixtures                 (or PR_TREE_FIXTURES=1)
 *   node index.mjs --fixtures --fixture-scale=3   (or PR_TREE_FIXTURE_SCALE=3)
 *   node index.mjs --fixtures --fixture-chain-depth=8   (or PR_TREE_FIXTURE_CHAIN_DEPTH=8)
 *
 * No config.js is needed: the credentials are placeholders. The tracked set
 * (the repositories, the Jira projects, the mappings) comes from the
 * generator and lives in memory (a Save changes it until the server stops):
 * nothing reads or writes tracked.json, nor setup.json (the setup starts from
 * its defaults). The catalogue and the scan come from
 * the generator too. The scale factor
 * multiplies the number of pull requests, sprint issues and orphaned issues;
 * the chain depth is the length of the deepest stack of pull requests (24 in
 * the real SECOLLAB project).
 */

import { createMemoryTrackedStore } from '../tracked.mjs';
import { generateSelectionData, fixtureCatalogue, fixtureScan, generateSyncStatuses, fixtureWorld, fixtureMappings, trackedRepositories, trackedJiraProjects, workspace, jiraSiteName, deepChain } from './generate.mjs';

export function parseFixtureOptions(argv = process.argv, env = process.env) {
    const enabled = argv.includes('--fixtures') || ['1', 'true', 'yes'].includes(String(env.PR_TREE_FIXTURES).toLowerCase());
    const numberOption = (flag, envName, fallback) => {
        const arg = argv.find(candidate => candidate.startsWith(`${flag}=`));
        const value = Number(arg ? arg.split('=')[1] : env[envName]);
        return Number.isFinite(value) && value > 0 ? value : fallback;
    };
    return {
        enabled,
        scale: numberOption('--fixture-scale', 'PR_TREE_FIXTURE_SCALE', 1),
        chainDepth: Math.round(numberOption('--fixture-chain-depth', 'PR_TREE_FIXTURE_CHAIN_DEPTH', deepChain.depth))
    };
}

/** A config.js replacement for fixture mode: placeholder credentials, no project. */
export function fixtureConfig() {
    return {
        bitbucket: { username: 'fixtures', password: 'fixtures', workspace },
        jira: { siteName: jiraSiteName, username: 'fixtures', apiKey: 'fixtures' }
    };
}

/**
 * The data of fixture mode: the tracked set, a memory store of tracked.mjs
 * (one per source), the catalogue and the scan, and the selections,
 * each generated once, its lastRefreshTime set at each call, and their SYNC
 * statuses.
 */
export function createFixtureSource({ scale = 1, chainDepth = deepChain.depth } = {}) {
    const options = { scale, chainDepth };
    const createdAt = Date.now();
    const tracked = createMemoryTrackedStore({
        version: 1,
        repositories: trackedRepositories,
        jiraProjects: trackedJiraProjects,
        mappings: Object.fromEntries(Object.entries(fixtureMappings()).map(([name, jiraProjects]) => [name, { jiraProjects }]))
    });
    const selectionData = new Map();

    function getSelectionData(selection, trackedKeys) {
        const key = `${selection.repositories}|${selection.jiraProjects}|${trackedKeys}`;
        if (!selectionData.has(key)) {
            selectionData.set(key, generateSelectionData(selection, { ...options, trackedJiraProjects: trackedKeys }));
        }
        const data = selectionData.get(key);
        data.lastRefreshTime = new Date().toISOString();
        return data;
    }

    return {
        scale,
        chainDepth,
        tracked,
        readCatalogue: () => fixtureCatalogue(createdAt),
        scanRepository: async (name, jiraRegex) => fixtureScan(name, jiraRegex, options),
        buildSelectionData: async (selection, { trackedJiraProjects: trackedKeys = trackedJiraProjects } = {}) => getSelectionData(selection, trackedKeys),
        buildSyncStatuses: async (repositories) => {
            const { pullRequestsByRepository } = fixtureWorld(options);
            return generateSyncStatuses({ pullRequests: repositories.flatMap(name => pullRequestsByRepository.get(name) ?? []) });
        }
    };
}
