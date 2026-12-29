import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { generateSelectionData, fixtureSelections } from '../fixtures/generate.mjs';
import { buildFilterIndex } from '../public/app-filter.js';
import { sourcetreeUrl, switchCommand } from '../public/copy-branch.js';
import { issueLinkOptions } from '../public/issue-links.js';
import { defaultSetup } from '../public/setup-rules.mjs';
import { renderRepositories, pullRequestsByDestination, renderOrphanedIssues, findRootBranches, pullRequestsInTree, calculateTotalPullRequests, calculateDescendants, renderParticipant, escapeHtml, relatedPullRequestsByIssue, treeRelatedPullRequests, initializePopovers } from '../public/app-render.js';
import { node, fakeDocument } from './fake-dom.mjs';

function count(html, needle) {
    return html.split(needle).length - 1;
}

const author = { account_id: 'author-id', uuid: 'author-uuid', display_name: 'Author', links: { avatar: { href: 'https://avatars/author.png' } } };
const jane = { account_id: 'jane-id', uuid: 'jane-uuid', display_name: 'Jane', links: { avatar: { href: 'https://avatars/jane.png' } } };
const bob = { account_id: 'bob-id', uuid: 'bob-uuid', display_name: 'Bob', links: { avatar: { href: 'https://avatars/bob.png' } } };
const rovoDev = { account_id: 'rovo-id', uuid: 'rovo-uuid', display_name: 'Rovo Dev', links: { avatar: { href: 'https://avatars/rovo.png' } } };

function pullRequest(id, { repo = 'repo-one', source, destination, participants = [], updated = '2026-09-01T10:00:00.000Z', ahead = 0, behind = null } = {}) {
    const repository = { name: repo, full_name: `ws/${repo}`, links: { html: { href: `https://bitbucket.org/ws/${repo}` } } };
    return {
        id,
        title: `PR ${id}`,
        created_on: '2026-08-30T09:00:00.000Z',
        updated_on: updated,
        commitsAhead: ahead,
        commitsBehind: behind,
        author,
        participants: [{ user: author, approved: false, state: null }, ...participants],
        source: {
            branch: { name: source },
            commit: { hash: `s${id}` },
            repository
        },
        destination: { branch: { name: destination }, commit: { hash: `d${id}` }, repository },
        links: { html: { href: `https://bitbucket.org/ws/${repo}/pull-requests/${id}` } },
        rendered: { title: { html: `<p>PR ${id}</p>` }, description: { html: '' } }
    };
}

// repo-one: main <- PR 1 <- PR 2 (stacked); repo-two: develop <- PR 3 (approved by Jane), PR 4 (more recent)
const stacked = pullRequest(1, { source: 'feat-a', destination: 'main', ahead: 2, behind: 3 });
const child = pullRequest(2, { source: 'feat-b', destination: 'feat-a' });
const approved = pullRequest(3, { repo: 'repo-two', source: 'feat-c1', destination: 'develop', participants: [{ user: jane, approved: true, state: 'approved' }], updated: '2026-09-02T10:00:00.000Z', behind: 100 });
const recent = pullRequest(4, { repo: 'repo-two', source: 'feat-c2', destination: 'develop', updated: '2026-09-03T10:00:00.000Z' });
const pullRequests = [stacked, child, approved, recent];
const byDestination = new Map([['main', [stacked]], ['feat-a', [child]], ['develop', [approved, recent]]]);
const jiraIssuesMap = { 'repo-one/1': ['PROJ-1'], 'repo-two/3': ['PROJ-2'] }; // by pull request key, repository/id (#99)
const jiraIssuesDetails = [
    { key: 'PROJ-1', fields: { summary: 'First', status: { name: 'In Progress' }, priority: { name: 'High', iconUrl: 'https://jira/high.svg' } } },
    { key: 'PROJ-2', fields: { summary: 'Second', status: { name: 'In Review' }, priority: null } }
];

function renderSample(options) {
    return renderRepositories(pullRequests, jiraIssuesMap, jiraIssuesDetails, 'site', options);
}

// The classes of every pull request element, by data-id (repository/id): { 'repo-one/1': ['pull-request', 'status-in-progress', 'pull-request-root'], ... }
function pullRequestClasses(html) {
    return Object.fromEntries(Array.from(html.matchAll(/<div class="(pull-request[^"]*)" data-id="([^"]*)" tabindex="-1">/g), match => [match[2], match[1].split(/\s+/).filter(Boolean)]));
}

test('findRootBranches keeps the destination branches that are no pull request source', () => {
    assert.deepEqual(findRootBranches(pullRequests), ['main', 'develop']);
});

test('calculateTotalPullRequests and calculateDescendants count the whole stack', () => {
    assert.equal(calculateTotalPullRequests([stacked], byDestination), 2);
    assert.equal(calculateTotalPullRequests([approved, recent], byDestination), 2);
    assert.equal(calculateDescendants(stacked, byDestination), 1);
    assert.equal(calculateDescendants(child, byDestination), 0);

    // A chain of five pull requests: the root has four descendants
    const chain = Array.from({ length: 5 }, (_, i) => pullRequest(10 + i, { source: `step-${i + 1}`, destination: i === 0 ? 'main' : `step-${i}` }));
    const chainByDestination = new Map(chain.map(pr => [pr.destination.branch.name, [pr]]));
    assert.equal(calculateDescendants(chain[0], chainByDestination), 4);
    assert.equal(calculateTotalPullRequests([chain[0]], chainByDestination), 5);
});

test('pullRequestsByDestination groups by destination branch name, in order', () => {
    const map = pullRequestsByDestination(pullRequests);
    assert.deepEqual([...map.keys()], ['main', 'feat-a', 'develop']);
    assert.deepEqual(map.get('develop'), [approved, recent]);
    assert.equal(pullRequestsByDestination([]).size, 0);
});

test('renderRepositories renders one block per repository with its root branches and counters', () => {
    const html = renderSample();
    assert.equal(count(html, '<div class="repository">'), 2);
    assert.ok(html.includes('<h2 class="repository-name">repo-one</h2>'));
    assert.ok(html.includes('<h2 class="repository-name">repo-two</h2>'));
    assert.equal(count(html, 'class="root-branch"'), 2);
    // Keyed by repository and branch, so two repositories' branches of the same name keep their own collapse state (#103)
    assert.ok(html.includes('<div class="root-branch" data-root-branch-key="repo-one:main">'));
    assert.ok(html.includes('<div class="root-branch" data-root-branch-key="repo-two:develop">'));
    assert.ok(html.includes('href="https://bitbucket.org/ws/repo-one/branch/main"'));
    assert.ok(html.includes('href="https://bitbucket.org/ws/repo-two/branch/develop"'));
    // Root branch counters include the descendants: main has 1 + 1, develop 2
    assert.equal(count(html, 'title="2 total pull requests (including all descendants)"'), 2);
    assert.equal(count(html, 'class="pull-request '), 4);
    // Every row and root-branch header focusable by the tree keys, outside the Tab order (#118)
    assert.equal(count(html, 'tabindex="-1"'), 6);
    assert.equal(count(html, '<div class="root-branch-header" tabindex="-1">'), 2);
    // The no-match message is rendered hidden after the repositories; the filter pass shows it
    assert.equal(count(html, '<div class="state-message tree-no-match" hidden>'), 1);
});

test('renderRepositories renders nothing, not even the no-match message, without pull requests', () => {
    assert.equal(renderRepositories([], {}, [], 'site'), '');
});

test('renderRepositories renders the hidden no-match message alone for orphaned issues without a pull request, and once with both (F4.14)', () => {
    // A Jira-only selection: no repository, the message the filter pass shows once no orphaned issue is left
    const jiraOnly = renderRepositories([], {}, [], 'site', { hasOrphanedIssues: true });
    assert.equal(count(jiraOnly, '<div class="state-message tree-no-match" hidden>'), 1);
    assert.equal(count(jiraOnly, 'class="repository'), 0);
    // With pull requests, the orphaned issues change nothing
    const both = renderRepositories(pullRequests, jiraIssuesMap, jiraIssuesDetails, 'site', { hasOrphanedIssues: true });
    assert.equal(count(both, 'tree-no-match'), 1);
    assert.equal(both, renderSample());
});

test('renderRepositories nests a stacked pull request under its parent, most recent siblings first', () => {
    const html = renderSample();
    assert.equal(count(html, '<div class="children">'), 1);
    assert.ok(html.indexOf('<div class="children">') < html.indexOf('data-id="repo-one/2"'));
    assert.ok(html.indexOf('data-id="repo-one/1"') < html.indexOf('<div class="children">'));
    // Under develop, PR 4 (updated later) comes before PR 3
    assert.ok(html.indexOf('data-id="repo-two/4"') < html.indexOf('data-id="repo-two/3"'));
    // The parent gets a toggle button and a visible child counter; the child, neither
    assert.ok(html.includes('title="1 descendant pull request"'));
    assert.equal(count(html, 'onclick='), 0);
    assert.equal(count(html, 'class="child-counter visible"'), 3);
});

test('renderRepositories groups per repository: two repositories sharing a branch name do not show each other\'s pull requests', () => {
    // repo-one: main <- develop (PR 7); repo-two: develop <- feat-x (PR 8). Before 2.11.0 PR 8 was rendered under PR 7 too.
    const trunk = pullRequest(7, { repo: 'repo-one', source: 'develop', destination: 'main' });
    const feature = pullRequest(8, { repo: 'repo-two', source: 'feat-x', destination: 'develop' });
    const html = renderRepositories([trunk, feature], {}, [], 'site');
    assert.equal(count(html, 'class="pull-request '), 2);
    assert.equal(count(html, '<div class="children">'), 0);
    assert.equal(count(html, 'title="0 descendant pull requests"'), 2);
    assert.equal(count(html, 'title="1 total pull request (including all descendants)"'), 2);
});

