/**
 * The admin page's pure parts (public/admin-model.js): the catalogue as the
 * linked ticks read it, the groups and rows the page draws, the scan's
 * candidates and texts, the unsaved summary, the ages (#160), the Save's
 * waiting reason, the import's ticks and message, the export's file name and
 * message (#164).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminUniverse, trackedSets, missingNote, mappingHint, ageText, catalogueAgeText, repositoryGroups, jiraRows, recentScan, recentScanText, groupScanText, unsavedSummary, isUnsaved, savedText, dashboardHref, scanBatches, applyScan, footerText, addImported, importedText, exportFileName, exportedText, tabOfHash, tabForKey } from '../public/admin-model.js';
import { tickJiraProject, tickRepository, untickRepository } from '../public/selection.js';

const now = Date.parse('2026-12-05T14:32:00Z');
const ago = (days) => new Date(now - days * 86400000).toISOString();
const core = { key: 'SEC_CORE', name: 'SECollab Core' };
const oslc = { key: 'SEC_EILD_OSLC', name: 'OSLC Connectors' };
const catalogue = {
    readAt: new Date(now - 12 * 60000).toISOString(),
    repositories: [
        { name: 'products.oslc', project: oslc, updatedOn: ago(2), tracked: true, mapping: { jiraProjects: ['PRDOSLC'] } },
        { name: 'products.oslc.samples', project: oslc, updatedOn: ago(60), tracked: false, mapping: null },
        { name: 'products.secollab', project: core, updatedOn: ago(1), tracked: true, mapping: { jiraProjects: ['SECOLLAB', 'WEBCMN'] } },
        { name: 'products.secollab.docs', project: core, updatedOn: ago(20), tracked: false, mapping: null },
        { name: 'products.secollab.server', project: core, updatedOn: ago(200), tracked: false, mapping: { jiraProjects: ['SECOLLAB'], updatedAt: ago(3) } },
        { name: 'tools.loose', project: null, updatedOn: ago(400), tracked: false, mapping: { jiraProjects: ['GONE', 'WEBOSLC'], updatedAt: ago(0.5) } }
    ],
    jiraProjects: [
        { key: 'DOCS', name: 'Documentation', tracked: false },
        { key: 'PRDOSLC', name: 'OSLC Connect', tracked: true },
        { key: 'SECOLLAB', name: 'SECollab', tracked: true },
        { key: 'WEBCMN', name: 'Web Common', tracked: false },
        { key: 'WEBOSLC', name: 'Web OSLC', tracked: false }
    ],
    missing: { repositories: ['products.old'], jiraProjects: [] }
};
const noChange = () => ({ repositories: new Set(), jiraProjects: new Set() });

test('adminUniverse: every repository with the catalogue\'s Jira projects of its mapping, every Jira project; the view\'s linked ticks work over it, "vice versa", one step', () => {
    const universe = adminUniverse(catalogue);
    assert.deepEqual(universe, {
        repositories: [
            { name: 'products.oslc', jiraProjects: ['PRDOSLC'] }, { name: 'products.oslc.samples', jiraProjects: [] },
            { name: 'products.secollab', jiraProjects: ['SECOLLAB', 'WEBCMN'] }, { name: 'products.secollab.docs', jiraProjects: [] },
            { name: 'products.secollab.server', jiraProjects: ['SECOLLAB'] }, { name: 'tools.loose', jiraProjects: ['WEBOSLC'] }
        ],
        jiraProjects: ['DOCS', 'PRDOSLC', 'SECOLLAB', 'WEBCMN', 'WEBOSLC']
    });
    const { draft } = trackedSets(catalogue);
    assert.deepEqual(tickJiraProject(draft, 'SECOLLAB', universe).repositories, ['products.oslc', 'products.secollab', 'products.secollab.server']);
    assert.deepEqual(tickRepository(draft, 'tools.loose', universe).jiraProjects, ['PRDOSLC', 'SECOLLAB', 'WEBOSLC']);
    assert.deepEqual(untickRepository(draft, 'products.secollab', universe).jiraProjects, ['PRDOSLC']);
});

test('trackedSets: the saved set is the server\'s, the draft leaves out what the catalogue lacks, named in a note', () => {
    assert.deepEqual(trackedSets(catalogue), {
        saved: { repositories: ['products.old', 'products.oslc', 'products.secollab'], jiraProjects: ['PRDOSLC', 'SECOLLAB'] },
        draft: { repositories: ['products.oslc', 'products.secollab'], jiraProjects: ['PRDOSLC', 'SECOLLAB'] }
    });
    assert.equal(missingNote(catalogue), 'Not found in Bitbucket or Jira, so unticked: products.old. Save to stop tracking them.');
    assert.equal(missingNote({ ...catalogue, missing: { repositories: ['a.b'], jiraProjects: ['GONE'] } }), 'Not found in Bitbucket or Jira, so unticked: a.b, GONE. Save to stop tracking them.');
    assert.equal(missingNote({ ...catalogue, missing: { repositories: [], jiraProjects: [] } }), null);
});

test('mappingHint and the ages: the mapping\'s keys and where it comes from', () => {
    assert.deepEqual(mappingHint(null, now), { keys: '', origin: 'not scanned' });
    assert.deepEqual(mappingHint({ jiraProjects: ['PRDOSLC', 'WEBCMN'] }, now), { keys: 'PRDOSLC, WEBCMN', origin: 'from the dashboard\'s loads' });
    assert.deepEqual(mappingHint({ jiraProjects: [] }, now), { keys: 'no Jira key', origin: 'from the dashboard\'s loads' });
    assert.deepEqual(mappingHint({ jiraProjects: [], updatedAt: ago(0) }, now), { keys: 'no Jira key', origin: 'scanned just now' });
    assert.deepEqual(mappingHint({ jiraProjects: ['SECOLLAB'], updatedAt: ago(3) }, now), { keys: 'SECOLLAB', origin: 'scanned 3 days ago' });
    for (const [seconds, text] of [[-30, 'just now'], [30, 'just now'], [60, '1 minute ago'], [12 * 60, '12 minutes ago'], [3600, '1 hour ago'], [5 * 3600, '5 hours ago'], [86400, '1 day ago'], [3 * 86400, '3 days ago']]) {
        assert.equal(ageText(new Date(now - seconds * 1000).toISOString(), now), text, String(seconds));
    }
    assert.equal(catalogueAgeText(catalogue.readAt, now), 'Catalogue read 12 minutes ago');
});

test('repositoryGroups: by Bitbucket project, the counts of the draft, open when holding a ticked or changed repository or opened by the user; a search opens every group with a match unless folded during it, and hides the others', () => {
    const { draft } = trackedSets(catalogue);
    const groups = repositoryGroups({ catalogue, draft, changed: noChange(), search: '', trackedOnly: false, opened: new Map(), now });
    assert.deepEqual(groups.map(({ key, name, total, ticked, changedCount, open, scan }) => ({ key, name, total, ticked, changedCount, open, scan })), [
        { key: 'SEC_CORE', name: 'SECollab Core', total: 3, ticked: 1, changedCount: 0, open: true, scan: ['products.secollab', 'products.secollab.docs'] },
        { key: 'SEC_EILD_OSLC', name: 'OSLC Connectors', total: 2, ticked: 1, changedCount: 0, open: true, scan: ['products.oslc', 'products.oslc.samples'] },
        { key: '', name: 'No Bitbucket project', total: 1, ticked: 0, changedCount: 0, open: false, scan: [] }
    ]);
    assert.deepEqual(groups[0].repositories, [
        { name: 'products.secollab', checked: true, changed: false, keys: 'SECOLLAB, WEBCMN', origin: 'from the dashboard\'s loads', neverScanned: true, unknown: false },
        { name: 'products.secollab.docs', checked: false, changed: false, keys: '', origin: 'not scanned', neverScanned: true, unknown: true },
        { name: 'products.secollab.server', checked: false, changed: false, keys: 'SECOLLAB', origin: 'scanned 3 days ago', neverScanned: false, unknown: false }
    ]);
    const changed = { repositories: new Set(['tools.loose']), jiraProjects: new Set() };
    const opened = new Map([['SEC_CORE', false]]);
    assert.deepEqual(repositoryGroups({ catalogue, draft, changed, search: '', trackedOnly: false, opened, now }).map(group => [group.key, group.open, group.changedCount]),
        [['SEC_CORE', false, 0], ['SEC_EILD_OSLC', true, 0], ['', true, 1]]);
    const searched = repositoryGroups({ catalogue, draft, changed: noChange(), search: '  DOCS ', trackedOnly: false, opened: new Map(), now });
    assert.deepEqual(searched.map(group => [group.key, group.open, group.repositories.map(row => row.name)]), [['SEC_CORE', true, ['products.secollab.docs']]]);
    // A group folded during the search (admin.js keeps the toggles of a search in a map of their own)
    const foldedInSearch = repositoryGroups({ catalogue, draft, changed: noChange(), search: 'docs', trackedOnly: false, opened, now });
    assert.deepEqual(foldedInSearch.map(group => [group.key, group.open, group.repositories.length]), [['SEC_CORE', false, 1]]);
    assert.deepEqual(repositoryGroups({ catalogue, draft, changed: noChange(), search: 'zzz', trackedOnly: false, opened, now }), []);
    const trackedOnly = repositoryGroups({ catalogue, draft, changed, search: '', trackedOnly: true, opened: new Map(), now });
    assert.deepEqual(trackedOnly.map(group => [group.key, group.total, group.repositories.map(row => row.name)]),
        [['SEC_CORE', 3, ['products.secollab']], ['SEC_EILD_OSLC', 2, ['products.oslc']], ['', 1, ['tools.loose']]]);
});

test('jiraRows: by key, how many repositories of the catalogue mention each; the search reads the key and the name', () => {
    const universe = adminUniverse(catalogue);
    const { draft } = trackedSets(catalogue);
    const rows = jiraRows({ catalogue, universe, draft, changed: noChange(), search: '', trackedOnly: false });
    assert.deepEqual(rows.map(({ key, name, checked, hint }) => [key, name, checked, hint]), [
        ['DOCS', 'Documentation', false, 'none known'], ['PRDOSLC', 'OSLC Connect', true, '1 repository'],
        ['SECOLLAB', 'SECollab', true, '2 repositories'], ['WEBCMN', 'Web Common', false, '1 repository'], ['WEBOSLC', 'Web OSLC', false, '1 repository']
    ]);
    assert.deepEqual(jiraRows({ catalogue, universe, draft, changed: noChange(), search: 'web', trackedOnly: false }).map(row => row.key), ['WEBCMN', 'WEBOSLC']);
    assert.deepEqual(jiraRows({ catalogue, universe, draft, changed: noChange(), search: 'connect', trackedOnly: false }).map(row => row.key), ['PRDOSLC']);
    const changed = { repositories: new Set(), jiraProjects: new Set(['DOCS']) };
    assert.deepEqual(jiraRows({ catalogue, universe, draft, changed, search: '', trackedOnly: true }).map(row => [row.key, row.changed]), [['DOCS', true], ['PRDOSLC', false], ['SECOLLAB', false]]);
});

test('the scan\'s candidates and texts: never scanned, updated in the last 90 days, the most recent first, 100 at most', () => {
    assert.deepEqual(recentScan(catalogue, now), { names: ['products.secollab', 'products.oslc', 'products.secollab.docs', 'products.oslc.samples'], total: 4 });
    const many = { ...catalogue, repositories: Array.from({ length: 150 }, (_, index) => ({ name: `repo-${String(index).padStart(3, '0')}`, project: core, updatedOn: ago(index / 2), tracked: false, mapping: null })) };
    const recent = recentScan(many, now);
    assert.deepEqual([recent.names.length, recent.total, recent.names[0], recent.names[99]], [100, 150, 'repo-000', 'repo-099']);
    assert.equal(recentScanText({ names: [], total: 0 }), '');
    assert.equal(recentScanText({ names: ['a'], total: 1 }), 'Scan the repository updated in the last 90 days and never scanned · 1 request');
    assert.equal(recentScanText(recentScan(catalogue, now)), 'Scan the 4 repositories updated in the last 90 days and never scanned · 4 requests');
    assert.equal(recentScanText(recent), 'Scan 100 of the 150 repositories updated in the last 90 days and never scanned · 100 requests');
    assert.equal(groupScanText(1), 'Scan 1 · 1 request');
    assert.equal(groupScanText(4), 'Scan 4 · 4 requests');
});

test('the unsaved summary, and what Save says', () => {
    const saved = { repositories: ['a', 'b'], jiraProjects: ['X'] };
    assert.equal(unsavedSummary(saved, saved), 'No unsaved change');
    assert.equal(isUnsaved(saved, { repositories: ['b', 'a'], jiraProjects: ['X'] }), false);
    assert.equal(unsavedSummary(saved, { repositories: ['a', 'b', 'c'], jiraProjects: ['X', 'Y'] }), 'Unsaved: 1 repository and 1 Jira project added');
    assert.equal(unsavedSummary(saved, { repositories: ['c', 'd', 'e'], jiraProjects: [] }), 'Unsaved: 3 repositories added, 2 repositories and 1 Jira project removed');
    assert.equal(unsavedSummary(saved, { repositories: ['a'], jiraProjects: ['X'] }), 'Unsaved: 1 repository removed');
    assert.equal(unsavedSummary(saved, { repositories: ['a', 'b'], jiraProjects: ['X', 'Y', 'Z'] }), 'Unsaved: 2 Jira projects added');
    assert.equal(isUnsaved(saved, { repositories: ['a'], jiraProjects: ['X'] }), true);
    const body = { repositories: [{ name: 'a', jiraProjects: [] }, { name: 'b', jiraProjects: [] }], jiraProjects: ['X'] };
    assert.equal(savedText(body, new Date(2026, 11, 5, 9, 5)), 'Saved at 09:05: 2 repositories and 1 Jira project tracked. Open dashboard tabs follow at their next check.');
    assert.equal(savedText({ repositories: [{ name: 'a', jiraProjects: [] }], jiraProjects: [] }, new Date(2026, 11, 5, 14, 32)), 'Saved at 14:32: 1 repository and 0 Jira projects tracked. Open dashboard tabs follow at their next check.');
});

test('dashboardHref: the dashboard URL the gear stored, with its view; anything else is the bare dashboard', () => {
    const origin = 'http://localhost:3000';
    assert.equal(dashboardHref('http://localhost:3000/?repository=products.oslc&q=fix', origin), 'http://localhost:3000/?repository=products.oslc&q=fix');
    assert.equal(dashboardHref('http://localhost:3000/index.html?jira=X', origin), 'http://localhost:3000/index.html?jira=X');
    for (const stored of [null, '', 'http://localhost:3000/admin.html', 'https://evil.example/?x', 'http://localhost:3001/', 'not a url']) {
        assert.equal(dashboardHref(stored, origin), './', String(stored));
    }
});

test('scanBatches and applyScan: five names a request; a scan replaces the mappings it read, a new catalogue, the old one untouched', () => {
    assert.deepEqual(scanBatches(['a', 'b', 'c', 'd', 'e', 'f', 'g']), [['a', 'b', 'c', 'd', 'e'], ['f', 'g']]);
    assert.deepEqual(scanBatches([]), []);
    const scanned = { 'products.secollab.docs': { jiraProjects: ['DOCS'], updatedAt: ago(0) } };
    const after = applyScan(catalogue, scanned);
    assert.notEqual(after, catalogue);
    assert.deepEqual(after.repositories.find(repository => repository.name === 'products.secollab.docs').mapping, scanned['products.secollab.docs']);
    assert.equal(catalogue.repositories.find(repository => repository.name === 'products.secollab.docs').mapping, null);
    assert.equal(after.repositories[0], catalogue.repositories[0]);
    assert.equal(adminUniverse(after).repositories.find(repository => repository.name === 'products.secollab.docs').jiraProjects[0], 'DOCS');
});

test('footerText: the unsaved summary, and why Save waits while a scan runs (#164)', () => {
    const saved = { repositories: ['a'], jiraProjects: ['X'] };
    const draft = { repositories: ['a', 'b'], jiraProjects: ['X'] };
    assert.equal(footerText(saved, draft, { waitingForScan: false }), 'Unsaved: 1 repository added');
    assert.equal(footerText(saved, draft, { waitingForScan: true }), 'Unsaved: 1 repository added · Save after the scan');
    assert.equal(footerText(saved, saved, { waitingForScan: true }), 'No unsaved change');
});

test('addImported: the known names join the draft, the user\'s ticks kept, an unticked name ticked again; added lists the new ones (#164)', () => {
    const draft = { repositories: ['products.oslc'], jiraProjects: ['PRDOSLC'] };
    assert.deepEqual(addImported(draft, { repositories: ['products.web.oslc', 'products.oslc'], jiraProjects: ['WEBCMN'] }), {
        draft: { repositories: ['products.oslc', 'products.web.oslc'], jiraProjects: ['PRDOSLC', 'WEBCMN'] },
        added: { repositories: ['products.web.oslc'], jiraProjects: ['WEBCMN'] }
    });
    assert.deepEqual(addImported(draft, draft), { draft, added: { repositories: [], jiraProjects: [] } });
});

test('importedText: what was ticked, what was merged, what was not found, the empty parts left out (#164)', () => {
    const answer = (merged, added, unknown = { repositories: [], jiraProjects: [] }) => ({ mappings: { merged, kept: 3, dropped: 0 }, syncResults: { added, kept: 5, dropped: 0 }, unknown });
    const none = { repositories: [], jiraProjects: [] };
    assert.equal(importedText(answer(6, 110, { repositories: ['products.old'], jiraProjects: [] }), { repositories: ['a', 'b'], jiraProjects: ['X'] }),
        'Imported: 2 repositories and 1 Jira project ticked (Save to track them), 6 mappings and 110 SYNC results merged. Not found here, so not imported: products.old.');
    assert.equal(importedText(answer(1, 0), none), 'Imported: 1 mapping merged.');
    assert.equal(importedText(answer(0, 0), { repositories: ['a'], jiraProjects: [] }), 'Imported: 1 repository ticked (Save to track them).');
    assert.equal(importedText(answer(0, 1, { repositories: ['a.b'], jiraProjects: ['GONE'] }), none), 'Imported: 1 SYNC result merged. Not found here, so not imported: a.b, GONE.');
    assert.equal(importedText(answer(0, 0), none), 'Imported: nothing new.');
    assert.equal(importedText(answer(0, 0, { repositories: ['products.old'], jiraProjects: [] }), none), 'Imported: nothing new. Not found here, so not imported: products.old.');
});

test('exportFileName and exportedText: the local date; the unsaved changes the file does not hold (#164)', () => {
    assert.equal(exportFileName(new Date(2026, 11, 6, 23, 59)), 'pr-tree-export-2026-12-06.json');
    assert.equal(exportFileName(new Date(2027, 0, 2, 0, 1)), 'pr-tree-export-2027-01-02.json');
    assert.equal(exportedText('pr-tree-export-2026-12-06.json', false), 'Exported to pr-tree-export-2026-12-06.json.');
    assert.equal(exportedText('pr-tree-export-2026-12-06.json', true), 'Exported to pr-tree-export-2026-12-06.json. Unsaved changes are not in it: save first to include them.');
});

test('the tabs: #tracked opens Tracked, anything else Your setup, the first one; ← and → go to the other tab, never with a modifier (Alt+← is Back) (#171)', () => {
    assert.deepEqual(['#tracked', '', '#', '#setup', '#Tracked', '#tracked/x'].map(tabOfHash), ['tracked', 'setup', 'setup', 'setup', 'setup', 'setup']);
    for (const key of ['ArrowLeft', 'ArrowRight']) {
        assert.equal(tabForKey({ key }, 'tracked'), 'setup');
        assert.equal(tabForKey({ key }, 'setup'), 'tracked');
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) assert.equal(tabForKey({ key, [modifier]: true }, 'tracked'), null, modifier);
    }
    for (const key of ['Enter', ' ', 'ArrowDown', 'Tab', 'a']) assert.equal(tabForKey({ key }, 'tracked'), null, key);
});
