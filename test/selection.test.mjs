import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionFromUrl, urlWithViewSelection, selectionKey, isEmptySelection, selectionQuery, tickRepository, untickRepository, tickJiraProject, untickJiraProject, selectionTitle, selectionPhrase, selectionButtonText, panelColumns, trackedNamesChanged } from '../public/selection.js';

const tracked = {
    repositories: [
        { name: 'products.oslc', jiraProjects: ['PRDOSLC'] },
        { name: 'products.secollab', jiraProjects: ['SECOLLAB', 'WEBCMN'] },
        { name: 'products.secollab.client', jiraProjects: ['SECOLLAB'] },
        { name: 'products.web.oslc', jiraProjects: ['PRDOSLC', 'WEBCMN'] }
    ],
    jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN']
};
const everything = { repositories: ['products.oslc', 'products.secollab', 'products.secollab.client', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] };
const nothing = { repositories: [], jiraProjects: [] };
const at = search => new URL(`http://localhost:3000/${search}`);

test('selectionFromUrl: bare is everything tracked; explicit lists each kind, an absent kind none; ?repository= alone is nothing', () => {
    assert.deepEqual(selectionFromUrl('', tracked), { selection: everything, rewrite: false });
    assert.deepEqual(selectionFromUrl('?q=fix&selected=products.oslc/3', tracked), { selection: everything, rewrite: false });
    assert.deepEqual(selectionFromUrl('?repository=products.web.oslc&repository=products.oslc', tracked), { selection: { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: [] }, rewrite: false });
    assert.deepEqual(selectionFromUrl('?jira=WEBCMN', tracked), { selection: { repositories: [], jiraProjects: ['WEBCMN'] }, rewrite: false });
    assert.deepEqual(selectionFromUrl('?repository=', tracked), { selection: nothing, rewrite: false });
});

test('selectionFromUrl drops the names no longer tracked and asks for a rewrite; none left is nothing; an old project= is dropped and opens everything', () => {
    assert.deepEqual(selectionFromUrl('?repository=products.gone&repository=products.oslc&jira=GONE', tracked), { selection: { repositories: ['products.oslc'], jiraProjects: [] }, rewrite: true });
    assert.deepEqual(selectionFromUrl('?repository=products.gone', tracked), { selection: nothing, rewrite: true });
    assert.deepEqual(selectionFromUrl('?repository=constructor&repository=products.oslc&repository=products.oslc', tracked), { selection: { repositories: ['products.oslc'], jiraProjects: [] }, rewrite: true });
    assert.deepEqual(selectionFromUrl('?project=SECOLLAB&q=fix', tracked), { selection: everything, rewrite: true });
});