test('renderRepositories derives the status class from the linked issues and the reviews', () => {
    const classes = pullRequestClasses(renderSample());
    assert.deepEqual(classes['repo-one/1'], ['pull-request', 'status-in-progress', 'pull-request-root']);
    assert.deepEqual(classes['repo-one/2'], ['pull-request']);
    assert.deepEqual(classes['repo-two/3'], ['pull-request', 'status-in-review-all-approved', 'pull-request-root']);
    assert.deepEqual(classes['repo-two/4'], ['pull-request', 'pull-request-root']);
    // Approved by every reviewer with open tasks: the assignee's band, not the approved one
    const withTasks = pullRequestClasses(renderRepositories([{ ...approved, task_count: 1 }], jiraIssuesMap, jiraIssuesDetails, 'site'));
    assert.deepEqual(withTasks['repo-two/3'], ['pull-request', 'status-in-progress', 'pull-request-root']);
});

test('renderRepositories: review states, resolved issues, the Rovo Dev exclusion, a slash in a root branch, a missing commit', () => {
    // PR 5: issues In Review and Resolved, Jane requested changes, Bob has not reviewed yet
    const reviewed = pullRequest(5, { source: 'feat/e', destination: 'release/2026.09', participants: [{ user: jane, approved: false, state: 'changes_requested' }, { user: bob, approved: false, state: null }] });
    // PR 6: issues Resolved and Closed, Rovo Dev is its only other participant, no destination commit
    const resolved = pullRequest(6, { source: 'feat/f', destination: 'release/2026.09', participants: [{ user: rovoDev, approved: true, state: 'approved' }] });
    resolved.destination.commit = undefined;
    const issuesMap = { 'repo-one/5': ['PROJ-5', 'PROJ-6'], 'repo-one/6': ['PROJ-7', 'PROJ-8'] };
    const details = [
        { key: 'PROJ-5', fields: { summary: 'Five', status: { name: 'In Review' }, priority: null } },
        { key: 'PROJ-6', fields: { summary: 'Six', status: { name: 'Resolved' }, priority: null } },
        { key: 'PROJ-7', fields: { summary: 'Seven', status: { name: 'Resolved' }, priority: null } },
        { key: 'PROJ-8', fields: { summary: 'Eight', status: { name: 'Closed' }, priority: null } }
    ];
    const html = renderRepositories([reviewed, resolved], issuesMap, details, 'site');
    const classes = pullRequestClasses(html);
    assert.deepEqual(classes['repo-one/5'], ['pull-request', 'status-in-review', 'pull-request-root']);
    assert.deepEqual(classes['repo-one/6'], ['pull-request', 'status-resolved', 'pull-request-root']);
    assert.ok(html.includes('data-author="Jane" data-review-status="requestedChanges"'));
    assert.ok(html.includes('data-author="Bob" data-review-status="toReview"'));
    assert.ok(!html.includes('data-author="Rovo Dev"'));
    // Both pull requests link issues with different statuses; only PR 6 lacks other participants (Rovo Dev does not count)
    assert.equal(count(html, '<div class="warnings">'), 2);
    assert.equal(count(html, '<li><i class="fas fa-exclamation-triangle red" aria-hidden="true" title="JIRA issues have different statuses">'), 2);
    assert.equal(count(html, '<li><i class="fas fa-exclamation-triangle red" aria-hidden="true" title="Pull request has no other participants">'), 1);
    assert.ok(html.includes('href="https://bitbucket.org/ws/repo-one/branch/release%2F2026.09"'));
    assert.ok(html.includes('data-sync-key="repo-one/undefined..s6"'));
});

test('renderRepositories renders a linked issue that is a parent-only entry, without a status', () => {
    // A key the regex accepts but the Jira projects exclude, fetched only as the parent of another
    // linked issue: the details hold it without a status (before, the render threw on status.name)
    const linked = pullRequest(9, { source: 'feat/p', destination: 'main' });
    const details = [{ key: 'WEB-1', fields: { summary: 'Cross-project epic', issuetype: { name: 'Epic' } } }];
    const html = renderRepositories([linked], { 'repo-one/9': ['WEB-1'] }, details, 'site');
    assert.ok(html.includes('WEB-1 (no status)'));
    assert.equal(count(html, 'title="JIRA issues have different statuses"'), 0);
});

test('renderRepositories renders the issues, participants, commit badges and alerts of a pull request', () => {
    const html = renderSample();
    assert.ok(html.includes('data-issue-key="PROJ-1"'));
    assert.ok(html.includes('PROJ-1 (In Progress)'));
    assert.ok(html.includes('href="https://site.atlassian.net/browse/PROJ-2"'));
    assert.equal(count(html, 'class="jira-priority-icon"'), 1);
    assert.ok(html.includes('data-author="Jane" data-review-status="approved"'));
    assert.equal(count(html, 'data-review-status="author"'), 4);
    assert.ok(html.includes('</i>+2'));
    assert.ok(html.includes('</i>-3'));
    assert.ok(html.includes('</i>at least -100'));
    assert.ok(html.includes('Pull request has no other participants'));
});

test('relatedPullRequestsByIssue: every pull request of an issue once, by number then repository', () => {
    const a45 = pullRequest(45, { repo: 'repo-a', source: 'a45', destination: 'main' });
    const b45 = pullRequest(45, { repo: 'repo-b', source: 'b45', destination: 'main' });
    const a12 = pullRequest(12, { repo: 'repo-a', source: 'a12', destination: 'main' });
    const map = { 'repo-a/45': ['PROJ-1', 'PROJ-1'], 'repo-b/45': ['PROJ-1'], 'repo-a/12': ['PROJ-1', 'PROJ-2'] };
    const related = relatedPullRequestsByIssue([a45, b45, a12], map);
    assert.deepEqual(related.get('PROJ-1').map(({ key }) => key), ['repo-a/12', 'repo-a/45', 'repo-b/45']);
    assert.deepEqual(related.get('PROJ-2').map(({ key }) => key), ['repo-a/12']);
    assert.deepEqual(related.get('PROJ-1')[0], { key: 'repo-a/12', id: 12, repository: 'repo-a', href: 'https://bitbucket.org/ws/repo-a/pull-requests/12' });
});

const oneIssue = [{ key: 'PROJ-1', fields: { summary: 'One', status: { name: 'In Review' }, priority: null } }];
// The HTML of one row, from its data-id to the next pull request
const rowHtml = (html, key) => html.split(`data-id="${key}"`)[1].split('class="pull-request ')[0];

test('renderRepositories lists the other pull requests of each issue after its link, never the card itself', () => {
    const a45 = pullRequest(45, { repo: 'repo-a', source: 'a45', destination: 'main' });
    const b45 = pullRequest(45, { repo: 'repo-b', source: 'b45', destination: 'main' });
    const a12 = pullRequest(12, { repo: 'repo-a', source: 'a12', destination: 'main' });
    // repo-a #45 names PROJ-1 twice: the card draws an issue line per mention, as today, each with its list;
    // repo-b #45 lists repo-a #45 once all the same. PROJ-9 has no details
    const map = { 'repo-a/45': ['PROJ-1', 'PROJ-1'], 'repo-b/45': ['PROJ-1'], 'repo-a/12': ['PROJ-9'] };
    const html = renderRepositories([a45, b45, a12], map, oneIssue, 'site');
    assert.equal(count(rowHtml(html, 'repo-a/45'), 'class="related-pull-request-link"'), 2);
    assert.equal(count(rowHtml(html, 'repo-a/45'), 'data-related-key="repo-b/45"'), 2);
    assert.ok(rowHtml(html, 'repo-a/45').includes('<span class="related-pull-requests">(see <a href="https://bitbucket.org/ws/repo-b/pull-requests/45" target="_blank" class="related-pull-request-link" data-related-key="repo-b/45" aria-label="Pull request 45 of repo-b">45</a>)</span>'));
    assert.ok(rowHtml(html, 'repo-b/45').includes('data-related-key="repo-a/45"'));
    assert.equal(count(rowHtml(html, 'repo-b/45'), 'class="related-pull-request-link"'), 1);
    assert.ok(!rowHtml(html, 'repo-a/12').includes('related-pull-requests'));
});

test('renderRepositories draws the "see" lists from the related map it is given: app.js builds it once for the tree and the orphaned issues', () => {
    const a45 = pullRequest(45, { repo: 'repo-a', source: 'a45', destination: 'main' });
    const b45 = pullRequest(45, { repo: 'repo-b', source: 'b45', destination: 'main' });
    const map = { 'repo-a/45': ['PROJ-1'], 'repo-b/45': ['PROJ-1'] };
    const related = treeRelatedPullRequests([a45, b45], map);
    assert.equal(renderRepositories([a45, b45], map, oneIssue, 'site', { related }), renderRepositories([a45, b45], map, oneIssue, 'site'));
    assert.ok(!renderRepositories([a45, b45], map, oneIssue, 'site', { related: new Map() }).includes('related-pull-requests'));
});

