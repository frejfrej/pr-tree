/**
 * Deterministic fixture data for the tracked repositories and Jira projects.
 *
 * Volumes, repository names, Jira project keys, branch naming, stacked
 * pull-request chains, sprints and fix versions are modelled on the real
 * SECOLLAB and OSLC projects (September 2026 access logs). Standard issues
 * belong to epics and sub-tasks to stories, as in Jira Cloud. People are
 * fictional.
 *
 * One world is generated per scale and chain depth (fixtureWorld): every
 * tracked repository's pull requests, the orphaned issues of each Jira
 * project, the issue links over all their issues, the issues of each sprint
 * in each Jira project, each from a random stream of its own, as are a
 * repository's review comments. A selection of
 * repositories and Jira projects is a slice of that world
 * (generateSelectionData): a repository has the same pull requests, an issue
 * the same links and a sprint the same issues in every selection showing them.
 *
 * Everything is generated from a seeded PRNG: the output is stable across
 * runs, which keeps the dataHash stable and the smart reload quiet. The
 * response is assembled by project-assembly.mjs, the module the server uses
 * on the real Atlassian responses: one shape, one hash.
 */

import crypto from 'crypto';
import { createJiraIssuesMap, missingParentKeys, assembleProjectData, issueKeyRegex, issueKeysOf, jiraProjectOf } from '../project-assembly.mjs';
import { countReviewComments } from '../review-comments.mjs';

export const workspace = 'sodius';
export const jiraSiteName = 'sodiuswillert';

// Open pull requests per repository, as observed in the real projects
export const repositoryVolumes = {
    'products.secollab': 100,
    'products.secollab.client': 2,
    'products.secollab.packaging': 0,
    'products.web.oslc': 10,
    'products.web.common': 5,
    'products.oslc': 9
};

// Which Jira projects the branches of a repository refer to, with a weight
const repositoryJiraProjects = {
    'products.secollab': [['SECOLLAB', 9], ['WEBCMN', 1]],
    'products.secollab.client': [['SECOLLAB', 1]],
    'products.secollab.packaging': [['SECOLLAB', 1]],
    'products.web.oslc': [['PRDOSLC', 3], ['WEBCMN', 1]],
    'products.web.common': [['WEBCMN', 1]],
    'products.oslc': [['PRDOSLC', 1]]
};

// The tracked set of fixture mode: the repositories above and the Jira
// projects their branches refer to
export const trackedRepositories = Object.keys(repositoryVolumes).sort();
export const trackedJiraProjects = ['PRDOSLC', 'SECOLLAB', 'WEBCMN'];

/** The Jira projects each tracked repository's pull requests refer to, sorted, by repository */
export function fixtureMappings() {
    return Object.fromEntries(trackedRepositories.map(name => [name, repositoryJiraProjects[name].map(([key]) => key).sort()]));
}

// The catalogue of fixture mode: everything the fixture tokens "see", names
// invented. The tracked repositories are in it, with three more.
const bitbucketProjects = { SEC_CORE: 'SECollab Core', SEC_EILD_OSLC: 'OSLC Connectors' };

// Bitbucket project, days since the last update
const catalogueRepositories = {
    'products.secollab': ['SEC_CORE', 1],
    'products.secollab.client': ['SEC_CORE', 3],
    'products.secollab.packaging': ['SEC_CORE', 40],
    'products.secollab.docs': ['SEC_CORE', 20],
    'products.secollab.server': ['SEC_CORE', 200],
    'products.oslc': ['SEC_EILD_OSLC', 2],
    'products.web.common': ['SEC_EILD_OSLC', 10],
    'products.web.oslc': ['SEC_EILD_OSLC', 1],
    'products.oslc.samples': ['SEC_EILD_OSLC', 60]
};

const catalogueJiraProjects = [['DOCS', 'Documentation'], ['PRDOSLC', 'OSLC Connect'], ['SECOLLAB', 'SECollab'], ['WEBCMN', 'Web Common'], ['WEBOSLC', 'Web OSLC']];

// The pull request titles of the catalogue's repositories the fixtures do not track
const untrackedRepositoryTitles = {
    'products.secollab.docs': [],
    'products.secollab.server': ['SECOLLAB-5120 Server start-up time', 'Bump the base image'],
    'products.oslc.samples': ['WEBOSLC-241 Sample link picker', 'PRDOSLC-1401 Sample for Jira']
};

/**
 * The catalogue of fixture mode, in the shape of readCatalogue: the
 * repositories sorted by name, the Jira projects.
 * @param {number} [now]
 */
export function fixtureCatalogue(now = Date.now()) {
    return {
        repositories: Object.keys(catalogueRepositories).sort().map(name => {
            const [key, days] = catalogueRepositories[name];
            return { name, project: { key, name: bitbucketProjects[key] }, updatedOn: new Date(now - days * 86400000).toISOString() };
        }),
        jiraProjects: catalogueJiraProjects.map(([key, name]) => ({ key, name }))
    };
}

/**
 * The Jira projects a scan of a repository finds: the keys of its first 50
 * pull requests (Bitbucket's first page), or of the fixed titles of a
 * repository the fixtures do not track. Sorted.
 * @param {string} repoName
 * @param {RegExp} jiraRegex
 * @param {{ scale?: number, chainDepth?: number }} [options]
 */
export function fixtureScan(repoName, jiraRegex, options) {
    const pullRequests = Object.hasOwn(untrackedRepositoryTitles, repoName)
        ? untrackedRepositoryTitles[repoName].map(title => ({ title, source: { branch: { name: 'develop' } } }))
        : (fixtureWorld(options).pullRequestsByRepository.get(repoName) ?? []).slice(0, 50);
    const projects = new Set();
    for (const pullRequest of pullRequests) {
        for (const key of issueKeysOf(pullRequest, jiraRegex)) {
            projects.add(jiraProjectOf(key));
        }
    }
    return [...projects].sort();
}

// The selections of the two former projects of projects.js, and everything tracked
export const fixtureSelections = {
    everything: { repositories: [...trackedRepositories], jiraProjects: [...trackedJiraProjects] },
    SECOLLAB: {
        repositories: ['products.secollab', 'products.secollab.client', 'products.secollab.packaging', 'products.web.oslc'],
        jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
    },
    OSLC: { repositories: ['products.oslc', 'products.web.common', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] }
};