test('urlWithViewSelection: everything bare, nothing as ?repository=, else the names sorted, first; the filters and selected= kept, project= dropped', () => {
    const url = at('?project=SECOLLAB&q=fix&participant=Ann&selected=products.oslc/3');
    assert.equal(urlWithViewSelection(url, everything, tracked).search, '?q=fix&participant=Ann&selected=products.oslc%2F3');
    assert.equal(urlWithViewSelection(url, nothing, tracked).search, '?repository=&q=fix&participant=Ann&selected=products.oslc%2F3');
    assert.equal(urlWithViewSelection(at('?q=fix'), { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN'] }, tracked).search,
        '?repository=products.oslc&repository=products.web.oslc&jira=WEBCMN&q=fix');
    assert.equal(url.search, '?project=SECOLLAB&q=fix&participant=Ann&selected=products.oslc/3'); // untouched
    for (const selection of [everything, nothing, { repositories: ['products.oslc'], jiraProjects: [] }, { repositories: [], jiraProjects: ['SECOLLAB'] }]) {
        assert.deepEqual(selectionFromUrl(urlWithViewSelection(at('?q=x'), selection, tracked).search, tracked).selection, selection); // round trip
    }
});

test('selectionKey, isEmptySelection and selectionQuery', () => {
    assert.equal(selectionKey({ repositories: ['a', 'b'], jiraProjects: ['X'] }), 'a,b|X');
    assert.equal(isEmptySelection(nothing), true);
    assert.equal(isEmptySelection({ repositories: [], jiraProjects: ['X'] }), false);
    assert.equal(selectionQuery({ repositories: ['a', 'b'], jiraProjects: ['X'] }), 'repository=a&repository=b&jira=X');
    assert.equal(selectionQuery({ repositories: ['a'], jiraProjects: ['X'] }, { jira: false }), 'repository=a');
});

test('ticking a repository ticks the Jira projects its mapping names; unticking it unticks those no other ticked repository maps to', () => {
    const webOslc = tickRepository(nothing, 'products.web.oslc', tracked);
    assert.deepEqual(webOslc, { repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    const both = tickRepository(webOslc, 'products.secollab', tracked);
    assert.deepEqual(both, { repositories: ['products.secollab', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] });
    assert.deepEqual(untickRepository(both, 'products.secollab', tracked), webOslc); // WEBCMN stays: products.web.oslc maps to it
    assert.deepEqual(untickRepository(webOslc, 'products.web.oslc', tracked), nothing);
});

test('ticking a Jira project ticks the repositories whose mapping names it, one step only; unticking it unticks nothing else', () => {
    const start = { repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] };
    const ticked = tickJiraProject(start, 'SECOLLAB', tracked);
    assert.deepEqual(ticked, { repositories: ['products.secollab', 'products.secollab.client', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] });
    assert.deepEqual(untickJiraProject(ticked, 'SECOLLAB'), { repositories: ticked.repositories, jiraProjects: ['PRDOSLC', 'WEBCMN'] });
    // one step: products.oslc is ticked by PRDOSLC, and its own mapping ticks nothing more
    assert.deepEqual(tickJiraProject(nothing, 'PRDOSLC', tracked), { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC'] });
});

test('the name of the view: the tab title, the phrase of the messages and the button', () => {
    const cases = [
        [everything, 'All repositories', 'all repositories', 'All 4 repositories · All 3 Jira projects'],
        [{ repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] }, '2 repositories', '2 repositories', '2 of 4 repositories · 2 of 3 Jira projects'],
        [{ repositories: ['products.secollab'], jiraProjects: ['SECOLLAB'] }, 'products.secollab', 'products.secollab', 'products.secollab · SECOLLAB'],
        [{ repositories: ['products.secollab'], jiraProjects: ['SECOLLAB', 'WEBCMN'] }, 'products.secollab', 'products.secollab', 'products.secollab · SECOLLAB, WEBCMN'], // the mockup's row
        [{ repositories: ['products.web.oslc'], jiraProjects: ['PRDOSLC', 'SECOLLAB', 'WEBCMN'] }, 'products.web.oslc', 'products.web.oslc', 'products.web.oslc · All 3 Jira projects'],
        [{ repositories: ['products.oslc'], jiraProjects: [] }, 'products.oslc', 'products.oslc', 'products.oslc · no Jira project'],
        [{ repositories: [], jiraProjects: ['PRDOSLC'] }, 'PRDOSLC', 'PRDOSLC', 'No repository · PRDOSLC'],
        [{ repositories: [], jiraProjects: ['PRDOSLC', 'WEBCMN'] }, '2 Jira projects', '2 Jira projects', 'No repository · 2 of 3 Jira projects'],
        [nothing, null, '', 'Nothing selected']
    ];
    for (const [selection, title, phrase, button] of cases) {
        assert.equal(selectionTitle(selection, tracked), title);
        assert.equal(selectionPhrase(selection, tracked), phrase);
        assert.equal(selectionButtonText(selection, tracked), button);
    }
});

test('panelColumns: both lists, the mapping as the hint, the search over both, the items a tick changed marked', () => {
    const columns = panelColumns({ tracked, draft: { repositories: ['products.secollab'], jiraProjects: ['SECOLLAB', 'WEBCMN'] }, search: '', changed: { repositories: new Set(), jiraProjects: new Set(['SECOLLAB', 'WEBCMN']) } });
    assert.deepEqual(columns.repositories[1], { name: 'products.secollab', hint: 'SECOLLAB, WEBCMN', checked: true, changed: false });
    assert.deepEqual(columns.jiraProjects.map(item => [item.name, item.hint, item.checked, item.changed]), [['PRDOSLC', '', false, false], ['SECOLLAB', '', true, true], ['WEBCMN', '', true, true]]);
    const searched = panelColumns({ tracked, draft: nothing, search: ' OsLc ', changed: { repositories: new Set(), jiraProjects: new Set() } }); // trimmed, any case
    assert.deepEqual(searched.repositories.map(item => item.name), ['products.oslc', 'products.web.oslc']);
    assert.deepEqual(searched.jiraProjects.map(item => item.name), ['PRDOSLC']); // the names only: SECOLLAB's hint is not searched
});

test('the banner button says Nothing tracked when the tracked set is empty (#160)', () => {
    assert.equal(selectionButtonText(nothing, { repositories: [], jiraProjects: [] }), 'Nothing tracked');
    assert.equal(selectionButtonText(nothing, tracked), 'Nothing selected');
});

test('trackedNamesChanged: the tracked repositories or Jira projects differ; a mapping alone does not count (#160)', () => {
    const grown = { ...tracked, repositories: tracked.repositories.map(repository => ({ ...repository, jiraProjects: [...repository.jiraProjects, 'OTHER'] })) };
    assert.equal(trackedNamesChanged(tracked, grown), false);
    assert.equal(trackedNamesChanged(tracked, { ...tracked, jiraProjects: ['PRDOSLC', 'SECOLLAB'] }), true);
    assert.equal(trackedNamesChanged(tracked, { ...tracked, repositories: tracked.repositories.slice(1) }), true);
    assert.equal(trackedNamesChanged(null, tracked), true);
});