test('an issue line keeps its priority icon and its link together, the related list after them: the line wraps only before the list', () => {
    // PROJ-1, High, on repo-one/1: a long status wraps the link's text beside its icon, as before 3.3.0
    assert.match(rowHtml(renderSample(), 'repo-one/1'), /<li><span class="jira-issue"><img src="https:\/\/jira\/high.svg"[^>]*class="jira-priority-icon"[^>]*><a href="[^"]*"[^>]*class="jira-issue-link">[^<]*<\/a><\/span><\/li>/);
    const a45 = pullRequest(45, { repo: 'repo-a', source: 'a45', destination: 'main' });
    const b45 = pullRequest(45, { repo: 'repo-b', source: 'b45', destination: 'main' });
    const html = renderRepositories([a45, b45], { 'repo-a/45': ['PROJ-1'], 'repo-b/45': ['PROJ-1'] }, oneIssue, 'site');
    assert.match(rowHtml(html, 'repo-b/45'), /<li><span class="jira-issue"><a href="[^"]*"[^>]*class="jira-issue-link">[^<]*<\/a><\/span><span class="related-pull-requests">\(see /);
});

test('renderRepositories escapes what the related links carry', () => {
    const hostile = pullRequest(7, { repo: 'r"<x>', source: 's7', destination: 'main' });
    hostile.links.html.href = 'https://bitbucket.org/"><script>';
    const plain = pullRequest(8, { repo: 'repo-a', source: 's8', destination: 'main' });
    const html = renderRepositories([hostile, plain], { 'r"<x>/7': ['PROJ-1'], 'repo-a/8': ['PROJ-1'] }, oneIssue, 'site');
    assert.ok(html.includes('href="https://bitbucket.org/&quot;&gt;&lt;script&gt;" target="_blank" class="related-pull-request-link" data-related-key="r&quot;&lt;x&gt;/7" aria-label="Pull request 7 of r&quot;&lt;x&gt;"'));
    assert.ok(!html.includes('<script>'));
});

// The popovers over a fake page: a row for each key of `rows` (its rendered
// title), a "see" link for each key of `related`, the timers mocked; `hover`
// moves the pointer onto a link and waits for the preview, `leave` off it
function popoverPage(t, { rows, related, isShown = () => true }) {
    const rowElements = Object.fromEntries(Object.entries(rows).map(([key, title]) => [key, node({ classes: ['pull-request'], dataset: { id: key } },
        node({ tag: 'a', classes: ['pull-request-link'], dataset: { renderedTitle: encodeURIComponent(title), renderedDescription: encodeURIComponent('<p>Description</p>') } }))]));
    const links = Object.fromEntries(related.map(key => [key, node({ tag: 'a', classes: ['related-pull-request-link'], dataset: { relatedKey: key } })]));
    const body = node({ tag: 'body' }, node({ id: 'main' }, ...Object.values(rowElements), ...Object.values(links)));
    const document = fakeDocument(body);
    const saved = { document: globalThis.document, window: globalThis.window, CSS: globalThis.CSS };
    Object.assign(globalThis, { document, window: { innerWidth: 1024, innerHeight: 768 }, CSS: { escape: value => value } });
    t.after(() => Object.assign(globalThis, saved));
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const revealed = [];
    initializePopovers({ isShown, reveal: row => revealed.push(row) });
    return {
        rows: rowElements,
        links,
        popover: body.children.at(-1),
        revealed,
        hover(link) {
            document.dispatch('mouseover', { target: link });
            t.mock.timers.tick(500);
        },
        leave: link => document.dispatch('mouseout', { target: link })
    };
}

test('a "see" number previews its pull request: repository and number, its title beside the scroll button while the filters show it, its description; the button reveals the row', t => {
    const page = popoverPage(t, { rows: { 'repo-a/12': '<p>Twelve</p>' }, related: ['repo-a/12'] });
    page.hover(page.links['repo-a/12']);
    const { popover } = page;
    assert.equal(popover.style.display, 'block');
    assert.equal(popover.className, 'pull-request-popover');
    assert.deepEqual(popover.children.map(child => child.className), ['pull-request-popover-repository', 'pull-request-popover-header', 'pull-request-popover-description']);
    const [repository, header, description] = popover.children;
    assert.equal(repository.textContent, 'repo-a · #12');
    assert.deepEqual(header.children.map(child => child.className), ['pull-request-popover-title', 'scroll-to-pull-request']);
    assert.equal(header.children[0].innerHTML, '<p>Twelve</p>');
    assert.equal(description.innerHTML, '<p>Description</p>');

    // A click on the icon of the button: the preview closes, the row is revealed
    popover.dispatch('click', { target: header.children[1].children[0] });
    assert.equal(popover.style.display, 'none');
    assert.equal(page.revealed.length, 1);
    assert.ok(page.revealed[0] === page.rows['repo-a/12']);
});

test('a "see" number previews without the scroll button the pull request the filters hide', t => {
    const page = popoverPage(t, { rows: { 'repo-a/12': '<p>Twelve</p>' }, related: ['repo-a/12'], isShown: () => false });
    page.hover(page.links['repo-a/12']);
    assert.equal(page.popover.style.display, 'block');
    assert.equal(page.popover.querySelector('.scroll-to-pull-request'), null);
    assert.equal(page.popover.querySelector('.pull-request-popover-title').innerHTML, '<p>Twelve</p>');
});

test('the scroll button names the repository of its pull request, as the "see" link does: two repositories share numbers', t => {
    const page = popoverPage(t, { rows: { 'repo-b/12': '<p>Twelve</p>' }, related: ['repo-b/12'] });
    page.hover(page.links['repo-b/12']);
    const button = page.popover.querySelector('.scroll-to-pull-request');
    assert.equal(button.getAttribute('aria-label'), 'Scroll to pull request 12 of repo-b');
    assert.equal(button.title, 'Scroll to pull request 12 of repo-b');
});

test('a "see" number whose pull request has no row closes the preview shown before, never leaving another pull request\'s', t => {
    const page = popoverPage(t, { rows: { 'repo-a/12': '<p>Twelve</p>' }, related: ['repo-a/12', 'repo-a/45'] });
    page.hover(page.links['repo-a/12']);
    assert.equal(page.popover.style.display, 'block');
    page.leave(page.links['repo-a/12']);
    page.hover(page.links['repo-a/45']);
    assert.equal(page.popover.style.display, 'none');
});

test('the "see" lists name only the pull requests the tree shows: a branch loop has no row to point at', () => {
    const root = pullRequest(1, { repo: 'repo-a', source: 'a1', destination: 'main' });
    const stackedOnRoot = pullRequest(4, { repo: 'repo-a', source: 'a4', destination: 'a1' });
    // x <- y <- x: no root branch reaches them
    const loopOne = pullRequest(2, { repo: 'repo-a', source: 'x', destination: 'y' });
    const loopTwo = pullRequest(3, { repo: 'repo-a', source: 'y', destination: 'x' });
    const map = { 'repo-a/1': ['PROJ-1'], 'repo-a/2': ['PROJ-1'], 'repo-a/3': ['PROJ-1'], 'repo-a/4': ['PROJ-1'] };
    const html = renderRepositories([root, stackedOnRoot, loopOne, loopTwo], map, oneIssue, 'site');
    assert.equal(count(html, 'class="pull-request '), 2);
    assert.ok(rowHtml(html, 'repo-a/1').includes('(see <a href="https://bitbucket.org/ws/repo-a/pull-requests/4"'));
    assert.equal(count(rowHtml(html, 'repo-a/1'), 'related-pull-request-link'), 1);
    assert.equal(count(rowHtml(html, 'repo-a/4'), 'related-pull-request-link'), 1);
});

test('renderRepositories marks a draft and counts its open tasks, nothing for a ready pull request without tasks (#119)', () => {
    const plain = renderSample();
    assert.equal(count(plain, 'class="draft-badge"'), 0);
    assert.equal(count(plain, 'task-badge"'), 0);
    const draft = { ...stacked, draft: true, task_count: 2 };
    const oneTask = { ...recent, task_count: 1 };
    const html = renderRepositories([draft, child, approved, oneTask], jiraIssuesMap, jiraIssuesDetails, 'site');
    assert.equal(count(html, 'class="draft-badge"'), 1);
    assert.match(html, /data-id="repo-one\/1"[^>]*>[\s\S]*?<\/a>\s*<span class="draft-badge"[^>]*>Draft<\/span>[\s\S]*?data-id="repo-one\/2"/); // after the title of PR 1
    assert.ok(html.includes('title="2 open tasks"'));
    assert.ok(html.includes('title="1 open task"'));
    assert.ok(html.includes('<i class="fas fa-tasks" role="img" aria-label="open tasks"></i>2'));
    // A draft without reviewers is the normal state of a draft: no warning (PR 1 has a linked issue and no reviewer)
    assert.ok(plain.includes('Pull request has no other participants'));
    assert.ok(!html.includes('Pull request has no other participants'));
    for (const taskCount of [0, null, undefined, 'x']) {
        assert.equal(count(renderRepositories([{ ...stacked, task_count: taskCount }], {}, [], 'site'), 'task-badge"'), 0, String(taskCount));
    }
});

