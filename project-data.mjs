import { createJiraIssuesMap, issueKeysOf, jiraProjectOf, missingParentKeys, assembleProjectData } from './project-assembly.mjs';
import { RateLimitError, isRefusal } from './atlassian-fetch.mjs';
import { createLimiter } from './limiter.mjs';
import { createReviewComments } from './review-comments.mjs';

/**
 * The data of a selection of repositories and Jira projects, as /api/pull-requests
 * answers it: the open pull requests of its repositories (Bitbucket), the Jira issues they link
 * with the parents those issues need, the active sprints and their issues,
 * the issues in review without a pull request, the parts a tolerated Jira
 * failure left out (`incomplete`), and the hash the frontend compares to
 * know whether anything changed. Every pull request is sent once,
 * in one list: the tree groups them per repository and by destination branch
 * itself (app-render.js). Nothing here reads config.js or talks to Atlassian
 * by itself: fetch (the server passes atlassianFetch), the workspace, the site
 * and the credentials, and the logs are injected; the pure post-processing
 * (the issue map, the parents to fetch, the inheritance, the hash, the
 * response shape) is project-assembly.mjs, shared with the fixture generator.
 * The fixture-mode branch and the lookup of the selection stay in index.mjs.
 * A build reads a repository's open pull requests through the entries the
 * cache passes it (cache.mjs), shared by every selection that lists the
 * repository; it never changes what an entry holds. The commit counts are
 * remembered per repository, and a count being fetched is shared by the
 * builds that need it at once; so are the counts of its review comments, by
 * review-comments.mjs. A Jira project's boards are read through their
 * entry too (kept one hour by the cache), the active sprints at each build,
 * and the issues of all the active sprints in one search when the sprint field
 * is known (one search per sprint otherwise). The scan of the admin page reads
 * the first page of a repository's titles and branches through the same limiter.
 */

// The fetchers that keep the build going after a failed request still let a
// rate-limit pause end it: every later request would fail the same way, and a
// response without its parents, sprints or commit counts would be cached for
// the whole pause (the route answers 503 instead)
function rethrowRateLimit(error) {
    if (error instanceof RateLimitError) throw error;
}

// The parts of the response a tolerated failure can leave out, in the order
// of `incomplete`: the parents (epics, stories and the fix versions they pass
// on), and the sprints (a project's boards, a board's sprints, a sprint's issues)
const gapParts = ['parents', 'sprints'];

// The schema of the sprint field (Jira Software), whose id differs per site
const sprintFieldType = 'com.pyxis.greenhopper.jira:gh-sprint';

// The entries of a build without the cache: each one read afresh at each call
// (a build called without entries)
const uncachedEntries = {
    repository: (repositoryName, listPullRequests) => listPullRequests(),
    boards: (jiraProject, fetchBoards) => fetchBoards()
};

/**
 * The Jira links of an issue (`fields.issuelinks`) in the one shape the page
 * and the fixtures read, in Jira's order: the link type's name, the direction
 * of this link (`inward` when Jira gives the other issue as `inwardIssue`),
 * the type's phrase for that direction ("is blocked by", "blocks"), and the
 * other issue's key, summary and status, the status trimmed to its name and
 * category (`null` without one): no `self` or icon URL reaches the payload
 * or the hash. A link without a type name, a phrase or an issue key is
 * skipped; anything but a list gives none (a site with linking off sends no
 * field).
 * @returns {{ type: string, direction: 'inward' | 'outward', phrase: string, key: string, summary: string, status: { name: string, statusCategory: { key: string } } | null }[]}
 */
export function normalizeIssueLinks(issuelinks) {
    if (!Array.isArray(issuelinks)) return [];
    return issuelinks.flatMap(link => {
        const direction = link?.inwardIssue ? 'inward' : link?.outwardIssue ? 'outward' : null;
        const other = direction && link[`${direction}Issue`];
        const phrase = direction && link.type?.[direction];
        if (!other?.key || !link.type?.name || !phrase) return [];
        const status = other.fields?.status;
        return [{
            type: link.type.name,
            direction,
            phrase,
            key: other.key,
            summary: other.fields?.summary ?? '',
            status: status ? { name: status.name, statusCategory: { key: status.statusCategory?.key } } : null
        }];
    });
}

