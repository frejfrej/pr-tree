import crypto from 'crypto';
import { pullRequestKey } from './public/pull-request-key.mjs';

/**
 * The pure part of a project's data: what the server (project-data.mjs)
 * computes once the Atlassian responses are in, and what the fixture
 * generator (fixtures/generate.mjs) computes on the data it makes up, so the
 * two responses have one shape and one hash. Nothing here fetches anything.
 * The issue keys read are those of the tracked Jira projects (issueKeyRegex).
 */

/**
 * The issue keys of the tracked keys' regex (issueKeyRegex) found in a text
 * (a title, a branch name), in order, repeats included, in upper case as Jira
 * writes them: the regex ignores the case, and a key must match the one Jira
 * returns (the issue details, the orphaned issues)
 */
export function extractJiraIssues(text, jiraRegex) {
    return (text.match(jiraRegex) || []).map(key => key.toUpperCase());
}

/**
 * The regex of the issue keys of the Jira projects given: a key starts the text
 * or follows a character that is neither a letter nor a digit, whatever its
 * case. No project: a regex matching nothing.
 * @param {string[]} jiraProjects
 * @returns {RegExp}
 */
export function issueKeyRegex(jiraProjects) {
    if (jiraProjects.length === 0) return /(?!)/g;
    const keys = jiraProjects.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`(?<![A-Za-z0-9])(?:${keys.join('|')})-\\d+`, 'gi');
}

/**
 * The Jira projects (the part of a key before its last "-") of the keys of each
 * repository's pull requests, by repository (the part of the pull-request key
 * before its first "/"); every repository of the map is listed.
 * @param {Map<string, string[]>} jiraIssuesMap - the issue keys by pull-request key
 * @returns {Map<string, Set<string>>}
 */
export function jiraProjectsByRepository(jiraIssuesMap) {
    const byRepository = new Map();
    for (const [pullRequestKeyValue, keys] of jiraIssuesMap) {
        const repository = pullRequestKeyValue.slice(0, pullRequestKeyValue.indexOf('/'));
        if (!byRepository.has(repository)) byRepository.set(repository, new Set());
        for (const key of keys) byRepository.get(repository).add(jiraProjectOf(key));
    }
    return byRepository;
}

/**
 * The issue keys of a pull request: those of its title, or, when the title
 * names none, those of its source branch (INITIALS_YYMMDD_KEY_Slug), upper-cased.
 * Shared by the builds and the scan of the admin page, which reads no
 * repository and no id.
 * @returns {string[]}
 */
export function issueKeysOf(pullRequest, jiraRegex) {
    const titleKeys = extractJiraIssues(pullRequest.title ?? '', jiraRegex);
    return titleKeys.length > 0 ? titleKeys : extractJiraIssues(pullRequest.source?.branch?.name ?? '', jiraRegex);
}

/** The Jira project of an issue key: the part before its last "-" */
export function jiraProjectOf(key) {
    return key.slice(0, key.lastIndexOf('-'));
}

/**
 * The issue keys of every pull request, by pull request key, repository/id
 * (pullRequestKey, shared with the page): those of its title, or, when the
 * title names none, those of its source branch (INITIALS_YYMMDD_KEY_Slug).
 * @returns {Map<string, string[]>}
 */
export function createJiraIssuesMap(pullRequests, jiraRegex) {
    const jiraIssuesMap = new Map();
    for (const pullRequest of pullRequests) {
        jiraIssuesMap.set(pullRequestKey(pullRequest), issueKeysOf(pullRequest, jiraRegex));
    }
    return jiraIssuesMap;
}

/** The parent keys the issues name that are in none of them, in first-seen order, once each: what has to be fetched */
export function missingParentKeys(issues) {
    const known = new Set(issues.map(issue => issue.key));
    const missing = [];
    for (const issue of issues) {
        const parentKey = issue.fields.parent && issue.fields.parent.key;
        if (parentKey && !known.has(parentKey) && !missing.includes(parentKey)) missing.push(parentKey);
    }
    return missing;
}

/**
 * Lets an issue without fix versions take its parent's, in place, in array
 * order (a version travels epic -> story -> sub-task when the story comes
 * before the sub-task); the parent is looked up among the issues given.
 */
export function inheritFixVersions(issues) {
    const byKey = new Map(issues.map(issue => [issue.key, issue]));
    for (const issue of issues) {
        if (issue.fields.parent && (!issue.fields.fixVersions || issue.fields.fixVersions.length === 0)) {
            const parent = byKey.get(issue.fields.parent.key);
            if (parent && parent.fields.fixVersions && parent.fields.fixVersions.length > 0) {
                issue.fields.fixVersions = parent.fields.fixVersions;
            }
        }
    }
}

/** The MD5 of what the frontend compares to know whether anything changed */
export function calculateHash(data) {
    const hash = crypto.createHash('md5');
    hash.update(JSON.stringify({
        pullRequests: data.pullRequests,
        jiraIssuesMap: data.jiraIssuesMap,
        jiraIssuesDetails: data.jiraIssuesDetails,
        sprints: data.sprints,
        sprintIssues: data.sprintIssues,
        orphanedIssues: data.orphanedIssues,
        incomplete: data.incomplete
    }));
    return hash.digest('hex');
}

/**
 * The response of /api/pull-requests for a selection, without its lastRefreshTime:
 * the fix versions inherited over the linked issues, the orphaned issues then
 * the parents (in place), the parents appended to the details, the hash.
 * The parts are returned as given, not copied: the caller owns them.
 * @param {object} parts
 * @param {object[]} parts.pullRequests
 * @param {Map<string, string[]>} parts.jiraIssuesMap - by pull request key (createJiraIssuesMap)
 * @param {object[]} parts.jiraIssuesDetails - the linked issues
 * @param {object[]} [parts.parents] - the parents fetched for them and for the orphaned issues
 * @param {object[]} [parts.orphanedIssues]
 * @param {{ id: number, name: string }[]} [parts.sprints]
 * @param {Record<string, string[]>} [parts.sprintIssues]
 * @param {('parents' | 'sprints')[]} [parts.incomplete] - the parts a tolerated Jira failure left out, in this order (project-data.mjs)
 * @param {string} parts.jiraSiteName
 */
export function assembleProjectData({ pullRequests, jiraIssuesMap, jiraIssuesDetails, parents = [], orphanedIssues = [], sprints = [], sprintIssues = {}, incomplete = [], jiraSiteName }) {
    inheritFixVersions([...jiraIssuesDetails, ...orphanedIssues, ...parents]);
    const data = {
        pullRequests,
        jiraIssuesMap: Object.fromEntries(jiraIssuesMap),
        jiraIssuesDetails: [...jiraIssuesDetails, ...parents],
        jiraSiteName,
        sprints,
        sprintIssues,
        orphanedIssues,
        incomplete
    };
    return { ...data, dataHash: calculateHash(data) };
}