test('renderRepositories shows a badge per risk level of the review comments, then the others, between the open tasks and the branch actions (#168)', () => {
    const reviewComments = { levels: [{ level: 'Error', circle: '🔴', count: 1 }, { level: 'Warning', circle: '🟡', count: 2 }], other: 4 };
    const badges = html => [...html.matchAll(/<span class="commit-badge review-comment-badge" role="img" aria-label="([^"]*)" title="([^"]*)">([^<]*(?:<span aria-hidden="true">[^<]*<\/span>)?)<\/span>/g)]
        .map(([, ...badge]) => badge);
    const render = counts => renderRepositories([{ ...stacked, task_count: 1, reviewComments: counts }], {}, [], 'site');
    const html = render(reviewComments);
    assert.deepEqual(badges(html), [
        ['1 Error comment', '1 Error comment', '1 <span aria-hidden="true">🔴</span>'],
        ['2 Warning comments', '2 Warning comments', '2 <span aria-hidden="true">🟡</span>'],
        ['4 other comments', '4 other comments', '4 Other']
    ]);
    const position = needle => html.indexOf(needle);
    assert.ok(position('task-badge"') < position('review-comment-badge') && html.lastIndexOf('review-comment-badge') < position('class="branch-actions"'));
    assert.deepEqual(badges(render({ levels: [], other: 1 })), [['1 other comment', '1 other comment', '1 Other']]);
    // Nothing to count, comments that could not be read, a response without them
    for (const counts of [{ levels: [], other: 0 }, null, undefined]) assert.equal(count(render(counts), 'review-comment-badge'), 0, JSON.stringify(counts));
    // The circle was written by whoever commented
    const hostile = render({ levels: [{ level: 'Error', circle: '<img src=x>', count: 1 }], other: 0 });
    assert.ok(hostile.includes('&lt;img src=x&gt;') && !hostile.includes('<img src=x>'));
});

test('renderRepositories writes what the popovers and the SYNC badges read back', () => {
    const html = renderSample();
    assert.ok(html.includes(`data-rendered-title="${encodeURIComponent('<p>PR 1</p>')}"`));
    assert.ok(html.includes(`data-rendered-description="${encodeURIComponent('No description provided.')}"`));
    assert.ok(html.includes('data-sync-key="repo-one/d1..s1"')); // the key of a SYNC statuses response (syncKey)
});

test('renderRepositories renders every pull request of the fixture projects once, deep stack included', () => {
    for (const [name, selection] of Object.entries(fixtureSelections)) {
        const data = generateSelectionData(selection);
        // Every phrase the fixture offers, so the checks below cover the link lines too
        const linkPhrases = issueLinkOptions([...data.jiraIssuesDetails, ...data.orphanedIssues]).map(option => option.value);
        const html = renderRepositories(data.pullRequests, data.jiraIssuesMap, data.jiraIssuesDetails, data.jiraSiteName, { linkPhrases });
        if (name === 'SECOLLAB') assert.ok(count(html, 'class="issue-link"') > 0);
        assert.equal(count(html, 'class="pull-request '), data.pullRequests.length, name);
        assert.equal(count(html, '<div class="repository">'), new Set(data.pullRequests.map(pr => pr.destination.repository.name)).size, name);
        // A children container per pull request stacked upon, within its own repository
        assert.equal(count(html, '<div class="children">'), data.pullRequests.filter(pr => pr.source.repository && data.pullRequests.some(other => other.destination.repository.name === pr.destination.repository.name && other.destination.branch.name === pr.source.branch.name)).length, name);
        assert.equal(count(html, 'tree-no-match'), 1, name);
        // Every icon is hidden from screen readers, or names what it shows (a review status) (#109)
        for (const [tag] of html.matchAll(/<i\b[^>]*>/g)) {
            assert.ok(tag.includes('aria-hidden="true"') || /role="img" aria-label="[^"]+"/.test(tag), `${name}: ${tag}`);
        }
        // The row of each pull request is keyed "repository/id", the key of its filter-index entry and of
        // its issues: the fixtures share ids between repositories, as Bitbucket does (#99)
        // One key per root branch, though repositories share branch names (#103)
        const rootBranchKeys = [...html.matchAll(/data-root-branch-key="([^"]*)"/g)].map(([, key]) => key);
        assert.equal(new Set(rootBranchKeys).size, count(html, 'class="root-branch"'), name);
        const rowKeys = [...html.matchAll(/class="pull-request [^"]*" data-id="([^"]*)"/g)].map(([, key]) => key);
        assert.equal(new Set(rowKeys).size, data.pullRequests.length, name);
        const { pullRequestsByKey } = buildFilterIndex(data);
        for (const key of rowKeys) {
            assert.equal(pullRequestsByKey.get(key).pullRequest, data.pullRequests.find(pr => `${pr.destination.repository.name}/${pr.id}` === key), key);
            assert.ok(Array.isArray(data.jiraIssuesMap[key]), key);
        }
    }
});

test('renderOrphanedIssues renders nothing without issues, otherwise a repository block with one row per issue', () => {
    assert.equal(renderOrphanedIssues([], 'site'), '');
    assert.equal(renderOrphanedIssues(undefined, 'site'), '');
    const now = Date.parse('2026-09-14T12:00:00.000Z');
    const html = renderOrphanedIssues([
        { key: 'PROJ-9', fields: { summary: 'Nine', status: { name: 'In Review' }, priority: { name: 'Low', iconUrl: 'https://jira/low.svg' }, updated: '2026-08-31T11:00:00.000+0000', assignee: { displayName: 'Jane', avatarUrls: { '24x24': 'https://avatars/jane-24.png', '48x48': 'https://avatars/jane-48.png' } } } }, // the offset as Jira writes it
        { key: 'PROJ-10', fields: { summary: 'Ten', status: { name: 'In Review' }, priority: null, updated: '2026-09-01T12:00:00.000Z', assignee: null } }
    ], 'site', { now });
    // A repository block: the tree's toggle, collapse-all and toggle-state code applies to it
    assert.equal(count(html, 'class="repository orphaned-issues"'), 1);
    assert.equal(count(html, 'onclick='), 0);
    assert.ok(html.includes('<button type="button" class="toggle-button" aria-expanded="true" aria-label="Toggle Jira issues in review without a pull request">'));
    assert.ok(html.includes('Jira issues in review without a pull request'));
    assert.match(html, /<div class="repo-pr-counter" title="2 issues">\s*2\s*<\/div>/);
    // One row per issue, keyed for the filter pass, with the in-review border
    assert.equal(count(html, 'class="orphaned-issue status-in-review"'), 2);
    assert.equal(count(html, 'tabindex="-1"'), 2); // focusable by the tree keys, outside the Tab order (#118)
    assert.ok(html.includes('data-issue-key="PROJ-9"') && html.includes('data-issue-key="PROJ-10"'));
    assert.equal(count(html, 'class="pull-request '), 0); // never a .pull-request: the tree pass must not see the rows
    assert.equal(count(html, 'class="pull-request"'), 0);
    assert.equal(count(html, 'class="jira-priority-icon"'), 1);
    assert.ok(html.includes('href="https://site.atlassian.net/browse/PROJ-10"'));
    assert.ok(html.includes('data-issue-summary="Ten"')); // the popover attributes of the tree's issue links
    assert.equal(count(html, 'class="jira-issue-link"'), 2);
    assert.ok(html.includes('<span class="orphaned-issue-summary">Nine</span>'));
    assert.ok(html.includes('src="https://avatars/jane-24.png"') && html.includes('title="Assignee: Jane"'));
    assert.equal(count(html, '<span class="orphaned-issue-unassigned">Unassigned</span>'), 1);
    assert.ok(html.includes('title="Last updated">2026-08-31</span>'));
    assert.equal(count(html, 'Status:'), 0); // every issue here is in review: the header says it
    // PROJ-9 was updated 14 days ago: stale; PROJ-10 13 days ago: not yet
    assert.equal(count(html, 'class="warnings"'), 1);
    assert.ok(html.includes('No update for 14 days'));
});

test('renderOrphanedIssues falls back to the 48x48 avatar and never marks an issue without an update date', () => {
    const now = Date.parse('2026-09-14T12:00:00.000Z');
    const html = renderOrphanedIssues([
        { key: 'PROJ-11', fields: { summary: 'Eleven', priority: null, assignee: { displayName: 'Bob', avatarUrls: { '48x48': 'https://avatars/bob-48.png' } } } },
        { key: 'PROJ-12', fields: { summary: 'Twelve', priority: null, assignee: { displayName: 'Ann', avatarUrls: {} } } },
        { key: 'PROJ-13', fields: { summary: 'Thirteen', priority: null, assignee: { avatarUrls: { '48x48': 'https://avatars/x.png' } } } }
    ], 'site', { now });
    assert.ok(html.includes('src="https://avatars/bob-48.png"'));
    assert.equal(count(html, 'class="warnings"'), 0);
    assert.ok(html.includes('title="Last updated"></span>'));
    // Ann has a displayName but no avatar URL: a disc named like the image, never an empty <img src="">
    assert.match(html, /data-author="Ann" title="Assignee: Ann">\s*<span class="avatar-placeholder" role="img" aria-label="Ann"><\/span>/);
    assert.equal(count(html, '<img'), 1); // only Bob has an avatar url; no priority icons here either
    // An assignee without a displayName is treated as unassigned
    assert.equal(count(html, '<span class="orphaned-issue-unassigned">Unassigned</span>'), 1);
});

test('renderOrphanedIssues draws the Jira approvers like the reviewers of a pull request: approved first, then pending (#146)', () => {
    const user = (name, avatarUrls = { '24x24': `https://avatars/${name}-24.png` }) => ({ accountId: `${name}-id`, displayName: name, avatarUrls });
    const [ann, cleo, dan] = [user('Ann'), user('Cleo', { '48x48': 'https://avatars/cleo-48.png' }), user('Dan', {})];
    const html = renderOrphanedIssues([
        { key: 'PROJ-41', fields: { summary: 'Docs', priority: null, assignee: null, approvers: [ann, cleo, user('Rovo Dev'), { accountId: 'x' }], approvedBy: [cleo, dan] } },
        { key: 'PROJ-42', fields: { summary: 'From an older server', priority: null, assignee: null } }
    ], 'site', { now: Date.parse('2026-09-14T12:00:00.000Z') });
    const statuses = [...html.matchAll(/data-author="([^"]*)" data-review-status="([^"]*)"/g)].map(match => `${match[1]}:${match[2]}`);
    // Cleo approved, Dan approved without being an approver, Ann has not; Rovo Dev and a nameless user are left out
    assert.deepEqual(statuses, ['Cleo:approved', 'Dan:approved', 'Ann:toReview']);
    assert.ok(html.includes('aria-label="approved"') && html.includes('aria-label="not reviewed yet"')); // named for screen readers
    assert.ok(html.includes('src="https://avatars/Ann-24.png"') && html.includes('src="https://avatars/cleo-48.png"'));
    assert.equal(count(html, '<img'), 2); // Dan has no avatar: never an empty <img src="">,
    // a disc of the same size that names him, so the status icon keeps its corner
    assert.match(html, /data-author="Dan" data-review-status="approved" title="Dan">\s*<span class="avatar-placeholder" role="img" aria-label="Dan"><\/span>/);
    assert.equal(count(html, 'data-review-status='), 3); // the issue without approval fields shows none
});

test('renderOrphanedIssues and the filter index count the same approvals (#146)', () => {
    // Ann approved under an entry without a name: the row shows her approved, the index has her as a reviewer, not pending
    const issue = { key: 'PROJ-44', fields: { summary: 'Docs', priority: null, assignee: null, approvers: [{ accountId: 'a', displayName: 'Ann' }], approvedBy: [{ accountId: 'a' }] } };
    const html = renderOrphanedIssues([issue], 'site', { now: Date.parse('2026-09-14T12:00:00.000Z') });
    assert.deepEqual([...html.matchAll(/data-author="([^"]*)" data-review-status="([^"]*)"/g)].map(match => `${match[1]}:${match[2]}`), ['Ann:approved']);
    const entry = buildFilterIndex({ orphanedIssues: [issue] }).orphanedIssuesByKey.get('PROJ-44');
    assert.deepEqual([[...entry.reviewers], [...entry.pendingReviewers]], [['Ann'], []]);
    // Null fields draw nothing and break nothing
    assert.equal(count(renderOrphanedIssues([{ key: 'PROJ-45', fields: { summary: 'x', priority: null, assignee: null, approvers: null, approvedBy: null } }], 'site'), 'data-review-status='), 0);
});

test('renderOrphanedIssues escapes the names and avatar URLs of the approvers', () => {
    const html = renderOrphanedIssues([
        { key: 'PROJ-43', fields: { summary: 'Docs', priority: null, assignee: null, approvers: [{ accountId: 'a', displayName: 'Ann <"&">', avatarUrls: { '24x24': 'https://avatars/ann.png?a="1"' } }], approvedBy: [] } }
    ], 'site', { now: Date.parse('2026-09-14T12:00:00.000Z') });
    assert.ok(!html.includes('Ann <'));
    assert.ok(html.includes('data-author="Ann &lt;&quot;&amp;&quot;&gt;" data-review-status="toReview" title="Ann &lt;&quot;&amp;&quot;&gt;"'));
    assert.ok(html.includes('src="https://avatars/ann.png?a=&quot;1&quot;" alt="Ann &lt;&quot;&amp;&quot;&gt;"'));
});

test('renderOrphanedIssues counts one issue in the singular', () => {
    const html = renderOrphanedIssues([
        { key: 'PROJ-14', fields: { summary: 'Fourteen', priority: null, assignee: null } }
    ], 'site', { now: Date.parse('2026-09-14T12:00:00.000Z') });
    assert.ok(html.includes('title="1 issue"'));
});

test('renderParticipant gives each status its icon, and an unknown status no icon and a console line', () => {
    const icon = html => html.match(/<i class="fas (\S*) icon"/)[1];
    const label = html => html.match(/<i [^>]*aria-label="([^"]*)"/)?.[1];
    assert.equal(label(renderParticipant(jane, 'approved')), 'approved'); // the status is named for screen readers (#109)
    assert.equal(label(renderParticipant(jane, 'requestedChanges')), 'requested changes');
    assert.equal(icon(renderParticipant(jane, 'approved')), 'fa-check-circle');
    assert.equal(icon(renderParticipant(jane, 'requestedChanges')), 'fa-times-circle');
    assert.equal(icon(renderParticipant(jane, 'toReview')), 'fa-question-circle');
    assert.equal(icon(renderParticipant(jane, 'author')), 'fa-user');
    const log = mock.method(console, 'log', () => {});
    try {
        const html = renderParticipant(jane, 'unknown');
        assert.equal(icon(html), '');
        assert.ok(html.includes('aria-hidden="true"'), 'an empty icon is hidden');
        assert.ok(html.includes('data-review-status="unknown"'));
        assert.ok(html.includes('src="https://avatars/jane.png"'));
        assert.deepEqual(log.mock.calls.map(call => call.arguments), [["Jane participant's status is invalid: unknown"]]);
    } finally {
        log.mock.restore();
    }
});