/**
 * @param {object} options
 * @param {typeof fetch} options.fetch - sends a request to Atlassian (the server passes atlassianFetch)
 * @param {string} options.workspace - the Bitbucket workspace slug
 * @param {string} options.bbAuth - the Base64 credentials of the Bitbucket Authorization header
 * @param {string} options.jiraSiteName - the subdomain of atlassian.net
 * @param {string} options.jiraAuth - the Base64 credentials of the Jira Authorization header
 * @param {{ approvers?: string, approvedBy?: string }} [options.approvalFields] - the ids of the Jira custom
 *   fields naming the approvers of an issue and those who approved (they differ per site); without them
 *   the orphaned issues have no approver
 * @param {{ access: (message: string) => void, error: (message: string) => void, performance: (message: string) => void }} options.log - the logs
 * @param {number} [options.maxConcurrentCommitRequests=10] - commit-count requests at once
 * @param {number} [options.maxConcurrentListings=4] - repository listings at once
 * @param {() => number} [options.now] - the clock that ages the reads of the review comments
 * @param {number} [options.maxConcurrentCommentReads=10] - pull requests whose comments are read at once
 * @param {number} [options.timeoutMs=30000] - the timeout of one request: concurrent requests for a project share its build (cache.mjs), so a request that hangs would hold them all
 */
