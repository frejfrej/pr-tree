import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pullRequestKey } from '../public/pull-request-key.mjs';
import { extractJiraIssues, issueKeysOf, jiraProjectOf, issueKeyRegex, jiraProjectsByRepository, createJiraIssuesMap, missingParentKeys, inheritFixVersions, calculateHash, assembleProjectData } from '../project-assembly.mjs';

const jiraRegex = /(PROJ-\d+|OTHER-\d+)/gi;
function pullRequest(id, title = `PROJ-${id} change ${id}`, repository = 'repo-a') {
    return { id, title, source: { branch: { name: `feat-${id}` }, commit: { hash: `s${id}` }, repository: { name: repository } }, destination: { branch: { name: 'master' }, commit: { hash: `d${id}` }, repository: { name: repository } } };
}
function issue(key, { parent = null, fixVersions = [] } = {}) {
    const fields = { summary: `Summary of ${key}`, fixVersions };
    if (parent) fields.parent = { key: parent };
    return { key, fields };
}
const version = name => ({ id: name, name });

test('extractJiraIssues finds the keys of the project regex in a title, in order, repeats included, in upper case as Jira writes them', () => {
    assert.deepEqual(extractJiraIssues('PROJ-12 and OTHER-3 but not FOO-4, then proj-5 and Other-6', jiraRegex), ['PROJ-12', 'OTHER-3', 'PROJ-5', 'OTHER-6']);
    assert.deepEqual(extractJiraIssues('no key', jiraRegex), []);
    const map = createJiraIssuesMap([pullRequest(1, 'PROJ-1 PROJ-1 twice'), pullRequest(2, 'nothing')], jiraRegex);
    assert.deepEqual([...map], [['repo-a/1', ['PROJ-1', 'PROJ-1']], ['repo-a/2', []]]);
});

test('createJiraIssuesMap keys the pull requests by repository and id: two repositories have a pull request #45 each (#99)', () => {
    const pullRequests = [pullRequest(45, 'PROJ-1 in repo a'), pullRequest(45, 'PROJ-2 in repo b', 'repo-b')];
    assert.deepEqual(pullRequests.map(pullRequestKey), ['repo-a/45', 'repo-b/45']);
    assert.deepEqual([...createJiraIssuesMap(pullRequests, jiraRegex)], [['repo-a/45', ['PROJ-1']], ['repo-b/45', ['PROJ-2']]]);
});

test('createJiraIssuesMap reads the branch when the title names no key, the title only otherwise', () => {
    const fromBranch = pullRequest(1, 'Fix login redirect');
    fromBranch.source.branch.name = 'FRJ_261103_PROJ-123_Fix-login';
    const both = pullRequest(2, 'PROJ-2 title wins');
    both.source.branch.name = 'feature/PROJ-99-other';
    const twoInBranch = pullRequest(3, 'no key');
    twoInBranch.source.branch.name = 'PROJ-7-and-OTHER-8';
    const lowercase = pullRequest(4, 'no key');
    lowercase.source.branch.name = 'feature/proj-5-lowercase';
    const none = pullRequest(5, 'no key');
    assert.deepEqual([...createJiraIssuesMap([fromBranch, both, twoInBranch, lowercase, none], jiraRegex)], [
        ['repo-a/1', ['PROJ-123']],
        ['repo-a/2', ['PROJ-2']],
        ['repo-a/3', ['PROJ-7', 'OTHER-8']],
        ['repo-a/4', ['PROJ-5']],
        ['repo-a/5', []]
    ]);
});