test('renderParticipant names the person in the tooltip of the avatar and its status icon, with or without an avatar URL', () => {
    // On the container, so hovering the corner icon names the person too; an <img> alt shows no tooltip
    for (const status of ['author', 'approved', 'requestedChanges', 'toReview']) {
        assert.match(renderParticipant(jane, status), /<span class="image-container" [^>]*title="Jane">\s*<img src="https:\/\/avatars\/jane.png" alt="Jane">/);
    }
    const html = renderParticipant({ display_name: 'Dan', links: {} }, 'toReview');
    assert.match(html, /title="Dan">\s*<span class="avatar-placeholder" role="img" aria-label="Dan"><\/span>/);
    assert.equal(count(html, 'title='), 1);
});

test('escapeHtml escapes the five HTML characters and turns null and undefined into an empty string', () => {
    assert.equal(escapeHtml('a & b <c> "d" \'e\''), 'a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;');
    assert.equal(escapeHtml('plain text'), 'plain text');
    assert.equal(escapeHtml(42), '42');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
});

// A user with Jira or Bitbucket write access can put any character into a
// summary, a title, a name or a branch: none of them may end an attribute or
// open a tag in the rendered tree
test('renderRepositories escapes every Bitbucket and Jira text it interpolates', () => {
    const hostile = { ...jane, display_name: 'Eve "><img src=x onerror=alert(1)>', links: { avatar: { href: 'https://avatars/eve.png?a=1&b="2"' } } };
    const pr = pullRequest(7, { repo: 'repo<"&>', source: 'feat/<b>x</b>', destination: 'main"><i>', participants: [{ user: hostile, approved: true, state: 'approved' }] });
    pr.title = 'Title <script>alert("x")</script> & co';
    pr.links.html.href = 'https://bitbucket.org/ws/repo/pull-requests/7?x="y"';
    pr.created_on = '<b>2026';
    const details = [
        { key: 'PROJ-7', fields: { summary: 'Summary "><b>bold</b> & more', status: { name: 'In <Review>' }, priority: { name: 'High "priority"', iconUrl: 'https://jira/high.svg?a="b"' } } }
    ];
    const html = renderRepositories([pr], { 'repo<"&>/7': ['PROJ-7'] }, details, 'site');
    for (const raw of ['<script>', '<img src=x', '<b>bold</b>', '<i>', 'repo<"&>']) {
        assert.ok(!html.includes(raw), `raw ${raw} found in the rendered tree`);
    }
    assert.ok(html.includes('<h2 class="repository-name">repo&lt;&quot;&amp;&gt;</h2>'));
    assert.ok(html.includes('data-id="repo&lt;&quot;&amp;&gt;/7"')); // the key of the row, repository/id (#99)
    assert.ok(html.includes('main&quot;&gt;&lt;i&gt;'));
    assert.ok(html.includes('Title &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co'));
    assert.ok(html.includes('href="https://bitbucket.org/ws/repo/pull-requests/7?x=&quot;y&quot;"'));
    assert.ok(html.includes('<span class="created-date">&lt;b&gt;2026</span>'));
    assert.ok(html.includes('data-issue-summary="Summary &quot;&gt;&lt;b&gt;bold&lt;/b&gt; &amp; more"'));
    assert.ok(html.includes('PROJ-7 (In &lt;Review&gt;)'));
    assert.ok(html.includes('alt="High &quot;priority&quot;" class="jira-priority-icon" title="High &quot;priority&quot;"'));
    assert.ok(html.includes('src="https://jira/high.svg?a=&quot;b&quot;"'));
    assert.ok(html.includes('data-author="Eve &quot;&gt;&lt;img src=x onerror=alert(1)&gt;" data-review-status="approved" title="Eve &quot;&gt;&lt;img src=x onerror=alert(1)&gt;"'));
    assert.ok(html.includes('alt="Eve &quot;&gt;&lt;img src=x onerror=alert(1)&gt;"'));
    assert.ok(html.includes('src="https://avatars/eve.png?a=1&amp;b=&quot;2&quot;"'));
    // The branch URL keeps its own encoding of the branch name, then is escaped like any attribute
    assert.ok(html.includes(`href="${escapeHtml('https://bitbucket.org/ws/repo<"&>/branch/' + encodeURIComponent('main"><i>'))}"`));
});

