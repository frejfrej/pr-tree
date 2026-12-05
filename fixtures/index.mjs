/**
 * Fixture mode: the server answers from generated data instead of Atlassian.
 *
 *   node index.mjs --fixtures                 (or PR_TREE_FIXTURES=1)
 *   node index.mjs --fixtures --fixture-scale=3   (or PR_TREE_FIXTURE_SCALE=3)
 *   node index.mjs --fixtures --fixture-chain-depth=8   (or PR_TREE_FIXTURE_CHAIN_DEPTH=8)
 *
 * No config.js is needed: the credentials are placeholders. The tracked set
 * (the repositories, the Jira projects, the mappings) comes from the
 * generator: nothing reads or writes tracked.json. The scale factor
 * multiplies the number of pull requests, sprint issues and orphaned issues;
 * the chain depth is the length of the deepest stack of pull requests (24 in
 * the real SECOLLAB project).
 */

import { createRequire } from 'module';
import { generateSelectionData, generateSyncStatuses, fixtureWorld, fixtureMappings, trackedRepositories, trackedJiraProjects, workspace, jiraSiteName, deepChain } from './generate.mjs';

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

/** A config.js replacement for fixture mode: real project definitions, placeholder credentials. */
export function fixtureConfig() {
    const require = createRequire(import.meta.url);
    return {
        bitbucket: { username: 'fixtures', password: 'fixtures', workspace },
        jira: { siteName: jiraSiteName, username: 'fixtures', apiKey: 'fixtures' },
        projects: require('../projects.js')
    };
}

/**
 * The data of fixture mode: the tracked set, in the shape of the store of
 * tracked.mjs but fixed (addMappings writes nothing), and the selections,
 * each generated once, its lastRefreshTime set at each call, and their SYNC
 * statuses.
 */
export function createFixtureSource({ scale = 1, chainDepth = deepChain.depth } = {}) {
    const options = { scale, chainDepth };
    const tracked = {
        repositories: new Set(trackedRepositories),
        jiraProjects: new Set(trackedJiraProjects),
        body() {
            const mappings = fixtureMappings();
            return {
                repositories: trackedRepositories.map(name => ({ name, jiraProjects: mappings[name] })),
                jiraProjects: [...trackedJiraProjects]
            };
        },
        addMappings: async () => false
    };
    const selectionData = new Map();

    function getSelectionData(selection) {
        const key = `${selection.repositories}|${selection.jiraProjects}`;
        if (!selectionData.has(key)) {
            selectionData.set(key, generateSelectionData(selection, options));
        }
        const data = selectionData.get(key);
        data.lastRefreshTime = new Date().toISOString();
        return data;
    }

    return {
        scale,
        chainDepth,
        tracked,
        buildSelectionData: async (selection) => getSelectionData(selection),
        buildSyncStatuses: async (repositories) => {
            const { pullRequestsByRepository } = fixtureWorld(options);
            return generateSyncStatuses({ pullRequests: repositories.flatMap(name => pullRequestsByRepository.get(name) ?? []) });
        }
    };
}