const repositoryRootBranches = {
    'products.secollab': [['master', 7], ['master_5.4.0', 2], ['master_1.16.x', 1]],
    'products.secollab.client': [['develop', 1]],
    'products.secollab.packaging': [['develop', 1]],
    'products.web.oslc': [['develop', 3], ['release/3.1.x', 1]],
    'products.web.common': [['main', 1]],
    'products.oslc': [['develop', 2], ['release/3.1.x', 1]]
};

// The real SECOLLAB project carries one very deep stack: 26 pull requests
// chained 24 levels deep under a long-lived feature branch. This is what made
// the recursive filtering explode (2^depth visits), so the fixture keeps it.
export const deepChain = {
    repository: 'products.secollab',
    rootBranch: 'feat/ai_investigations',
    firstBranch: 'ai-mcp-tool-layer',
    depth: 24,
    sideBranches: 2
};

// One pull request whose fork was deleted (#173), a case never seen on the
// real projects: the branch name alone is left of its source
const deletedFork = { repository: 'products.web.common', id: 612 };

// Bitbucket pull-request ids are sequential per repository: two repositories
// of each project share ids on purpose, so fixture mode shows that a pull
// request is known by its repository and id, never by its id alone (#99)
const repositoryFirstId = {
    'products.secollab': 2400,
    'products.secollab.client': 2400,
    'products.secollab.packaging': 40,
    'products.web.oslc': 610,
    'products.web.common': 610,
    'products.oslc': 1150
};

// An issue delivered in two repositories (3.3.0): the first pull request of
// the repository also names the first issue of its partner's first pull
// request, which has the same number (repositoryFirstId)
const issuePartners = {
    'products.secollab.client': 'products.secollab',
    'products.web.common': 'products.web.oslc'
};

// Active sprints, each on the board of a Jira project (project): a selection
// sees the sprints of its Jira projects' boards
export const sprintDefinitions = [
    { id: 100, name: 'Foundation Sprint 12', project: 'WEBCMN' },
    { id: 5240, name: 'SECollab Sprint 142', project: 'SECOLLAB' },
    { id: 5241, name: 'SECollab Sprint 143', project: 'SECOLLAB' },
    { id: 2731, name: 'SECollab Hardening 2.7.x', project: 'SECOLLAB' },
    { id: 5341, name: 'OSLCATL Sprint 88', project: 'PRDOSLC' },
    { id: 5308, name: 'OSLCATL Sprint 87', project: 'PRDOSLC' },
    { id: 5307, name: 'OSLCATL Sprint 89', project: 'PRDOSLC' }
];

// The issues of each sprint by Jira project, read off the real SECOLLAB and
// OSLC counts (a sprint holds issues of other Jira projects than its board's):
// a selection sees, in each of its sprints, the issues of its Jira projects
const sprintIssueCounts = {
    100: { SECOLLAB: 3, PRDOSLC: 0, WEBCMN: 0 },
    5240: { SECOLLAB: 96, PRDOSLC: 2, WEBCMN: 2 },
    5241: { SECOLLAB: 59, PRDOSLC: 1, WEBCMN: 1 },
    2731: { SECOLLAB: 99, PRDOSLC: 0, WEBCMN: 1 },
    5341: { SECOLLAB: 7, PRDOSLC: 0, WEBCMN: 0 },
    5308: { SECOLLAB: 0, PRDOSLC: 90, WEBCMN: 6 },
    5307: { SECOLLAB: 0, PRDOSLC: 0, WEBCMN: 0 }
};

// The issues in review without a pull request, by Jira project: the real
// SECOLLAB had 13, the real OSLC (PRDOSLC, WEBCMN) none
const orphanedIssueCounts = { SECOLLAB: 13 };

const fixVersionsByProject = {
    SECOLLAB: [
        { id: '10812', name: 'SECollab 2.8.0' },
        { id: '10790', name: 'SECollab 2.7.3' },
        { id: '10855', name: 'SECollab 3.0.0' }
    ],
    PRDOSLC: [
        { id: '10820', name: 'OSLC Connect for Jira 3.2.0' },
        { id: '10801', name: 'OSLC Connect for Windchill 1.5.0' },
        { id: '10833', name: 'OSLC Connect for Jira 3.1.4' }
    ],
    WEBCMN: [
        { id: '10760', name: 'Web Common 4.1.0' },
        { id: '10842', name: 'Web Common 4.2.0' }
    ],
    WEBOSLC: [
        { id: '10777', name: 'Web OSLC 2.3.0' }
    ]
};

// Fictional team
const people = [
    'Amélie Roussel', 'Bastien Lefèvre', 'Chloé Marchand', 'Damien Garnier',
    'Elise Fontaine', 'Florian Meunier', 'Gaëlle Perrin', 'Hugo Blanchard',
    'Inès Carpentier', 'Julien Rey'
];

// Distribution observed on the real SECOLLAB issues
const statuses = [
    ['In Review', 55], ['In Progress', 37], ['Ready', 7], ['Created', 2], ['Reopened', 1]
];

const priorities = [
    ['Highest', '#d04437', 1], ['High', '#e5493a', 3], ['Medium', '#e97f33', 8],
    ['Low', '#2a8735', 3], ['Lowest', '#57a55a', 1]
];

const issueTypes = [['Bug', 4], ['Story', 3], ['Task', 3], ['Sub-task', 2]];

const branchKinds = [['feature', 6], ['bugfix', 4], ['hotfix', 1], ['chore', 1]];

const components = {
    SECOLLAB: [
        'baseline comparison', 'Rhapsody import', 'DOORS synchronisation', 'review workflow',
        'requirement attributes', 'model diagrams', 'Capella connector', 'permission checks',
        'change-set export', 'SysML block viewer', 'comment threads', 'traceability matrix',
        'notification e-mails', 'project archiving', 'LDAP group mapping'
    ],
    PRDOSLC: [
        'OSLC preview dialog', 'delegated UI selection', 'Windchill link discovery',
        'Jira issue linking', 'OAuth 1.0a handshake', 'root services document',
        'resource shape cache', 'TRS provider', 'query capability', 'configuration context'
    ],
    WEBCMN: [
        'date picker', 'multi-select control', 'theme tokens', 'session keep-alive',
        'error banner', 'REST client retries', 'i18n bundles', 'modal focus trap'
    ],
    WEBOSLC: ['link picker', 'preview card', 'selection dialog']
};

const problems = [
    'fails when the module is baselined', 'ignores nested packages with unicode names',
    'shows removed items as modified', 'loses the selection after pagination',
    'times out on large projects', 'duplicates entries after a refresh',
    'does not honour the configured locale', 'breaks keyboard navigation',
    'leaks the HTTP client on error', 'rejects valid ETags', 'renders empty on Firefox',
    'skips the last page of results', 'crashes on a null description'
];