test('renderOrphanedIssues escapes the summary, the names and the URLs of an issue', () => {
    const html = renderOrphanedIssues([
        { key: 'PROJ-<1>', fields: { summary: 'Summary "><script>x</script>', priority: { name: 'P "1"', iconUrl: 'https://jira/p1.svg?q="1"' }, updated: '2026-09-13T11:00:00.000+0000', assignee: { displayName: 'Ann <"&">', avatarUrls: { '24x24': 'https://avatars/ann.png?a="1"' } } } }
    ], 'site', { now: Date.parse('2026-09-14T12:00:00.000Z') });
    assert.ok(!html.includes('<script>') && !html.includes('Ann <') && !html.includes('PROJ-<1>'));
    assert.ok(html.includes('data-issue-key="PROJ-&lt;1&gt;"'));
    assert.ok(html.includes('href="https://site.atlassian.net/browse/PROJ-&lt;1&gt;"'));
    assert.ok(html.includes('data-issue-summary="Summary &quot;&gt;&lt;script&gt;x&lt;/script&gt;"'));
    assert.ok(html.includes('<span class="orphaned-issue-summary">Summary &quot;&gt;&lt;script&gt;x&lt;/script&gt;</span>'));
    assert.ok(html.includes('data-author="Ann &lt;&quot;&amp;&quot;&gt;" title="Assignee: Ann &lt;&quot;&amp;&quot;&gt;"'));
    assert.ok(html.includes('src="https://avatars/ann.png?a=&quot;1&quot;" alt="Ann &lt;&quot;&amp;&quot;&gt;"'));
    assert.ok(html.includes('alt="P &quot;1&quot;" class="jira-priority-icon" title="P &quot;1&quot;"'));
});

// The toggle buttons: real buttons with a name and a state, so the keyboard
// reaches them and a screen reader knows what they open; none carries a
// handler, the click listener app.js installs on the pane toggles the block a
// click lands on
test('renderRepositories gives every collapsible block a named toggle button that says it is expanded', () => {
    const html = renderSample();
    assert.ok(html.includes('<button type="button" class="toggle-button" aria-expanded="true" aria-label="Toggle repo-one">'));
    assert.ok(html.includes('<button type="button" class="toggle-button" aria-expanded="true" aria-label="Toggle repo-two">'));
    assert.ok(html.includes('<button type="button" class="toggle-button" aria-expanded="true" aria-label="Toggle main">'));
    assert.ok(html.includes('<button type="button" class="toggle-button" aria-expanded="true" aria-label="Toggle develop">'));
    assert.equal(count(html, '<button type="button" class="toggle-button" aria-expanded="true" aria-label="Toggle the stacked pull requests">'), 1); // PR 1 only
    assert.equal(count(html, '<button'), 5 + 2 * pullRequests.length); // the toggles, then two copy buttons per pull request
    assert.equal(count(html, 'class="toggle-button"'), 5);
    assert.equal(count(html, 'aria-expanded="true"'), 5);
    assert.equal(count(html, '<i class="fas fa-chevron-down" aria-hidden="true"></i>'), 5);
    // A hostile name stays inside the label
    const hostile = renderRepositories([pullRequest(8, { repo: 'r"><b>', source: 'x', destination: 'y"z' })], {}, [], 'site');
    assert.ok(hostile.includes('aria-label="Toggle r&quot;&gt;&lt;b&gt;"') && hostile.includes('aria-label="Toggle y&quot;z"'));
    assert.ok(hostile.includes('data-root-branch-key="r&quot;&gt;&lt;b&gt;:y&quot;z"'));
});

// The copy buttons of the command line (the default setup): one copying the source branch name, one the command
// switching to it, at the end of the participants line, after the open tasks;
// what they copy is in data-copy, the click listener of the pane copies it
// (copy-branch.js)
test('renderRepositories gives each pull request a button copying its branch name and one copying the command fetching and switching to it, after the open tasks', () => {
    const html = renderSample();
    assert.ok(html.includes('<button type="button" class="copy-button copy-branch" data-copy="feat-a" title="Copy: feat-a" aria-label="Copy the branch name feat-a">'));
    const command = escapeHtml("git fetch origin 'feat-a'; git switch 'feat-a'; git pull --ff-only --no-rebase");
    assert.ok(html.includes(`<button type="button" class="copy-button copy-switch" data-copy="${command}" title="Copy: ${command}" aria-label="Copy ${command}">`));
    for (const branch of ['feat-b', 'feat-c1', 'feat-c2']) {
        assert.ok(html.includes(`data-copy="${branch}"`) && html.includes(`data-copy="${escapeHtml(`git fetch origin '${branch}'; git switch '${branch}'; git pull --ff-only --no-rebase`)}"`), branch);
    }
    assert.equal(count(html, 'class="copy-button copy-branch"'), pullRequests.length);
    assert.equal(count(html, 'class="copy-button copy-switch"'), pullRequests.length);
    // Last on the participants line, after the open tasks when there are some; nothing in the header
    assert.match(html, /data-id="repo-one\/1"[^>]*>[\s\S]*?<\/a>\s*<\/div>\s*<\/div>\s*<div class="pull-request-issues">[\s\S]*?<div class="participants">[\s\S]*?<span class="branch-actions">\s*<button type="button" class="copy-button copy-branch"[\s\S]*?<\/span>\s*<\/div>/);
    const withTasks = renderRepositories([{ ...stacked, draft: true, task_count: 2 }], {}, [], 'site');
    assert.match(withTasks, /<span class="draft-badge"[^>]*>Draft<\/span>\s*<\/div>/);
    assert.match(withTasks, /aria-label="open tasks"><\/i>2\s*<\/span>\s*<span class="branch-actions">/);
    // Each draws its icon, the copied and the failed icons, the class of the button choosing the one shown
    assert.equal(count(html, '<i class="fas fa-copy copy-icon" aria-hidden="true"></i>'), pullRequests.length);
    assert.equal(count(html, '<i class="fas fa-terminal copy-icon" aria-hidden="true"></i>'), pullRequests.length);
    assert.equal(count(html, '<i class="fas fa-check copied-icon" aria-hidden="true"></i>'), 2 * pullRequests.length);
    assert.equal(count(html, '<i class="fas fa-times copy-failed-icon" aria-hidden="true"></i>'), 2 * pullRequests.length);
    assert.ok(!html.includes('sourcetree-link'));
});

// The Sourcetree link: Bitbucket's own "Check out in SourceTree" (copy-branch.js),
// after the branch name button; the browser hands it to Sourcetree, the page stays
test('with Sourcetree, renderRepositories gives each pull request a link checking its branch out in it, after the branch name button', () => {
    const setup = { git: 'sourcetree' };
    const html = renderSample({ setup });
    assert.ok(html.includes('<a class="sourcetree-link" href="sourcetree://checkoutRef?ref=refs%2Fheads%2Ffeat-a&amp;cloneUrl=https%3A%2F%2Fbitbucket.org%2Fws%2Frepo-one.git&amp;type=bitbucket" title="Check out in Sourcetree" aria-label="Check out feat-a in Sourcetree">'));
    assert.equal(count(html, 'class="sourcetree-link"'), pullRequests.length);
    assert.equal(count(html, '<i class="fab fa-sourcetree" aria-hidden="true"></i>'), pullRequests.length);
    assert.match(html, /class="copy-button copy-branch"[^>]*>[\s\S]*?<\/button>\s*<a class="sourcetree-link"[^>]*>\s*<i class="fab fa-sourcetree" aria-hidden="true"><\/i>\s*<\/a>\s*<\/span>\s*<\/div>/);
    assert.ok(!/<a class="sourcetree-link"[^>]*target=/.test(html));
    const { full_name, ...withoutFullName } = stacked.source.repository;
    const noFullName = renderRepositories([{ ...stacked, source: { ...stacked.source, repository: withoutFullName } }], {}, [], 'site', { setup });
    assert.ok(noFullName.includes('copy-branch') && !noFullName.includes('sourcetree-link'));
});

test('the root-branch headers and the orphaned issues have no copy button', () => {
    const html = renderSample();
    const headers = Array.from(html.matchAll(/<div class="root-branch-header"[\s\S]*?<\/h3>/g), ([header]) => header);
    assert.equal(headers.length, 2); // main of repo-one, develop of repo-two
    assert.ok(headers.every(header => !header.includes('copy-button') && !header.includes('sourcetree-link')));
    const orphaned = renderOrphanedIssues([{ key: 'PROJ-9', fields: { summary: 'Alone', status: { name: 'In Review' } } }], 'site');
    assert.ok(orphaned.includes('PROJ-9') && !orphaned.includes('copy-button') && !orphaned.includes('sourcetree-link'));
});

test('a hostile branch name is escaped in every attribute of the copy buttons or the Sourcetree link, and quoted in the command', () => {
    for (const name of ['a><img/src=x/onerror=alert(1)>', 'a;b`c&d<e>']) {
        const html = renderRepositories([pullRequest(9, { source: name, destination: 'main' })], {}, [], 'site');
        assert.ok(!html.includes('<img/src'), name);
        assert.ok(html.includes(`data-copy="${escapeHtml(name)}" title="Copy: ${escapeHtml(name)}" aria-label="Copy the branch name ${escapeHtml(name)}"`), name);
        const command = switchCommand(name);
        assert.ok(html.includes(`data-copy="${escapeHtml(command)}" title="Copy: ${escapeHtml(command)}" aria-label="Copy ${escapeHtml(command)}"`), name);
        const sourcetree = renderRepositories([pullRequest(9, { source: name, destination: 'main' })], {}, [], 'site', { setup: { git: 'sourcetree' } });
        assert.ok(!sourcetree.includes('<img/src'), name);
        assert.ok(sourcetree.includes(`href="${escapeHtml(sourcetreeUrl(name, 'ws/repo-one'))}" title="Check out in Sourcetree" aria-label="Check out ${escapeHtml(name)} in Sourcetree"`), name);
    }
    assert.equal(switchCommand('a;b`c&d<e>'), "git fetch origin 'a;b`c&d<e>'; git switch 'a;b`c&d<e>'; git pull --ff-only --no-rebase");
});