test('issueKeyRegex reads the keys of the Jira projects given, at the start or after a character that is neither a letter nor a digit, whatever their case', () => {
    const regex = issueKeyRegex(['OSLC', 'SE', 'SECOLLAB']);
    assert.deepEqual(extractJiraIssues('SECOLLAB-12 fix, see oslc-3 and WEBOSLC-12', regex), ['SECOLLAB-12', 'OSLC-3']);
    assert.deepEqual(extractJiraIssues('release-3 and SE-4', regex), ['SE-4']);
    assert.deepEqual(extractJiraIssues('FR_251205_SECOLLAB-7_Slug', regex), ['SECOLLAB-7']);
    assert.deepEqual(extractJiraIssues('feature/se-5-fix xSE-6', regex), ['SE-5']);
    assert.deepEqual(extractJiraIssues('SECOLLAB-1 then SECOLLAB-1', regex), ['SECOLLAB-1', 'SECOLLAB-1']); // repeats, as before
    assert.deepEqual(extractJiraIssues('A.B-1 AXB-2', issueKeyRegex(['A.B'])), ['A.B-1']); // escaped
    assert.deepEqual(extractJiraIssues('SECOLLAB-1', issueKeyRegex([])), []);
});

test('jiraProjectsByRepository lists the Jira projects of the keys each repository\'s pull requests mention', () => {
    const map = new Map([['repo-a/1', ['PROJ-1', 'OTHER-2']], ['repo-a/2', ['PROJ-3']], ['repo-b/1', []]]);
    assert.deepEqual([...jiraProjectsByRepository(map)].map(([repository, keys]) => [repository, [...keys]]), [['repo-a', ['PROJ', 'OTHER']], ['repo-b', []]]);
});

test('createJiraIssuesMap does without a source branch', () => {
    const pr = pullRequest(6, 'no key');
    delete pr.source.branch;
    assert.deepEqual([...createJiraIssuesMap([pr], jiraRegex)], [['repo-a/6', []]]);
});

test('missingParentKeys lists the parents named but absent, once each, in first-seen order', () => {
    const issues = [issue('A-1', { parent: 'A-500' }), issue('A-2', { parent: 'A-500' }), issue('A-3', { parent: 'A-4' }), issue('A-4'), issue('A-5', { parent: 'A-501' })];
    assert.deepEqual(missingParentKeys(issues), ['A-500', 'A-501']);
    assert.deepEqual(missingParentKeys([]), []);
});

test('inheritFixVersions gives an issue without versions its parent\'s, in array order: epic to story to sub-task when the story comes first', () => {
    const epic = issue('A-1', { fixVersions: [version('2.0')] });
    const story = issue('A-10', { parent: 'A-1' });
    const subTask = issue('A-11', { parent: 'A-10' });
    const own = issue('A-12', { parent: 'A-10', fixVersions: [version('3.0')] });
    const orphanParent = issue('A-13', { parent: 'A-14' });
    const bare = issue('A-14');
    inheritFixVersions([story, subTask, own, orphanParent, bare, epic]); // the epic last, as a parent fetched after the issues
    const versions = Object.fromEntries([epic, story, subTask, own, orphanParent, bare].map(i => [i.key, i.fields.fixVersions.map(v => v.name)]));
    assert.deepEqual(versions, { 'A-1': ['2.0'], 'A-10': ['2.0'], 'A-11': ['2.0'], 'A-12': ['3.0'], 'A-13': [], 'A-14': [] });
    // The sub-task before its story gets nothing: the story has no version yet when the sub-task is visited
    const late = issue('B-11', { parent: 'B-10' }), lateStory = issue('B-10', { parent: 'B-1' }), lateEpic = issue('B-1', { fixVersions: [version('1.0')] });
    inheritFixVersions([late, lateStory, lateEpic]);
    assert.deepEqual([late, lateStory].map(i => i.fields.fixVersions.length), [0, 1]);
});

test('calculateHash is stable for the same data and changes when a commit moves or an orphaned issue appears', () => {
    const data = () => ({
        pullRequests: [pullRequest(1)], jiraIssuesMap: { 'repo-a/1': ['PROJ-1'] }, jiraIssuesDetails: [issue('PROJ-1')],
        sprints: [{ id: 1, name: 'S1' }], sprintIssues: { 1: ['PROJ-1'] }, orphanedIssues: []
    });
    const hash = calculateHash(data());
    assert.match(hash, /^[0-9a-f]{32}$/);
    assert.equal(calculateHash(data()), hash);
    assert.equal(calculateHash({ ...data(), lastRefreshTime: 'later', jiraSiteName: 'elsewhere' }), hash); // not part of the hash
    const moved = data();
    moved.pullRequests[0].source.commit.hash = 's1-moved';
    assert.notEqual(calculateHash(moved), hash);
    const orphan = data();
    orphan.orphanedIssues.push(issue('PROJ-9'));
    assert.notEqual(calculateHash(orphan), hash);
});