const improvements = [
    'add pagination', 'support configuration contexts', 'cache resource shapes',
    'expose a REST endpoint', 'migrate to the v3 API', 'add a dark theme',
    'batch the update requests', 'add an audit log entry', 'make the timeout configurable',
    'show progress while loading', 'align spacing with the design tokens'
];

// ------------------------------------------------------------------ helpers

function createRandom(seedText) {
    let seed = crypto.createHash('md5').update(seedText).digest().readUInt32LE(0) || 1;
    // mulberry32
    return function random() {
        seed |= 0; seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

function pick(random, items) {
    return items[Math.floor(random() * items.length)];
}

// items: [[value, weight], ...]
function pickWeighted(random, items) {
    const total = items.reduce((sum, item) => sum + item[1], 0);
    let roll = random() * total;
    for (const item of items) {
        roll -= item[1];
        if (roll < 0) return item[0];
    }
    return items[items.length - 1][0];
}

function integer(random, min, max) {
    return min + Math.floor(random() * (max - min + 1));
}

// Most pull requests have no open task: one draw, like integer(), so the
// rest of the generated data is unchanged
function openTaskCount(random) {
    const draw = random();
    return draw < 0.75 ? 0 : draw < 0.88 ? 1 : draw < 0.95 ? 2 : 3;
}

function hex(random, length) {
    let out = '';
    while (out.length < length) {
        out += Math.floor(random() * 16).toString(16);
    }
    return out;
}

function slugify(text) {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function isoDaysAgo(days) {
    const date = new Date(Date.UTC(2026, 8, 5, 8, 0, 0)); // fixed "now": 2026-09-05
    date.setUTCDate(date.getUTCDate() - days);
    return date.toISOString();
}

// The same instant as Jira writes it: the offset without a colon
function jiraDaysAgo(days) {
    return isoDaysAgo(days).replace('Z', '+0000');
}

function initials(name) {
    return name.split(/\s+/).map(part => part[0]).join('').toUpperCase();
}

function svgDataUri(svg) {
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function avatarUrl(name, index) {
    const hue = (index * 47) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="16" fill="hsl(${hue} 55% 45%)"/><text x="16" y="21" font-family="system-ui,sans-serif" font-size="14" font-weight="600" text-anchor="middle" fill="#fff">${initials(name)}</text></svg>`;
    return svgDataUri(svg);
}

function priorityIconUrl(colour) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M8 2 L14 12 H2 Z" fill="${colour}"/></svg>`;
    return svgDataUri(svg);
}

function escapeHtml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ------------------------------------------------------------------- people

function bitbucketUser(name, index) {
    const uuid = `{${crypto.createHash('md5').update(`bb-${name}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')}}`;
    const accountId = `712020:${crypto.createHash('md5').update(`account-${name}`).digest('hex').slice(0, 24)}`;
    return {
        type: 'user',
        uuid,
        account_id: accountId,
        display_name: name,
        nickname: slugify(name),
        links: {
            avatar: { href: avatarUrl(name, index) },
            html: { href: `https://bitbucket.org/${accountId}/` }
        }
    };
}

function jiraUser(name, index) {
    return {
        accountId: `712020:${crypto.createHash('md5').update(`account-${name}`).digest('hex').slice(0, 24)}`,
        displayName: name,
        emailAddress: `${slugify(name).replace(/-/g, '.')}@example.com`,
        active: true,
        avatarUrls: { '48x48': avatarUrl(name, index) }
    };
}

const team = people.map((name, index) => ({ bitbucket: bitbucketUser(name, index), jira: jiraUser(name, index) }));
const rovoDev = {
    type: 'user',
    uuid: '{5e6a9c70-0000-4000-8000-00000000r0v0}',
    account_id: '712020:rovo-dev-agent',
    display_name: 'Rovo Dev',
    nickname: 'rovo-dev',
    links: { avatar: { href: avatarUrl('Rovo Dev', 42) }, html: { href: 'https://bitbucket.org/rovo-dev/' } }
};

// ------------------------------------------------------------------- issues

function issueSummary(random, project) {
    const component = pick(random, components[project] || components.WEBCMN);
    const capitalised = component[0].toUpperCase() + component.slice(1);
    return random() < 0.6
        ? `${capitalised} ${pick(random, problems)}`
        : `${capitalised}: ${pick(random, improvements)}`;
}

// Issue numbers: each generation (a repository, the orphaned issues: block 9,
// the sprint fillers: block 10) owns a block of 1000 numbers per Jira
// project, so keys never collide and every call yields the same keys
const issueNumberBase = { SECOLLAB: 4800, PRDOSLC: 1320, WEBCMN: 610, WEBOSLC: 240 };
function createIssueNumbering(block) {
    const counters = new Map();
    return function nextIssueNumber(project) {
        const start = (issueNumberBase[project] || 100) + block * 1000;
        const next = (counters.get(project) ?? start) + 1;
        counters.set(project, next);
        return next;
    };
}

// Epics per Jira project; about 40% of the standard issues belong to one.
// Their keys use block 8 of the numbering, which no other generation uses.
const epicSummaries = {
    SECOLLAB: [
        'SECollab AI: assistive capability layer', 'Review workflow overhaul', 'DOORS synchronisation 2.0',
        'End-to-end tests since 2.7.0', 'Accessibility compliance'
    ],
    PRDOSLC: ['OSLC Connect for Windchill 1.5', 'Configuration management support', 'TRS provider'],
    WEBCMN: ['Design tokens migration', 'Session handling']
};

function createEpic(project, number, summary, fixVersions) {
    const key = `${project}-${number}`;
    return {
        id: String(10000 + number),
        key,
        self: `https://${jiraSiteName}.atlassian.net/rest/api/3/issue/${key}`,
        fields: {
            summary,
            status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            priority: { name: 'Medium', iconUrl: priorityIconUrl('#e97f33'), id: '3' },
            fixVersions,
            issuetype: { name: 'Epic', subtask: false, hierarchyLevel: 1 }
        }
    };
}

// The first epic of a project has a fix version, so issues inherit one from their epic
const epicIssues = Object.fromEntries(Object.entries(epicSummaries).map(([project, summaries]) =>
    [project, summaries.map((summary, index) => createEpic(
        project,
        (issueNumberBase[project] || 100) + 8000 + index + 1,
        summary,
        index === 0 ? (fixVersionsByProject[project] || []).slice(0, 1) : []
    ))]
));

// The parent field as Jira returns it: the key and a few inline fields
function inlineParent(issue) {
    return {
        id: issue.id,
        key: issue.key,
        self: issue.self,
        fields: {
            summary: issue.fields.summary,
            status: issue.fields.status,
            priority: issue.fields.priority,
            issuetype: issue.fields.issuetype
        }
    };
}

function createIssue(random, nextIssueNumber, project, { status, assignee, parent, type } = {}) {
    const key = `${project}-${nextIssueNumber(project)}`;
    const issueType = type || pickWeighted(random, issueTypes);
    const [priorityName, priorityColour] = pickWeighted(random, priorities.map(p => [[p[0], p[1]], p[2]]));
    const versions = fixVersionsByProject[project] || [];
    // Sub-tasks mostly inherit their fix version from the parent (the server does that too)
    const fixVersions = issueType === 'Sub-task' || random() < 0.25 ? [] : [pick(random, versions)];
    const assigneePerson = assignee === null ? null : (assignee || (random() < 0.85 ? pick(random, team) : null));
    // Sub-tasks get the parent they were given; standard issues belong to an epic 40% of the time
    const epics = epicIssues[project] || [];
    const parentIssue = parent || (epics.length > 0 && issueType !== 'Sub-task' && random() < 0.4 ? pick(random, epics) : null);
    return {
        id: String(10000 + Number(key.split('-')[1])),
        key,
        self: `https://${jiraSiteName}.atlassian.net/rest/api/3/issue/${key}`,
        fields: {
            summary: issueSummary(random, project),
            status: { name: status || pickWeighted(random, statuses), statusCategory: { key: 'indeterminate' } },
            priority: { name: priorityName, iconUrl: priorityIconUrl(priorityColour), id: String(priorities.findIndex(p => p[0] === priorityName) + 1) },
            fixVersions,
            assignee: assigneePerson ? assigneePerson.jira : null,
            issuetype: { name: issueType, subtask: issueType === 'Sub-task', hierarchyLevel: issueType === 'Sub-task' ? -1 : 0 },
            ...(parentIssue ? { parent: inlineParent(parentIssue) } : {})
        }
    };
}

// The Jira approvers of an orphaned issue and those who approved (#146), as
// the server renames them: about half of the issues have one or two approvers
// from the team, never the assignee, each of whom approved one time in three
function orphanedIssueApprovals(random, assignee) {
    if (random() < 0.5) return { approvers: [], approvedBy: [] };
    const candidates = team.map(person => person.jira).filter(user => user.accountId !== assignee?.accountId);
    const first = pick(random, candidates);
    const approvers = random() < 0.4 ? [first, pick(random, candidates.filter(user => user !== first))] : [first];
    return { approvers, approvedBy: approvers.filter(() => random() < 0.35) };
}

// Jira's default link types, their phrases and how often each is drawn; the
// statuses of an issue outside the dashboard (a done one is never shown)
const linkTypes = [
    [{ name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, 5],
    [{ name: 'Relates', inward: 'relates to', outward: 'relates to' }, 3],
    [{ name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' }, 1],
    [{ name: 'Cloners', inward: 'is cloned by', outward: 'clones' }, 1]
];
const outsideStatuses = [
    [{ name: 'To Do', statusCategory: { key: 'new' } }, 3],
    [{ name: 'In Progress', statusCategory: { key: 'indeterminate' } }, 3],
    [{ name: 'Done', statusCategory: { key: 'done' } }, 2]
];
const opposite = { inward: 'outward', outward: 'inward' };

// A link as the server normalizes it (normalizeIssueLinks, project-data.mjs)
function issueLink(type, direction, target) {
    const { name, statusCategory } = target.fields.status;
    return { type: type.name, direction, phrase: type[direction], key: target.key, summary: target.fields.summary, status: { name, statusCategory: { key: statusCategory.key } } };
}

/**
 * The Jira links of the pull-request issues and the orphaned issues, on a
 * random stream of their own so the rest of the data stays what it was:
 * every issue gets `issueLinks`, about one in four one or two links, to
 * another issue of the dashboard (the reverse link put on that issue too,
 * as Jira shows it on both) or to an issue outside it, some of those done.
 * The first issue of a pull request is blocked by the first issue of a pull
 * request in another repository, so the `#` links show in fixture mode.
 * The issues outside take their numbers from block 7, which no other
 * generation uses.
 */
function addIssueLinks(random, pullRequestIssues, orphanedIssues, jiraIssuesMap) {
    const issues = [...pullRequestIssues, ...orphanedIssues];
    for (const issue of issues) issue.fields.issueLinks = [];
    const link = (issue, type, direction, target) => {
        if (target === issue || issue.fields.issueLinks.some(existing => existing.key === target.key)) return;
        issue.fields.issueLinks.push(issueLink(type, direction, target));
        if (issues.includes(target)) target.fields.issueLinks.push(issueLink(type, opposite[direction], issue));
    };
    const repositoriesOf = new Map();
    for (const [pullRequestKey, keys] of jiraIssuesMap) {
        for (const key of keys) {
            if (!repositoriesOf.has(key)) repositoriesOf.set(key, new Set());
            repositoriesOf.get(key).add(pullRequestKey.split('/')[0]);
        }
    }
    const [first, ...others] = pullRequestIssues;
    const blocker = first && others.find(other => [...(repositoriesOf.get(other.key) ?? [])].some(repository => !repositoriesOf.get(first.key)?.has(repository)));
    if (blocker) link(first, linkTypes[0][0], 'inward', blocker);

    const nextOutsideNumber = createIssueNumbering(7);
    for (const issue of issues) {
        if (random() >= 0.25) continue;
        const count = integer(random, 1, 2);
        for (let i = 0; i < count; i++) {
            const type = pickWeighted(random, linkTypes);
            const direction = random() < 0.5 ? 'inward' : 'outward';
            const project = issue.key.split('-')[0];
            const target = random() < 0.5 ? pick(random, issues) : {
                key: `${project}-${nextOutsideNumber(project)}`,
                fields: { summary: issueSummary(random, project), status: pickWeighted(random, outsideStatuses) }
            };
            link(issue, type, direction, target);
        }
    }
}

// ------------------------------------------------------------ pull requests

function renderedDescription(random, title, issueKeys) {
    const paragraphs = integer(random, 1, 4);
    let html = `<p>${escapeHtml(title)}.</p>`;
    for (let i = 0; i < paragraphs; i++) {
        html += `<p>${escapeHtml(pick(random, [
            'Root cause: the merge base was computed on the wrong side, so removed items were reported as modified.',
            'This change refactors the loader to stream the pages instead of accumulating them in memory.',
            'Tested manually against the QA instance with the 2.7.x dataset, and with the new unit tests.',
            'Follow-up of the review comments: renamed the helper and added the missing null checks.',
            'The migration is idempotent and can be replayed on an already migrated database.',
            'Screenshots are attached to the Jira issue. No public API change.'
        ]))}</p>`;
    }
    if (issueKeys.length > 0) {
        html += '<ul>' + issueKeys.map(key => `<li><a href="https://${jiraSiteName}.atlassian.net/browse/${key}">${key}</a></li>`).join('') + '</ul>';
    }
    if (random() < 0.3) {
        html += '<pre><code>mvn -pl products.secollab verify -Dsurefire.failIfNoSpecifiedTests=false</code></pre>';
    }
    // Bitbucket fills the description with the commit list: 3 to 60 lines
    const commits = integer(random, 3, random() < 0.15 ? 60 : 20);
    html += '<ul>';
    for (let i = 0; i < commits; i++) {
        html += `<li><a href="https://bitbucket.org/${workspace}/commits/${hex(random, 40)}">${hex(random, 7)}</a> ${escapeHtml(pick(random, [
            'fix review comments', 'rename helper and add null checks', 'add unit tests', 'merge master into branch',
            'wip', 'update third-party libraries', 'fix NPE on empty selection', 'i18n: add French strings',
            'refactor loader to stream pages', 'add missing license headers', 'fix flaky test on CI'
        ]))}</li>`;
    }
    html += '</ul>';
    return html;
}

// Branch names follow the team convention INITIALS_YYMMDD_KEY_Slug (most of
// the time), with a few fix/ and bare KEY-slug branches
function branchName(random, kind, key, summary, createdDaysAgo) {
    const slug = slugify(summary);
    if (kind === 'convention') {
        const initials = pick(random, people).split(/\s+/).map(part => part[0]).join('').toUpperCase() + pick(random, ['', 'R', 'E', 'A']);
        const date = new Date(isoDaysAgo(createdDaysAgo));
        const yymmdd = `${String(date.getUTCFullYear()).slice(2)}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
        const titleSlug = slug.split('-').filter(Boolean).map(part => part[0].toUpperCase() + part.slice(1)).join('-');
        return `${initials}_${yymmdd}_${key || 'NOKEY'}_${titleSlug}`;
    }
    if (kind === 'bare') {
        return `${key ? `${key}-` : ''}${slug}`;
    }
    return `${kind}/${key ? `${key}-` : ''}${slug}`;
}

function createParticipants(random, author) {
    const others = team.filter(person => person.bitbucket !== author);
    const count = pickWeighted(random, [[0, 3], [1, 6], [2, 3], [3, 1]]);
    const chosen = [];
    while (chosen.length < count) {
        const candidate = pick(random, others);
        if (!chosen.includes(candidate)) chosen.push(candidate);
    }
    const participants = [{
        type: 'participant', user: author, role: 'PARTICIPANT', approved: false, state: null, participated_on: null
    }];
    for (const person of chosen) {
        const state = pickWeighted(random, [['approved', 4], ['changes_requested', 1], [null, 4]]);
        participants.push({
            type: 'participant', user: person.bitbucket, role: 'REVIEWER',
            approved: state === 'approved', state, participated_on: state ? isoDaysAgo(integer(random, 0, 20)) : null
        });
    }
    if (random() < 0.3) {
        participants.push({ type: 'participant', user: rovoDev, role: 'REVIEWER', approved: false, state: null, participated_on: null });
    }
    return participants;
}

const issueKeyPattern = /[A-Z]+-\d+/;
// The whole keys of a text: SECOLLAB-580 is not one of "SECOLLAB-5801 Fix"
const keysIn = text => text.match(new RegExp(issueKeyPattern, 'g')) || [];

// Bitbucket's rendering of a pull request's title
function renderedTitle(title) {
    return { type: 'rendered', raw: title, markup: 'markdown', html: `<p>${escapeHtml(title)}</p>` };
}

// The title of a pull request, and Bitbucket's rendering of it, changed together
function setTitle(pullRequest, title) {
    pullRequest.title = title;
    pullRequest.rendered.title = renderedTitle(title);
}

/**
 * Issue keys shared by several pull requests, and keys named by the branch
 * only (3.3.0), on the titles of a repository's pull requests after they are
 * generated, from a random stream of their own so the rest of the data stays
 * as it was: the first pull request of a partner repository names its
 * partner's first issue (issuePartners); a pull request stacked on another
 * names its parent's own first issue, always the first of the repository,
 * 12% of the others; then a title naming one key its branch also carries
 * loses it, always the first of the repository, 10% of the others. Keys are
 * compared whole. One draw per pull request per step, so the result depends on the
 * repository only (one shared by two projects is the same in both).
 * Exported for its tests.
 */
export function shareIssueKeys(repoName, pullRequests, options) {
    const random = createRandom(`shared-keys-${repoName}`);
    const originalKey = new Map(pullRequests.map(pullRequest => [pullRequest, pullRequest.title.match(issueKeyPattern)?.[0]]));
    const touched = new Set();
    // Whether the key was added: none, or one the title names already, adds nothing
    const prepend = (pullRequest, key) => {
        if (!key || keysIn(pullRequest.title).includes(key)) return false;
        setTitle(pullRequest, `${key} ${pullRequest.title}`);
        touched.add(pullRequest);
        return true;
    };

    const partner = issuePartners[repoName];
    const partnerFirst = partner ? repositoryData(partner, options).pullRequests[0] : undefined;
    if (partnerFirst && pullRequests.length > 0) {
        const partnerKey = (partnerFirst.title.match(issueKeyPattern) || partnerFirst.source.branch.name.match(issueKeyPattern))?.[0];
        prepend(pullRequests[0], partnerKey);
    }

    let firstStacked = true;
    for (const [index, pullRequest] of pullRequests.entries()) {
        const draw = random();
        const parent = pullRequests.slice(0, index).find(earlier => earlier.source.branch.name === pullRequest.destination.branch.name);
        if (parent && (firstStacked || draw < 0.12) && prepend(pullRequest, originalKey.get(parent))) firstStacked = false;
    }

    let firstBranchOnly = true;
    for (const pullRequest of pullRequests) {
        const draw = random();
        const keys = keysIn(pullRequest.title);
        if (touched.has(pullRequest) || keys.length !== 1 || !pullRequest.title.startsWith(`${keys[0]} `) || !keysIn(pullRequest.source.branch.name).includes(keys[0])) continue;
        if (firstBranchOnly || draw < 0.1) setTitle(pullRequest, pullRequest.title.slice(keys[0].length + 1));
        firstBranchOnly = false;
    }
}

// The review comments of each pull request, counted by the server's rule: from
// a stream of its own, so the rest of the data stays what it was
function addReviewComments(repoName, pullRequests) {
    const random = createRandom(`review-comments-${repoName}`);
    const tagged = [['[🔴 Error] ', 1], ['[🟡 Warning] ', 2], ['[🟢 Info] ', 2], ['[🔵 Suggestion] ', 3], ['', 4]];
    for (const pullRequest of pullRequests) {
        const kind = pickWeighted(random, [['reviewed', 6], ['discussed', 3], ['resolved', 1]]);
        const comments = Array.from({ length: pullRequest.comment_count }, (_, i) => {
            const tag = kind === 'discussed' ? '' : pickWeighted(random, tagged);
            const comment = { id: i + 1, content: { raw: `${tag}Consider another approach here.` } };
            if (kind === 'resolved' || random() < 0.2) comment.resolution = { created_on: pullRequest.updated_on };
            return comment;
        });
        pullRequest.reviewComments = countReviewComments(comments);
    }
}

/**
 * Pull requests of one repository, with the Jira issues they refer to.
 * Chains are built by targeting the source branch of an earlier pull request.
 */
export function generateRepository(repoName, { scale = 1, chainDepth = deepChain.depth } = {}) {
    const random = createRandom(`repo-${repoName}`);
    const count = Math.round((repositoryVolumes[repoName] ?? 5) * scale);
    const chainLength = repoName === deepChain.repository ? Math.min(count, chainDepth + deepChain.sideBranches) : 0;
    const jiraProjects = repositoryJiraProjects[repoName] || [['WEBCMN', 1]];
    const rootBranches = repositoryRootBranches[repoName] || [['develop', 1]];
    const repository = {
        type: 'repository',
        name: repoName,
        full_name: `${workspace}/${repoName}`,
        uuid: `{${hex(random, 8)}-${hex(random, 4)}-${hex(random, 4)}-${hex(random, 4)}-${hex(random, 12)}}`,
        links: { html: { href: `https://bitbucket.org/${workspace}/${repoName}` } }
    };

    const pullRequests = [];
    const issues = [];
    const parentIssues = [];
    let id = repositoryFirstId[repoName] ?? 1;
    const nextIssueNumber = createIssueNumbering(Object.keys(repositoryVolumes).indexOf(repoName) + 1);

    for (let i = 0; i < count; i++) {
        const project = pickWeighted(random, jiraProjects);
        const author = pick(random, team).bitbucket;
        const status = pickWeighted(random, statuses);

        // Issues referenced in the title: usually one, sometimes two, rarely none
        const issueCount = pickWeighted(random, [[0, 1], [1, 12], [2, 3]]);
        const linkedIssues = [];
        for (let j = 0; j < issueCount; j++) {
            const type = pickWeighted(random, issueTypes);
            let parent = null;
            if (type === 'Sub-task') {
                // Half of the parents are only known through the sub-task (fetched separately by the server)
                const standardIssues = issues.filter(candidate => !candidate.fields.issuetype.subtask);
                parent = random() < 0.5 && standardIssues.length > 0 ? pick(random, standardIssues) : createIssue(random, nextIssueNumber, project, { type: 'Story', status: 'In Progress' });
                if (!issues.includes(parent)) parentIssues.push(parent);
            }
            const issue = createIssue(random, nextIssueNumber, project, { status: j === 0 ? status : (random() < 0.8 ? status : undefined), parent, type });
            linkedIssues.push(issue);
            issues.push(issue);
        }

        const summary = linkedIssues.length > 0 ? linkedIssues[0].fields.summary : issueSummary(random, project);
        const keys = linkedIssues.map(issue => issue.key);
        const title = keys.length > 0 ? `${keys.join(' ')} ${summary}` : summary;

        const createdDaysAgo = integer(random, 1, 180);

        // Destination: the deep chain first, then a root branch or the source
        // of an earlier pull request (stacked, 2 to 5 levels)
        let destinationBranch;
        let sourceBranch;
        if (i < chainLength) {
            const chain = pullRequests.slice(0, i);
            if (i === 0) {
                destinationBranch = deepChain.rootBranch;
                sourceBranch = deepChain.firstBranch;
            } else if (i < chainDepth) {
                destinationBranch = chain[i - 1].source.branch.name;
            } else {
                destinationBranch = chain[Math.floor(chain.length / 2) + (i - chainDepth)].source.branch.name; // side branch
            }
        } else {
            const stackable = pullRequests.slice(chainLength).slice(-12);
            if (stackable.length > 0 && random() < 0.3) {
                destinationBranch = pick(random, stackable).source.branch.name;
            } else {
                destinationBranch = pickWeighted(random, rootBranches);
            }
        }
        if (!sourceBranch) {
            const kind = repoName.startsWith('products.secollab')
                ? pickWeighted(random, [['convention', 8], ['fix', 1], ['bare', 1]])
                : pickWeighted(random, branchKinds);
            sourceBranch = branchName(random, kind, keys[0], summary, createdDaysAgo);
        }

        const updatedDaysAgo = integer(random, 0, Math.min(createdDaysAgo, 45));
        const commitsAhead = pickWeighted(random, [[integer(random, 1, 6), 6], [integer(random, 7, 40), 3], [100, 1]]);
        const commitsBehind = pickWeighted(random, [[0, 3], [integer(random, 1, 15), 5], [integer(random, 16, 99), 1], [100, 1]]);

        const pullRequest = {
            type: 'pullrequest',
            id: id++,
            title,
            state: 'OPEN',
            draft: random() < 0.1,
            author,
            created_on: isoDaysAgo(createdDaysAgo),
            updated_on: isoDaysAgo(updatedDaysAgo),
            comment_count: integer(random, 0, 14),
            task_count: openTaskCount(random),
            close_source_branch: true,
            source: {
                branch: { name: sourceBranch },
                commit: { hash: hex(random, 12) },
                repository
            },
            destination: {
                branch: { name: destinationBranch },
                commit: { hash: hex(random, 12) },
                repository
            },
            participants: createParticipants(random, author),
            rendered: {
                title: renderedTitle(title),
                description: { type: 'rendered', raw: '', markup: 'markdown', html: renderedDescription(random, summary, keys) }
            },
            links: {
                html: { href: `https://bitbucket.org/${workspace}/${repoName}/pull-requests/${id - 1}` }
            },
            commitsAhead,
            commitsBehind
        };
        pullRequests.push(pullRequest);
    }

    shareIssueKeys(repoName, pullRequests, { scale, chainDepth });
    addReviewComments(repoName, pullRequests);
    // After every random draw, so the others come out as without it
    const orphan = repoName === deletedFork.repository && pullRequests.find(pullRequest => pullRequest.id === deletedFork.id);
    if (orphan) {
        orphan.source = { branch: { name: orphan.destination.branch.name }, commit: null, repository: null };
        orphan.commitsAhead = null;
        orphan.commitsBehind = null;
    }
    return { repository, pullRequests, issues, parentIssues };
}

// -------------------------------------------------------------------- world

const repositoryCache = new Map();
function repositoryData(repoName, options) {
    const cacheKey = `${repoName}@${options.scale}@${options.chainDepth}`;
    if (!repositoryCache.has(cacheKey)) {
        repositoryCache.set(cacheKey, generateRepository(repoName, options));
    }
    return repositoryCache.get(cacheKey);
}

// The issue keys the server reads: those of the tracked Jira projects
const trackedIssueKeys = issueKeyRegex(trackedJiraProjects);

const worldCache = new Map();

/**
 * Everything tracked, generated once per scale and chain depth: each
 * repository's pull requests (repositoryData, seeded by its name), the
 * issues known (epics, the issues of the pull requests, their parents, the
 * stories made for orphaned sub-tasks), the details of every issue a pull
 * request names, with its links, the orphaned issues and the sprint issues
 * by Jira project. A selection takes its parts (generateSelectionData).
 * @returns {{ pullRequestsByRepository: Map<string, object[]>, knownIssues: Map<string, object>, issueDetails: Map<string, object>, orphanedIssuesByJiraProject: Map<string, object[]>, sprintIssuesBySprint: Map<number, Map<string, string[]>> }}
 */
export function fixtureWorld({ scale = 1, chainDepth = deepChain.depth } = {}) {
    const cacheKey = `${scale}@${chainDepth}`;
    if (!worldCache.has(cacheKey)) {
        worldCache.set(cacheKey, generateWorld({ scale, chainDepth }));
    }
    return worldCache.get(cacheKey);
}

function generateWorld({ scale, chainDepth }) {
    const pullRequestsByRepository = new Map();
    const knownIssues = new Map();
    for (const epic of Object.values(epicIssues).flat()) {
        knownIssues.set(epic.key, epic);
    }
    for (const repoName of trackedRepositories) {
        const data = repositoryData(repoName, { scale, chainDepth });
        pullRequestsByRepository.set(repoName, data.pullRequests);
        for (const issue of [...data.issues, ...data.parentIssues]) {
            knownIssues.set(issue.key, issue);
        }
    }

    // Same extraction as the server; the details are copies, which the links
    // below change, and which a selection copies again
    const jiraIssuesMap = createJiraIssuesMap([...pullRequestsByRepository.values()].flat(), trackedIssueKeys);
    const issueDetails = new Map();
    for (const key of [...jiraIssuesMap.values()].flat()) {
        if (!issueDetails.has(key) && knownIssues.has(key)) {
            issueDetails.set(key, structuredClone(knownIssues.get(key)));
        }
    }

    // Issues "In Review" without a pull request, per Jira project, with the
    // fields the filters need (type, fix versions, parent like the linked
    // issues, and the last update); one in five is a sub-task of a story
    // created for it, in progress (an in-review story without a pull request
    // would be an orphaned issue itself); the fixed date recedes, so in the
    // browser nearly every orphaned issue shows the 14-day warning; the
    // approvers are drawn from a random stream of their own, so the rest of
    // the data stays what it was before them
    const nextOrphanNumber = createIssueNumbering(9);
    const orphanedIssuesByJiraProject = new Map();
    for (const project of trackedJiraProjects) {
        const random = createRandom(`orphans-${project}-${scale}`);
        const approvalsRandom = createRandom(`approvals-${project}-${scale}`);
        const orphanedIssues = [];
        const orphanCount = Math.round((orphanedIssueCounts[project] ?? 0) * scale);
        for (let i = 0; i < orphanCount; i++) {
            let parent = null;
            if (i % 5 === 4) {
                parent = createIssue(random, nextOrphanNumber, project, { status: 'In Progress', type: 'Story' });
                // So the sub-task has something to inherit even when the story drew no version
                if (parent.fields.fixVersions.length === 0) {
                    parent.fields.fixVersions = [pick(random, fixVersionsByProject[project] || [])].filter(Boolean);
                }
                knownIssues.set(parent.key, parent);
            }
            const type = parent ? 'Sub-task' : pickWeighted(random, issueTypes.filter(([name]) => name !== 'Sub-task'));
            const issue = createIssue(random, nextOrphanNumber, project, { status: 'In Review', parent, type });
            orphanedIssues.push({
                id: issue.id,
                key: issue.key,
                self: issue.self,
                fields: {
                    summary: issue.fields.summary,
                    status: issue.fields.status,
                    priority: issue.fields.priority,
                    fixVersions: issue.fields.fixVersions,
                    assignee: issue.fields.assignee,
                    issuetype: issue.fields.issuetype,
                    updated: jiraDaysAgo(integer(random, 0, 30)),
                    ...(issue.fields.parent ? { parent: issue.fields.parent } : {}),
                    ...orphanedIssueApprovals(approvalsRandom, issue.fields.assignee)
                }
            });
        }
        orphanedIssuesByJiraProject.set(project, orphanedIssues);
    }

    // The links, drawn once over the world: an issue has the same links in every selection
    const orphanedIssues = [...orphanedIssuesByJiraProject.values()].flat();
    addIssueLinks(createRandom(`links-${scale}`), [...issueDetails.values()], orphanedIssues, jiraIssuesMap);
    const parentKeys = missingParentKeys([...issueDetails.values(), ...orphanedIssues]).filter(key => knownIssues.has(key));

    // Sprints: in each sprint, the issues of a Jira project are its linked
    // issues and parents, then about a third of its orphaned issues, the
    // remaining slots filled with issues that have no pull request
    const nextFillerNumber = createIssueNumbering(10);
    const linkedKeys = [...issueDetails.keys(), ...parentKeys];
    const sprintIssuesBySprint = new Map();
    for (const sprint of sprintDefinitions) {
        const sprintIssues = new Map();
        for (const project of trackedJiraProjects) {
            const random = createRandom(`sprint-${sprint.id}-${project}-${scale}`);
            const target = Math.round((sprintIssueCounts[sprint.id]?.[project] ?? 0) * scale);
            const keys = [];
            for (const key of linkedKeys) {
                if (keys.length >= target) break;
                if (key.startsWith(`${project}-`) && random() < 0.5) keys.push(key);
            }
            for (const issue of orphanedIssuesByJiraProject.get(project)) {
                if (keys.length >= target) break;
                if (random() < 0.35) keys.push(issue.key);
            }
            while (keys.length < target) {
                keys.push(`${project}-${nextFillerNumber(project)}`);
            }
            sprintIssues.set(project, keys);
        }
        sprintIssuesBySprint.set(sprint.id, sprintIssues);
    }

    return { pullRequestsByRepository, knownIssues, issueDetails, orphanedIssuesByJiraProject, sprintIssuesBySprint };
}

// ---------------------------------------------------------------- selection

/**
 * Builds the response of a selection of tracked repositories and Jira
 * projects, in the exact shape produced by buildSelectionData() in
 * project-data.mjs, through the same assembleProjectData: a slice of the
 * world (fixtureWorld), copied, so the same parts in every selection.
 * @param {{ repositories: string[], jiraProjects: string[] }} selection
 * @param {{ scale?: number, chainDepth?: number, trackedJiraProjects?: string[] }} [options]
 */
export function generateSelectionData(selection, { scale = 1, chainDepth = deepChain.depth, trackedJiraProjects: trackedKeys = trackedJiraProjects } = {}) {
    const world = fixtureWorld({ scale, chainDepth });
    const pullRequests = selection.repositories.flatMap(name => world.pullRequestsByRepository.get(name) ?? []);

    // Same extraction as the server: the keys of the tracked Jira projects,
    // the details of those the world knows
    const jiraIssuesMap = createJiraIssuesMap(pullRequests, issueKeyRegex(trackedKeys));
    const namedKeys = new Set([...jiraIssuesMap.values()].flat());
    const jiraIssuesDetails = [...namedKeys].filter(key => world.issueDetails.has(key)).map(key => structuredClone(world.issueDetails.get(key)));

    // The orphaned issues of the selected Jira projects, but those a pull request names
    const orphanedIssues = selection.jiraProjects
        .flatMap(project => world.orphanedIssuesByJiraProject.get(project) ?? [])
        .filter(issue => !namedKeys.has(issue.key))
        .map(issue => structuredClone(issue));

    // The parents the server fetches for the linked and orphaned issues (summary,
    // type, fix versions, parent), taken from the issues known: an issue the
    // world holds as a detail can be a parent only in a selection
    const parents = missingParentKeys([...jiraIssuesDetails, ...orphanedIssues])
        .filter(key => world.knownIssues.has(key))
        .map(key => {
            const parent = world.knownIssues.get(key);
            return {
                id: parent.id,
                key: parent.key,
                self: parent.self,
                fields: {
                    summary: parent.fields.summary,
                    issuetype: parent.fields.issuetype,
                    fixVersions: parent.fields.fixVersions,
                    ...(parent.fields.parent ? { parent: parent.fields.parent } : {})
                }
            };
        });

    // The sprints of the selected Jira projects' boards, each with the issues of the selected Jira projects
    const sprints = sprintDefinitions.filter(sprint => selection.jiraProjects.includes(sprint.project)).map(({ id, name }) => ({ id, name }));
    const jiraProjects = trackedJiraProjects.filter(project => selection.jiraProjects.includes(project));
    const sprintIssues = Object.fromEntries(sprints.map(({ id }) =>
        [id, jiraProjects.flatMap(project => world.sprintIssuesBySprint.get(id).get(project))]));

    return {
        lastRefreshTime: new Date().toISOString(),
        ...assembleProjectData({ pullRequests, jiraIssuesMap, jiraIssuesDetails, parents, orphanedIssues, sprints, sprintIssues, jiraSiteName })
    };
}

const conflictFiles = [
    'src/com.sodius.oslc.web/package-lock.json',
    'src/com.sodius.oslc.web/projects/ng-sodius-oslc/core/src/i18n/messages_en.ts',
    'src/com.sodius.oslc.web/projects/ng-sodius-oslc/core/src/lib/oslc-query.service.ts',
    'pom.xml',
    'src/main/java/com/sodius/secollab/review/ReviewService.java',
    'src/main/java/com/sodius/secollab/review/ReviewController.java',
    'src/main/resources/messages.properties',
    'src/main/resources/application.properties',
    'CHANGELOG.md',
    'README.md'
];
const failureReasons = [
    'The operation was aborted due to timeout',
    'Request failed with status code 502',
    'too many files to check (140)'
];

/**
 * Builds the /api/sync-statuses response: about a fifth of the pull
 * requests have conflicts (with the files), one in ten of those is partial
 * (other files could not be checked, with the reason), a few pull requests
 * could not be computed at all (with the reason), the rest are OK.
 */
export function generateSyncStatuses(projectData) {
    const statuses = {};
    for (const pullRequest of projectData.pullRequests) {
        const spec = `${pullRequest.destination.commit?.hash}..${pullRequest.source.commit?.hash}`;
        if (spec.includes('undefined')) continue;
        const key = `${pullRequest.source.repository.name}/${spec}`;
        // Seeded by the pull request: its status only depends on its commits, as on the real server
        const random = createRandom(`sync-${key}`);
        const roll = random();
        if (roll < 0.04) {
            statuses[key] = { error: true, reason: pick(random, failureReasons) };
        } else if (roll < 0.24) {
            // One conflict in five lists more files than the tooltip shows (the first five)
            const count = random() < 0.2 ? integer(random, 6, 8) : integer(random, 1, 3);
            const start = integer(random, 0, conflictFiles.length - 1);
            const files = Array.from({ length: count }, (_, i) => conflictFiles[(start + i) % conflictFiles.length]);
            const status = { conflicts: true, files: files.sort() };
            // One conflict in ten is partial: other files could not be checked
            if (random() < 0.1) status.reason = pick(random, failureReasons);
            statuses[key] = status;
        } else {
            statuses[key] = { conflicts: false };
        }
    }
    return {
        lastRefreshTime: new Date().toISOString(),
        rateLimited: false,
        rateLimitedUntil: null,
        stopped: null,
        statuses
    };
}