// A name no quoting keeps the same in every shell gets no command
// (copy-branch.js): its name stays, and with Sourcetree its link
test('a branch name holding a quote has no command button: its name, and with Sourcetree its link', () => {
    for (const git of ['cli', 'sourcetree']) {
        for (const name of ['a"><img/src=x/onerror=alert(1)>', "it's", 'x’;calc;’']) {
            const html = renderRepositories([pullRequest(9, { source: name, destination: 'main' })], {}, [], 'site', { setup: { git } });
            assert.ok(!html.includes('<img/src'), name);
            assert.equal(count(html, 'class="copy-button copy-branch"'), 1, name);
            assert.equal(count(html, 'copy-switch'), 0, name);
            assert.equal(count(html, 'class="sourcetree-link"'), git === 'sourcetree' ? 1 : 0, name);
        }
    }
});

test('the row shows the shortcuts of the setup: the command or the Sourcetree link, never both, the branch name always (#171)', () => {
    const actions = (setup, overrides = {}) => {
        const html = renderRepositories([{ ...pullRequest(9, { source: 'feat-a', destination: 'main' }), ...overrides }], {}, [], 'site', { setup });
        return ['copy-branch', 'copy-switch', 'sourcetree-link'].filter(name => html.includes(name));
    };
    assert.deepEqual(actions({ git: 'cli' }), ['copy-branch', 'copy-switch']);
    assert.deepEqual(actions({ git: 'sourcetree' }), ['copy-branch', 'sourcetree-link']);
    assert.deepEqual(actions(undefined), ['copy-branch', 'copy-switch']);
    // A name no quoting carries has no command, but its link; a repository without its full name has no link, but its command
    const links = { html: { href: 'https://bitbucket.org/ws/repo-one' } };
    const quoted = { source: { branch: { name: "it's" }, repository: { name: 'repo-one', full_name: 'ws/repo-one', links } } };
    assert.deepEqual([actions({ git: 'cli' }, quoted), actions({ git: 'sourcetree' }, quoted)], [['copy-branch'], ['copy-branch', 'sourcetree-link']]);
    const noFullName = { source: { branch: { name: 'feat-a' }, repository: { name: 'repo-one', links } } };
    assert.deepEqual([actions({ git: 'cli' }, noFullName), actions({ git: 'sourcetree' }, noFullName)], [['copy-branch', 'copy-switch'], ['copy-branch']]);
});

// A deleted fork, as Bitbucket answers it: the branch name alone is left of the source (#173)
const fromDeletedFork = (id, { commit = null, ...options }) => {
    const pr = pullRequest(id, { ahead: null, ...options });
    return { ...pr, source: { branch: pr.source.branch, commit, repository: null } };
};