test('assembleProjectData inherits the versions over the details, the orphaned issues then the parents, appends the parents and hashes the result', () => {
    const pullRequests = [pullRequest(1), pullRequest(2)];
    const jiraIssuesMap = createJiraIssuesMap(pullRequests, jiraRegex);
    const linked = issue('PROJ-1', { parent: 'PROJ-100' });
    const orphaned = issue('PROJ-9', { parent: 'PROJ-100' });
    const parent = issue('PROJ-100', { fixVersions: [version('2.0')] });
    const sprints = [{ id: 5, name: 'S5' }];
    const sprintIssues = { 5: ['PROJ-1'] };
    const data = assembleProjectData({ pullRequests, jiraIssuesMap, jiraIssuesDetails: [linked], parents: [parent], orphanedIssues: [orphaned], sprints, sprintIssues, jiraSiteName: 'site' });
    assert.deepEqual(Object.keys(data).sort(), ['dataHash', 'incomplete', 'jiraIssuesDetails', 'jiraIssuesMap', 'jiraSiteName', 'orphanedIssues', 'pullRequests', 'sprintIssues', 'sprints']);
    assert.equal(data.pullRequests, pullRequests);
    assert.deepEqual(data.jiraIssuesMap, { 'repo-a/1': ['PROJ-1'], 'repo-a/2': ['PROJ-2'] }); // a plain object
    assert.deepEqual(data.jiraIssuesDetails.map(i => i.key), ['PROJ-1', 'PROJ-100']);
    assert.deepEqual(data.jiraIssuesDetails[0].fields.fixVersions.map(v => v.name), ['2.0']);
    assert.deepEqual(data.orphanedIssues[0].fields.fixVersions.map(v => v.name), ['2.0']); // in place
    assert.deepEqual([data.jiraSiteName, data.sprints, data.sprintIssues], ['site', sprints, sprintIssues]);
    assert.equal(data.dataHash, calculateHash(data));
    // Without parents, orphaned issues, sprints
    const bare = assembleProjectData({ pullRequests: [], jiraIssuesMap: new Map(), jiraIssuesDetails: [], jiraSiteName: 'site' });
    assert.deepEqual([bare.jiraIssuesDetails, bare.orphanedIssues, bare.sprints, bare.sprintIssues, bare.incomplete], [[], [], [], {}, []]);
    // The gaps are part of the data and of its hash
    const partial = assembleProjectData({ pullRequests: [], jiraIssuesMap: new Map(), jiraIssuesDetails: [], incomplete: ['parents'], jiraSiteName: 'site' });
    assert.deepEqual(partial.incomplete, ['parents']);
    assert.notEqual(partial.dataHash, bare.dataHash);
});

test('issueKeysOf: the keys of a pull request\'s title, or of its branch when the title names none; it needs neither the repository nor the id (the scan reads titles and branches only)', () => {
    const regex = issueKeyRegex(['PROJ', 'OTHER']);
    assert.deepEqual(issueKeysOf({ title: 'PROJ-1 and other-2', source: { branch: { name: 'feature/PROJ-3' } } }, regex), ['PROJ-1', 'OTHER-2']);
    assert.deepEqual(issueKeysOf({ title: 'no key', source: { branch: { name: 'AB_251205_proj-4_Slug' } } }, regex), ['PROJ-4']);
    assert.deepEqual(issueKeysOf({ title: 'no key' }, regex), []);
    assert.equal(jiraProjectOf('SE_2-12'), 'SE_2');
});