export function createProjectData({ fetch, workspace, bbAuth, jiraSiteName, jiraAuth, approvalFields = {}, log, maxConcurrentCommitRequests = 10, maxConcurrentListings = 4, now = Date.now, maxConcurrentCommentReads = 10, timeoutMs = 30000 }) {
    // The commit counts known, by destination repository then by
    // "repo/destHash..sourceHash" (repo: the source repository): a count is
    // fetched again only when a commit of its pull request moved, whichever
    // project showed the pull request last, whatever else changed
    const commitCountsByRepository = new Map();
    // The counts being fetched, by the same key: a build that needs one awaits
    // it instead of sending the pair of requests again
    const countsInFlight = new Map();
    // The id of the sprint field: undefined while not known (not looked up yet,
    // or the last lookup failed), null when none can be used until a restart;
    // and the lookup in flight, shared by the builds at once
    let sprintFieldId;
    let sprintFieldLookup = null;
    const commitsLimiter = createLimiter(maxConcurrentCommitRequests);
    // The pull-request listings of the repositories at once: the selection build and the SYNC route list through it
    const listingsLimiter = createLimiter(maxConcurrentListings);

    // One GET per API, with its credentials: the parsed body of an ok response,
    // otherwise an error with the status, the body drained first so the socket
    // is released. Jira's body says what was wrong with the JQL, so its first
    // 200 characters follow the status; Bitbucket's is an HTML page, left out.
    async function getJson(url, auth, keepBody) {
        const response = await fetch(url, {
            method: 'GET',
            signal: AbortSignal.timeout(timeoutMs),
            headers: {
                'Authorization': `Basic ${auth}`,
                'Accept': 'application/json'
            }
        });
        if (response.ok) return response.json();
        const body = await response.text().catch(() => '');
        const error = new Error(`Request failed with status code ${response.status}${keepBody && body ? `: ${body.slice(0, 200)}` : ''}`);
        error.status = response.status;
        throw error;
    }
    const bitbucketJson = url => getJson(url, bbAuth, false);
    const jiraJson = url => getJson(url, jiraAuth, true);
    const { readReviewComments } = createReviewComments({ getJson: bitbucketJson, workspace, log, now, maxConcurrent: maxConcurrentCommentReads });

    // Every page of a Jira search. The search endpoint pages with a token: no
    // total, no startAt (a page is the last one when isLast is true or no token
    // comes back with it). A failed page throws; the caller decides what to keep.
    async function* searchIssuePages(jql, fields, maxResults = 100) {
        let nextPageToken = null;
        do {
            const pageParam = nextPageToken ? `&nextPageToken=${encodeURIComponent(nextPageToken)}` : '';
            const url = `https://${jiraSiteName}.atlassian.net/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=${maxResults}${pageParam}`;
            const data = await jiraJson(url);
            nextPageToken = data.isLast === false && data.nextPageToken ? data.nextPageToken : null;
            yield { issues: data.issues, last: !nextPageToken };
        } while (nextPageToken);
    }

    // The approvers of an orphaned issue and those who approved, under the
    // names the page reads (fields.approvers, fields.approvedBy) instead of
    // the site's custom field ids, always arrays of users: a single-user
    // picker's user becomes a list of one, and what is not a user (an unset
    // field's null, the text of a field configured by mistake) is dropped
    const { approvers: approversField, approvedBy: approvedByField } = approvalFields;
    const orphanedIssueFields = ['key', 'summary', 'status', 'priority', 'fixVersions', 'assignee', 'parent', 'issuetype', 'updated', 'issuelinks', approversField, approvedByField]
        .filter(Boolean).join(',');
    const users = value => (Array.isArray(value) ? value : [value]).filter(user => user !== null && typeof user === 'object');
    function withApprovals(issue) {
        const { [approversField]: approvers, [approvedByField]: approvedBy, ...fields } = issue.fields;
        return { ...issue, fields: { ...fields, approvers: users(approvers), approvedBy: users(approvedBy) } };
    }

    // The links of an issue under the name and in the shape the page reads
    // (fields.issueLinks, normalizeIssueLinks) instead of Jira's issuelinks:
    // the page and the fixtures see one shape, as for the approvers
    function withIssueLinks(issue) {
        const { issuelinks, ...fields } = issue.fields;
        return { ...issue, fields: { ...fields, issueLinks: normalizeIssueLinks(issuelinks) } };
    }

    async function fetchInReviewIssuesWithoutPR(jiraProjects, existingIssues) {
        const existingIssuesSet = new Set(existingIssues);
        const orphanedIssues = [];

        try {
            // Every issue in review of the projects, minus those a pull request links,
            // with the fields the filters need (fix versions, parent and type like the
            // linked issues, the approvers when their fields are configured)
            const jql = `project in (${jiraProjects.join(',')}) AND status = "In Review" ORDER BY priority DESC, updated DESC`;
            for await (const page of searchIssuePages(jql, orphanedIssueFields)) {
                orphanedIssues.push(...page.issues.filter(issue => !existingIssuesSet.has(issue.key)).map(issue => withIssueLinks(withApprovals(issue))));
            }
            log.access(`Found ${orphanedIssues.length} orphaned issues in review status`);
        } catch (error) {
            log.error(`Error fetching orphaned issues: ${error.message}`);
            throw error;
        }

        return orphanedIssues;
    }

    // The number of commits of `sourceBranch` that `destinationBranch` does not have
    // (up to 100); null when the request fails, which is logged
    async function fetchCommitsDiff(repoName, sourceBranch, destinationBranch) {
        const url = `https://api.bitbucket.org/2.0/repositories/${workspace}/${repoName}/commits?include=${encodeURIComponent(sourceBranch)}&exclude=${encodeURIComponent(destinationBranch)}&pagelen=100`;
        try {
            const data = await bitbucketJson(url);
            return data.values.length;
        } catch (error) {
            rethrowRateLimit(error);
            log.error(`Error fetching commits ahead for ${sourceBranch} compared to ${destinationBranch} in ${repoName}: ${error.message}`);
            return null;
        }
    }

    // Every page of the open pull requests of a repository, following `next`,
    // into the array given; a failed page fails the build (logged). Answers the
    // number of pages read
    async function fetchPullRequests(url, pullRequests) {
        let next = url;
        let pages = 0;
        while (next) {
            const pageUrl = next;
            const startTime = Date.now();
            try {
                const data = await bitbucketJson(pageUrl);
                pages++;
                if (data.values) {
                    pullRequests.push(...data.values);
                }
                next = data.next || null;
            } catch (error) {
                log.error(`Error in fetchPullRequests: ${error.message}`);
                throw error;
            } finally {
                const duration = Date.now() - startTime;
                log.performance(`fetchPullRequests - URL: ${pageUrl} - Duration: ${duration}ms`);
            }
        }
        return pages;
    }

    // Every open pull request of a repository, every page: what its entry holds
    // (at most maxConcurrentListings at once, whoever asks)
    function listRepositoryPullRequests(repoName) {
        return listingsLimiter(async () => {
            const startTime = Date.now();
            const baseUrl = `https://api.bitbucket.org/2.0/repositories/${workspace}/${repoName}/pullrequests?fields=%2Bvalues.*,%2Bvalues.properties*,%2Bvalues.rendered.*,-values.description,-values.summary&pagelen=50`;
            const pullRequests = [];
            const pages = await fetchPullRequests(baseUrl, pullRequests);
            log.access(`Retrieved ${pullRequests.length} pull requests for repository: ${repoName}`);
            log.performance(`Repository ${repoName}: ${pullRequests.length} pull requests, ${pages} pages - Duration: ${Date.now() - startTime}ms`);
            return pullRequests;
        });
    }

    // The Jira projects named by the first 50 open pull requests of a repository
    // (titles and branches only): one request, in one slot of the listings
    function scanRepository(repoName, jiraRegex) {
        return listingsLimiter(async () => {
            const startTime = Date.now();
            let values = 0;
            try {
                const data = await bitbucketJson(`https://api.bitbucket.org/2.0/repositories/${workspace}/${repoName}/pullrequests?state=OPEN&pagelen=50&fields=values.title,values.source.branch.name`);
                const pullRequests = data.values ?? [];
                values = pullRequests.length;
                const projects = new Set(pullRequests.flatMap(pullRequest => issueKeysOf(pullRequest, jiraRegex).map(jiraProjectOf)));
                return [...projects].sort();
            } catch (error) {
                if (!(error instanceof RateLimitError)) log.error(`Error scanning ${repoName}: ${error.message}`);
                throw error;
            } finally {
                log.performance(`Scan of ${repoName}: ${values} pull requests read - Duration: ${Date.now() - startTime}ms`);
            }
        });
    }

    // The linked issues in batches of 50, with their Jira links (their parents are fetchParentIssues' job)
    async function fetchJiraIssuesDetails(jiraIssues, jiraProjects) {
        const jiraBaseUrl = `https://${jiraSiteName}.atlassian.net/rest/api/3/search/jql`;

        let pageSize = 50;
        const jiraIssuesDetails = [];
        for (let i = 0; i < jiraIssues.length; i += pageSize) {
            const startTime = Date.now();
            const jiraIssuesBatch = jiraIssues.slice(i, i + pageSize);
            const jql = `issueKey in (${jiraIssuesBatch.join(',')}) AND project in (${jiraProjects.join(',')})`;
            const url = `${jiraBaseUrl}?jql=${encodeURIComponent(jql)}&fields=key,summary,status,priority,fixVersions,assignee,parent,issuetype,issuelinks`;

            try {
                const data = await jiraJson(url);
                jiraIssuesDetails.push(...data.issues.map(withIssueLinks));
            } catch (error) {
                log.error(`Error in fetchJiraIssuesDetails: ${error.message}`);
                throw error;
            } finally {
                const duration = Date.now() - startTime;
                log.performance(`fetchJiraIssuesDetails - Batch ${i/50 + 1} - Duration: ${duration}ms`);
            }
        }

        return jiraIssuesDetails;
    }

    // The parents of the linked and orphaned issues (summary, type, fix versions
    // and parent: what the epic and story filters and the inheritance need), in
    // one search, every page of it (a single request stopped at Jira's default
    // page of 50); a failure is logged and gives no parents, the build goes on
    // with the gap recorded in `gaps`
    async function fetchParentIssues(keys, gaps = new Set()) {
        if (keys.length === 0) return [];
        try {
            const startTime = Date.now();
            const parents = [];
            for await (const page of searchIssuePages(`key IN (${keys.join(',')})`, 'key,summary,issuetype,fixVersions,parent')) {
                parents.push(...page.issues);
            }
            log.performance(`fetchJiraIssuesDetails - Parent issues fetch (${keys.length}) - Duration: ${Date.now() - startTime}ms`);
            return parents;
        } catch (error) {
            rethrowRateLimit(error);
            log.error(`Error fetching parent issues: ${error.message}`);
            gaps.add('parents');
            return [];
        }
    }

    // The active sprints of every scrum board of each Jira project, { id, name },
    // a sprint shared by two boards once. The boards, { id, name } each, are
    // read through the project's entry (kept an hour by the cache), the active
    // sprints at each call. A failed boards request skips the project's sprints,
    // a failed sprints request skips that board; both logged and recorded in `gaps`.
    // A boards request Jira refuses (400, 403, 404: the account cannot browse the
    // project, or it is gone; the project key is the only variable of the URL)
    // gets the same answer when asked again: no boards, kept like any answer,
    // logged once per entry, no gap, so a tracked project the account cannot
    // browse does not leave every response "Partial data" for 30 seconds
    async function fetchJiraSprints(jiraProjects, gaps = new Set(), entries = uncachedEntries) {
        const sprints = new Set();

        for (const project of jiraProjects) {
            let boards;
            try {
                boards = await entries.boards(project, async () => {
                    let boardsData;
                    try {
                        boardsData = await jiraJson(`https://${jiraSiteName}.atlassian.net/rest/agile/1.0/board?projectKeyOrId=${project}&type=scrum`);
                    } catch (error) {
                        if (!isRefusal(error)) throw error;
                        log.error(`Boards of Jira project ${project} refused (${error.message}): no sprints from it until its boards are asked again`);
                        return [];
                    }
                    log.performance(`Fetched ${boardsData.total} boards for project ${project}`);
                    // A body without boards skips the project too, not the build
                    return (boardsData.values || []).map(({ id, name }) => ({ id, name }));
                });
            } catch (error) {
                rethrowRateLimit(error);
                log.error(`Error fetching sprints for project ${project}: ${error.message}`);
                gaps.add('sprints');
                continue;
            }

            for (const board of boards) {
                try {
                    const sprintsData = await jiraJson(`https://${jiraSiteName}.atlassian.net/rest/agile/1.0/board/${board.id}/sprint?state=active`);
                    log.performance(`Fetched ${sprintsData.total} active sprints for board ${board.name}`);
                    for (const sprint of sprintsData.values) {
                        sprints.add(JSON.stringify({ id: sprint.id, name: sprint.name }));
                    }
                } catch (error) {
                    rethrowRateLimit(error);
                    log.error(`Error fetching the sprints of board ${board.name} (project ${project}): ${error.message}`);
                    gaps.add('sprints');
                }
            }
        }

        return Array.from(sprints).map(JSON.parse);
    }

    // The issue keys of each sprint, one search per sprint; a failed page ends
    // that sprint (logged, recorded in `gaps`)
    async function fetchSprintIssuesOneByOne(sprints, jiraProjects, gaps) {
        const sprintIssues = {};

        for (const sprint of sprints) {
            const jql = `sprint = ${sprint.id} AND project in (${jiraProjects.join(',')})`;
            const keys = sprintIssues[sprint.id] = [];

            try {
                let startTime = Date.now();
                for await (const page of searchIssuePages(jql, 'key')) {
                    keys.push(...page.issues.map(issue => issue.key));
                    log.performance(`Fetched ${page.issues.length} issues for sprint ${sprint.id} (${keys.length} so far${page.last ? '' : ', more to come'}) - Duration: ${Date.now() - startTime}ms`);
                    startTime = Date.now();
                }
            } catch (error) {
                rethrowRateLimit(error);
                // The pages read so far are kept; the other sprints are still fetched
                log.error(`Error fetching issues for sprint ${sprint.id}: ${error.message}`);
                gaps.add('sprints');
            }

            log.access(`Retrieved a total of ${keys.length} issues for sprint ${sprint.id}`);
        }

        return sprintIssues;
    }

    // The id of the sprint field, looked up at the first call, the lookup shared
    // by the calls at once and logged once. Not found: null, kept until a
    // restart. A failed lookup: null for the calls sharing it, nothing kept (the
    // next call looks up again); a rate-limit pause ends the build
    function sprintField() {
        if (sprintFieldId !== undefined) return Promise.resolve(sprintFieldId);
        sprintFieldLookup ??= (async () => {
            try {
                const fields = await jiraJson(`https://${jiraSiteName}.atlassian.net/rest/api/3/field`);
                const found = (Array.isArray(fields) ? fields : []).find(field => field?.schema?.custom === sprintFieldType);
                sprintFieldId = found?.id ?? null;
                if (sprintFieldId === null) log.error(`No sprint field (${sprintFieldType}) among the Jira fields: one search per sprint`);
                return sprintFieldId;
            } catch (error) {
                rethrowRateLimit(error);
                log.error(`Error looking up the sprint field: ${error.message}`);
                return null;
            } finally {
                sprintFieldLookup = null;
            }
        })();
        return sprintFieldLookup;
    }

    // The issue keys of each sprint from one search of them all, every page, each
    // issue in every sprint searched its sprint field lists, in the search's
    // order; every sprint keeps its entry, an empty one included. A failed page
    // keeps the pages read (logged, recorded in `gaps`). An issue whose field
    // lists none of them means the field is not read right (`sprint in` matches
    // only issues listing one): the field is dropped until a restart (logged)
    // and the answer is null, for the caller to search sprint by sprint
    async function fetchSprintIssuesGrouped(sprints, jiraProjects, field, gaps) {
        const sprintIssues = {};
        for (const sprint of sprints) sprintIssues[sprint.id] = [];
        const ids = sprints.map(sprint => sprint.id).join(',');
        const jql = `sprint in (${ids}) AND project in (${jiraProjects.join(',')})`;

        try {
            let startTime = Date.now();
            let total = 0;
            for await (const page of searchIssuePages(jql, `key,${field}`)) {
                for (const issue of page.issues) {
                    const values = issue.fields?.[field];
                    const listed = new Set((Array.isArray(values) ? values : []).map(value => Number(value?.id)));
                    const into = sprints.filter(sprint => listed.has(Number(sprint.id)));
                    if (into.length === 0) {
                        sprintFieldId = null;
                        log.error(`The sprint field ${field} lists none of the sprints searched for ${issue.key}: one search per sprint until a restart`);
                        return null;
                    }
                    for (const sprint of into) sprintIssues[sprint.id].push(issue.key);
                }
                total += page.issues.length;
                log.performance(`Fetched ${page.issues.length} issues of sprints ${ids} (${total} so far${page.last ? '' : ', more to come'}) - Duration: ${Date.now() - startTime}ms`);
                startTime = Date.now();
            }
        } catch (error) {
            rethrowRateLimit(error);
            log.error(`Error fetching the issues of sprints ${ids}: ${error.message}`);
            gaps.add('sprints');
        }

        for (const sprint of sprints) log.access(`Retrieved a total of ${sprintIssues[sprint.id].length} issues for sprint ${sprint.id}`);
        return sprintIssues;
    }

    // The issue keys of each active sprint: none without a sprint (no lookup, no
    // search), one search of them all when the sprint field is known, one search
    // per sprint otherwise
    async function fetchSprintIssues(sprints, jiraProjects, gaps = new Set()) {
        if (sprints.length === 0) return {};
        const field = await sprintField();
        const grouped = field ? await fetchSprintIssuesGrouped(sprints, jiraProjects, field, gaps) : null;
        return grouped ?? fetchSprintIssuesOneByOne(sprints, jiraProjects, gaps);
    }

    // The counts known for a destination repository, created on first use
    function knownCounts(repository) {
        let known = commitCountsByRepository.get(repository);
        if (!known) {
            known = new Map();
            commitCountsByRepository.set(repository, known);
        }
        return known;
    }

    // The commit counts of every pull request, two requests each, on copies of
    // the pull requests: the counts known for its repository when its commits
    // have not moved ("kept"), else the count another build is fetching
    // ("shared": its nulls and its failure are this build's too), else fetched.
    // A count fetched goes into the counts known at once, so a build that fails
    // midway (a rate-limit pause) keeps the counts it got for the next one. Once
    // every count is in, each repository of the build's pull requests gets its
    // known counts replaced by this build's, a failed count (null) left out so it
    // is retried, so a merged pull request's counts go. Without a source
    // repository (a deleted fork, #173) there is nothing to count in: both null.
    async function addCommitCounts(selectionKey, pullRequests) {
        const countCommits = (repoName, include, exclude) => commitsLimiter(() => fetchCommitsDiff(repoName, include, exclude));
        // Per destination repository, in first-seen order: the counts to keep, and the tally logged
        const noted = new Map();
        const tally = new Map();
        const withCounts = await Promise.all(pullRequests.map(async (pr) => {
            const repository = pr.destination.repository.name;
            if (!tally.has(repository)) {
                tally.set(repository, { fetched: 0, shared: 0, kept: 0 });
                noted.set(repository, new Map());
            }
            if (!pr.source.repository) return { ...pr, commitsAhead: null, commitsBehind: null };
            const repoName = pr.source.repository.name;
            const destinationHash = pr.destination.commit?.hash, sourceHash = pr.source.commit?.hash;
            const key = destinationHash && sourceHash ? `${repoName}/${destinationHash}..${sourceHash}` : null;
            let counts = key && knownCounts(repository).get(key);
            if (counts) {
                tally.get(repository).kept++;
            } else if (key && countsInFlight.has(key)) {
                tally.get(repository).shared++;
                counts = await countsInFlight.get(key);
            } else {
                tally.get(repository).fetched++;
                // Stored and forgotten inside the function that fetches, never by
                // a .finally() on its promise: that would leave a second rejected
                // promise unhandled (Node ends the server), and stored after the
                // caller's await a build in between would send the pair again
                const fetching = (async () => {
                    try {
                        const [commitsAhead, commitsBehind] = await Promise.all([
                            countCommits(repoName, pr.source.branch.name, pr.destination.branch.name),
                            countCommits(repoName, pr.destination.branch.name, pr.source.branch.name)
                        ]);
                        const fetched = { commitsAhead, commitsBehind };
                        if (key && commitsAhead !== null && commitsBehind !== null) knownCounts(repository).set(key, fetched);
                        return fetched;
                    } finally {
                        if (key) countsInFlight.delete(key);
                    }
                })();
                if (key) countsInFlight.set(key, fetching);
                counts = await fetching;
            }
            if (key && counts.commitsAhead !== null && counts.commitsBehind !== null) noted.get(repository).set(key, counts);
            return { ...pr, ...counts };
        }));
        for (const [repository, counts] of noted) commitCountsByRepository.set(repository, counts);
        const perRepository = [...tally].map(([repository, { fetched, shared, kept }]) => `${repository}: ${fetched} fetched, ${shared} shared, ${kept} kept`);
        log.performance(`Commit counts for selection ${selectionKey} - ${perRepository.length ? perRepository.join('; ') : 'no pull request'}`);
        return withCounts;
    }

    // The open pull requests of the repositories with their commit and
    // review-comment counts, the Jira issues they link, the issues in review no
    // pull request links and the parents of both; both counts are fetched
    // alongside the Jira issues. The
    // repositories are read through their entries at once (the listings limiter
    // lets 4 through; an entry cached, or being built by another selection,
    // takes no slot); their pull requests are joined, in the selection's order,
    // into a new array. A failed listing fails the build at once; the listings
    // still in flight finish and are cached, each an entry of its own
    async function fetchPullRequestsWithIssues(selectionKey, selection, gaps, entries) {
        const perRepository = await Promise.all(selection.repositories.map(repoName => entries.repository(repoName, () => listRepositoryPullRequests(repoName))));
        const allPullRequests = perRepository.flat();

        const jiraIssuesMap = createJiraIssuesMap(allPullRequests, selection.jiraRegex);
        const allJiraIssues = Array.from(jiraIssuesMap.values()).flat();
        log.access(`Total JIRA issues found: ${allJiraIssues.length}`);

        const [withCommits, reviewComments, issues] = await Promise.all([
            addCommitCounts(selectionKey, allPullRequests),
            readReviewComments(selectionKey, allPullRequests),
            fetchIssues(selection, allJiraIssues, gaps)
        ]);
        const pullRequests = withCommits.map((pr, i) => ({ ...pr, reviewComments: reviewComments[i] }));
        return { pullRequests, jiraIssuesMap, ...issues };
    }

    // The issues in review no pull request links, before the details so that one
    // request fetches their parents with the parents of the linked issues
    // (none for a selection without a Jira project: no search); the details of the
    // linked issues are searched in every tracked Jira project when the selection names them
    async function fetchIssues(selection, allJiraIssues, gaps) {
        const orphanedIssues = selection.jiraProjects.length > 0 ? await fetchInReviewIssuesWithoutPR(selection.jiraProjects, allJiraIssues) : [];
        const jiraIssuesDetails = await fetchJiraIssuesDetails(allJiraIssues, selection.trackedJiraProjects ?? selection.jiraProjects);
        const parents = await fetchParentIssues(missingParentKeys([...jiraIssuesDetails, ...orphanedIssues]), gaps);
        return { orphanedIssues, jiraIssuesDetails, parents };
    }

    // The active sprints of the Jira projects and their issues
    async function fetchSprintsWithIssues(selectionKey, jiraProjects, gaps, entries) {
        const sprints = await fetchJiraSprints(jiraProjects, gaps, entries);
        log.access(`Retrieved ${sprints.length} sprints for selection ${selectionKey}`);
        const sprintIssues = await fetchSprintIssues(sprints, jiraProjects, gaps);
        log.access(`Retrieved issues for ${Object.keys(sprintIssues).length} sprints`);
        return { sprints, sprintIssues };
    }

    /**
     * The response of /api/pull-requests for a selection of repositories and Jira projects.
     * The sprints, which depend on nothing else, are fetched alongside the rest;
     * the commit counts of a pull request are fetched only when one of its
     * commits moved since the last build that showed it, whichever selection that
     * build was for; its review comments are read again when its comment_count or
     * updated_on moved, or after an hour. The repositories are read through
     * `entries`: the cache's, shared by every selection listing them
     * (cache.mjs), or each read afresh when none are given; so are the boards
     * of the Jira projects. The hash covers the counts, so a count that changes
     * (a failed one fetched again) is rendered.
     * The parts left out by a tolerated Jira failure are named in `incomplete`
     * (cache.mjs keeps such a response for a short time only); the hash covers
     * them, so the page follows a change of completeness alone
     * @param {string} selectionKey
     * @param {{ repositories: string[], jiraProjects: string[], jiraRegex: RegExp, trackedJiraProjects?: string[] }} selection - trackedJiraProjects: where the linked issues are searched (the jiraProjects by default)
     * @param {{ repository: Function, boards: Function }} [entries] - the entries the build reads (cache.mjs's getCachedSelectionData)
     */
    async function buildSelectionData(selectionKey, selection, entries = uncachedEntries) {
        log.access(`Processing pull requests for selection ${selectionKey}`);

        const gaps = new Set();
        const [{ pullRequests, jiraIssuesMap, orphanedIssues, jiraIssuesDetails, parents }, { sprints, sprintIssues }] = await Promise.all([
            fetchPullRequestsWithIssues(selectionKey, selection, gaps, entries),
            fetchSprintsWithIssues(selectionKey, selection.jiraProjects, gaps, entries)
        ]);

        const incomplete = gapParts.filter(part => gaps.has(part));
        const assembled = assembleProjectData({ pullRequests, jiraIssuesMap, jiraIssuesDetails, parents, orphanedIssues, sprints, sprintIssues, incomplete, jiraSiteName });
        return { lastRefreshTime: new Date().toISOString(), ...assembled };
    }

    return {
        buildSelectionData,
        listRepositoryPullRequests,
        scanRepository,
        fetchPullRequests,
        fetchJiraIssuesDetails,
        fetchParentIssues,
        fetchJiraSprints,
        fetchSprintIssues,
        fetchInReviewIssuesWithoutPR,
        fetchCommitsDiff
    };
}