test('a pull request from a deleted fork is shown under its destination repository, its branch named like the root one included, the others unaffected (#173)', () => {
    const fork = fromDeletedFork(5, { source: 'main', destination: 'main', updated: '2026-09-09T10:00:00.000Z' });
    const html = renderRepositories([stacked, child, fork], {}, [], 'site');
    assert.equal(count(html, '<div class="repository">'), 1);
    assert.deepEqual(Object.keys(pullRequestClasses(html)), ['repo-one/5', 'repo-one/1', 'repo-one/2']);
    assert.deepEqual([...html.matchAll(/data-root-branch-key="([^"]*)"/g)].map(([, key]) => key), ['repo-one:main']);
    assert.ok(html.includes('<a href="https://bitbucket.org/ws/repo-one/branch/main" target="_blank" class="root-branch-link">'));
    assert.ok(html.includes('title="3 total pull requests (including all descendants)"'));
    assert.equal(count(html, '<div class="children">'), 1); // PR 2 on PR 1, nothing on the fork's
    // Alone in its repository
    const alone = renderRepositories([fork], {}, [], 'site');
    assert.ok(alone.includes('<h2 class="repository-name">repo-one</h2>') && alone.includes('data-id="repo-one/5"'));
});

test('nothing is stacked on the branch of a deleted fork: the repository\'s own branch of that name is a root branch (#173)', () => {
    const fork = fromDeletedFork(5, { source: 'feat-x', destination: 'main' });
    const other = pullRequest(6, { source: 'feat-y', destination: 'feat-x' });
    assert.deepEqual(findRootBranches([fork, other]), ['main', 'feat-x']);
    const byDestination = pullRequestsByDestination([fork, other]);
    assert.equal(calculateDescendants(fork, byDestination), 0);
    assert.equal(calculateTotalPullRequests([fork], byDestination), 1);
    const html = renderRepositories([fork, other], {}, [], 'site');
    assert.equal(count(html, 'class="pull-request '), 2);
    assert.equal(count(html, '<div class="children">'), 0);
    const related = treeRelatedPullRequests([fork, other], { 'repo-one/5': ['PROJ-1'], 'repo-one/6': ['PROJ-1'] });
    assert.deepEqual(related.get('PROJ-1').map(({ key }) => key), ['repo-one/5', 'repo-one/6']);
    // A branch loop the fork's branch is named like stays out of the tree, as without the fork
    const loop = [other, pullRequest(7, { source: 'feat-x', destination: 'feat-y' })];
    assert.deepEqual(pullRequestsInTree([fork, ...loop]).map(({ id }) => id), [5]);
    assert.deepEqual(Object.keys(pullRequestClasses(renderRepositories([fork, ...loop], {}, [], 'site'))), ['repo-one/5']);
});

test('the row of a deleted fork has no commit count, no SYNC badge, no command and no Sourcetree link: its branch name to copy (#173)', () => {
    const parts = ['commit-badge', 'conflicts-counter', 'copy-switch', 'sourcetree-link', 'copy-branch'];
    for (const git of ['cli', 'sourcetree']) {
        for (const commit of [null, { hash: 's5' }]) {
            const html = renderRepositories([fromDeletedFork(5, { source: 'feat-x', destination: 'main', commit })], {}, [], 'site', { setup: { git } });
            assert.deepEqual(parts.filter(part => html.includes(part)), ['copy-branch'], `${git} ${JSON.stringify(commit)}`);
            assert.ok(!html.includes('undefined'));
        }
    }
    // A live repository without its commit keeps its place, its counter ("!") and its command
    const noCommit = renderRepositories([{ ...stacked, source: { ...stacked.source, commit: null } }], {}, [], 'site');
    assert.ok(noCommit.includes('data-sync-key="repo-one/d1..undefined"') && noCommit.includes('copy-switch'));
});

const claudeSetup = { ...defaultSetup, claude: 'cli', prompt: 'Review `{branch}`,\nthen {pullRequest}', clonesFolder: '/dev' };

test('with Claude, each pull request has one icon opening it there, after its branch actions, the prompt in the tooltip only (#172, rulings 6, 14)', () => {
    const html = renderSample({ setup: claudeSetup });
    const prompt = 'Review `feat-a`,\nthen 1';
    assert.ok(html.includes(`<a class="claude-link" href="claude-cli://open?cwd=%2Fdev%2Frepo-one&amp;q=${encodeURIComponent(prompt)}" title="Open in Claude Code: ${escapeHtml(prompt)}" aria-label="Open pull request 1 in Claude Code">`));
    assert.equal(count(html, 'class="claude-link"'), pullRequests.length);
    assert.equal(count(html, '<i class="fas fa-asterisk" aria-hidden="true"></i>'), pullRequests.length);
    assert.match(html, /class="copy-button copy-switch"[^>]*>[\s\S]*?<\/button>\s*<a class="claude-link"[^>]*>\s*<i class="fas fa-asterisk" aria-hidden="true"><\/i>\s*<\/a>\s*<\/span>\s*<\/div>/);
    const desktop = renderSample({ setup: { ...claudeSetup, claude: 'desktop', git: 'sourcetree' } });
    assert.ok(desktop.includes('href="claude://code/new?folder=%2Fdev%2Frepo-one&amp;q='));
    assert.ok(desktop.includes('title="Open in Claude Desktop: ') && desktop.includes('aria-label="Open pull request 1 in Claude Desktop"'));
    assert.match(desktop, /class="sourcetree-link"[^>]*>[\s\S]*?<\/a>\s*<a class="claude-link"/);
    assert.ok(!renderSample().includes('claude-link'));
});

test('the row without a Claude icon keeps its other actions: an unusual branch name, a repository without a clone, a fork, a deleted fork (#172)', () => {
    const parts = pr => {
        const html = renderRepositories([pr], {}, [], 'site', { setup: { ...claudeSetup, clonesFolder: '', clonePaths: { 'repo-one': '/dev/one' } } });
        return ['copy-branch', 'copy-switch', 'claude-link'].filter(name => html.includes(name));
    };
    const own = pullRequest(9, { source: 'feat-a', destination: 'main' });
    assert.deepEqual(parts(own), ['copy-branch', 'copy-switch', 'claude-link']);
    assert.deepEqual(parts(pullRequest(9, { source: 'a;b', destination: 'main' })), ['copy-branch', 'copy-switch']);
    assert.deepEqual(parts(pullRequest(9, { repo: 'repo-two', source: 'feat-a', destination: 'main' })), ['copy-branch', 'copy-switch']);
    const fork = { ...own, source: { ...own.source, repository: { ...own.source.repository, full_name: 'someone/repo-one' } } };
    assert.deepEqual(parts(fork), ['copy-branch', 'copy-switch']);
    assert.deepEqual(parts(fromDeletedFork(9, { source: 'feat-a', destination: 'main' })), ['copy-branch']);
});

// The behind badge of each pull request, by id: 'link', 'badge', or undefined without one
const behindBadges = html => Object.fromEntries(html.split('data-id="').slice(1).map(row =>
    [row.slice(0, row.indexOf('"')), { a: 'link', span: 'badge' }[row.match(/<(a|span) class="commit-badge commit-badge-behind"/)?.[1]]]));

test('with Claude, the behind badge opens the sync of the stack up to its pull request', () => {
    const html = renderSample({ setup: claudeSetup });
    assert.ok(html.includes(`<a class="commit-badge commit-badge-behind" href="claude-cli://open?cwd=%2Fdev%2Frepo-one&amp;q=${encodeURIComponent('/ai-skills:sync-prs up to and including 1')}" title="Number of commits behind destination branch. Open in Claude Code: /ai-skills:sync-prs up to and including 1" aria-label="-3 commits: sync the pull requests up to 1 in Claude Code">`));
    assert.ok(html.includes('aria-label="at least -100 commits: sync the pull requests up to 3 in Claude Code"'));
    assert.deepEqual(behindBadges(html), { 'repo-one/1': 'link', 'repo-one/2': undefined, 'repo-two/4': undefined, 'repo-two/3': 'link' });
    // Without a Claude or a clone, the badge as it always was
    for (const setup of [defaultSetup, { ...claudeSetup, clonesFolder: '' }]) {
        assert.ok(renderSample({ setup }).includes('<span class="commit-badge commit-badge-behind" title="Number of commits behind destination branch">'));
    }
});

test('a behind badge at 0 is a link only when a pull request under it in its stack is behind', () => {
    // main <- 1 (0) <- 2 (4) <- 3 (0) <- 4 (0), and 5 (0) beside 2: nothing under it is behind
    const stack = [['a', 'main', 0], ['b', 'a', 4], ['c', 'b', 0], ['d', 'c', 0], ['e', 'a', 0]]
        .map(([source, destination, behind], index) => pullRequest(index + 1, { source, destination, behind }));
    const html = renderRepositories(stack, {}, [], 'site', { setup: claudeSetup });
    assert.deepEqual(behindBadges(html), { 'repo-one/1': 'badge', 'repo-one/2': 'link', 'repo-one/3': 'link', 'repo-one/4': 'link', 'repo-one/5': 'badge' });
});

test('the prompt and the clone of the setup are escaped in the Claude link (#172)', () => {
    const setup = { ...claudeSetup, prompt: '"><img src=x onerror=alert(1)> {branch}', clonesFolder: '/a"><img src=x>' };
    const html = renderSample({ setup });
    assert.ok(!html.includes('<img src=x'));
    assert.ok(html.includes(`title="Open in Claude Code: ${escapeHtml('"><img src=x onerror=alert(1)> feat-a')}"`));
});

const linkTo = (direction, phrase, key, summary, status, type = 'Blocks') => ({ type, direction, phrase, key, summary, status });
const inProgress = { name: 'In Progress', statusCategory: { key: 'indeterminate' } };
const done = { name: 'Done', statusCategory: { key: 'done' } };

test('renderRepositories lists the links of the ticked phrases under their issue, inward first, done ones never, nothing by default', () => {
    const details = [{ key: 'PROJ-1', fields: { summary: 'First', status: { name: 'In Review' }, priority: null, issueLinks: [
        linkTo('outward', 'blocks', 'PROJ-130', 'Mail', inProgress),
        linkTo('inward', 'is blocked by', 'PROJ-98', 'Renderer', inProgress),
        linkTo('inward', 'is blocked by', 'PROJ-97', 'Old', done),
        linkTo('outward', 'relates to', 'PROJ-7', 'Fonts', null, 'Relates')
    ] } }];
    const pr = pullRequest(1, { source: 'feat-a', destination: 'main' });
    const row = rowHtml(renderRepositories([pr], { 'repo-one/1': ['PROJ-1'] }, details, 'site', { linkPhrases: ['blocks', 'is blocked by'] }), 'repo-one/1');
    assert.equal(count(row, 'class="issue-link"'), 2);
    assert.ok(row.indexOf('PROJ-98') < row.indexOf('PROJ-130'));
    assert.ok(!row.includes('PROJ-97') && !row.includes('PROJ-7'));
    assert.match(row, /<i class="fas fa-link" aria-hidden="true"><\/i>\s*<span class="issue-link-phrase">is blocked by<\/span>\s*<a href="https:\/\/site\.atlassian\.net\/browse\/PROJ-98"/);
    const keyLink = row.match(/<a [^>]*data-issue-key="PROJ-98"[^>]*>/)[0];
    assert.ok(keyLink.includes('class="jira-issue-link"') && keyLink.includes('data-issue-summary="Renderer"'));
    assert.ok(row.includes('<span class="issue-link-status">(In Progress)</span>'));
    // The card's own issue is still the first Jira link of the row (the i key)
    assert.ok(row.indexOf('data-issue-key="PROJ-1"') < row.indexOf('data-issue-key="PROJ-98"'));
    assert.ok(!rowHtml(renderRepositories([pr], { 'repo-one/1': ['PROJ-1'] }, details, 'site'), 'repo-one/1').includes('issue-links'));
    const relatesOnly = rowHtml(renderRepositories([pr], { 'repo-one/1': ['PROJ-1'] }, details, 'site', { linkPhrases: ['relates to'] }), 'repo-one/1');
    assert.ok(relatesOnly.includes('<span class="issue-link-status">(no status)</span>'));
});

test('a link line names the pull requests of the linked issue the tree shows, never the card itself', () => {
    const a1 = pullRequest(1, { repo: 'repo-a', source: 'a1', destination: 'main' });
    const b41 = pullRequest(41, { repo: 'repo-b', source: 'b41', destination: 'main' });
    const b57 = pullRequest(57, { repo: 'repo-b', source: 'b57', destination: 'main' });
    // repo-a/1 delivers PROJ-1 and PROJ-98; PROJ-1 is blocked by PROJ-98, which repo-b/41 and repo-b/57 deliver too
    const map = { 'repo-a/1': ['PROJ-1', 'PROJ-98'], 'repo-b/41': ['PROJ-98'], 'repo-b/57': ['PROJ-98'] };
    const details = [
        { key: 'PROJ-1', fields: { summary: 'First', status: { name: 'In Review' }, issueLinks: [linkTo('inward', 'is blocked by', 'PROJ-98', 'Renderer', inProgress)] } },
        { key: 'PROJ-98', fields: { summary: 'Renderer', status: inProgress, issueLinks: [] } }
    ];
    const line = rowHtml(renderRepositories([a1, b41, b57], map, details, 'site', { linkPhrases: ['is blocked by'] }), 'repo-a/1').split('class="issue-links"')[1];
    assert.ok(line.includes(' · <a href="https://bitbucket.org/ws/repo-b/pull-requests/41" target="_blank" class="related-pull-request-link" data-related-key="repo-b/41" aria-label="Pull request 41 of repo-b">#41</a>, <a '));
    assert.ok(line.includes('aria-label="Pull request 57 of repo-b">#57</a>'));
    assert.ok(!line.includes('data-related-key="repo-a/1"'));
});

test('renderOrphanedIssues lists the links of an orphaned issue after its header, with the pull requests of the linked issue', () => {
    const orphan = { key: 'PROJ-9', fields: { summary: 'Docs', status: { name: 'In Review' }, updated: '', approvers: [], approvedBy: [], issueLinks: [linkTo('inward', 'is blocked by', 'PROJ-98', 'Renderer', inProgress)] } };
    const related = new Map([['PROJ-98', [{ key: 'repo-b/41', id: 41, repository: 'repo-b', href: 'https://bitbucket.org/ws/repo-b/pull-requests/41' }]]]);
    const html = renderOrphanedIssues([orphan], 'site', { linkPhrases: ['is blocked by'], related });
    assert.ok(html.indexOf('class="pull-request-header"') < html.indexOf('class="issue-links"'));
    assert.ok(html.includes('data-related-key="repo-b/41"'));
    assert.ok(!renderOrphanedIssues([orphan], 'site').includes('issue-links'));
});

test('a link line escapes the phrase, the key, the summary and the status', () => {
    const hostile = '<img src=x onerror=alert(1)>"\'&';
    const details = [{ key: 'PROJ-1', fields: { summary: 'First', status: { name: 'In Review' }, issueLinks: [
        { type: 'Blocks', direction: 'inward', phrase: hostile, key: hostile, summary: hostile, status: { name: hostile, statusCategory: { key: 'new' } } }
    ] } }];
    const row = rowHtml(renderRepositories([pullRequest(1, { source: 'feat-a', destination: 'main' })], { 'repo-one/1': ['PROJ-1'] }, details, 'site', { linkPhrases: [hostile] }), 'repo-one/1');
    assert.ok(!row.includes('<img src=x'));
    assert.ok(row.includes(escapeHtml(hostile)));
});
