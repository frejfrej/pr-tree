/**
 * The admin page (the owner's mockup, 2026-12-05: 1A, 2A, 3A, 6A): the
 * catalogue, the tracked set's draft edited with the view's linked ticks, the
 * scans, Save. It draws the names as text (DOM nodes and textContent: 546
 * names come from Atlassian, NFR-SEC7), sends through apiFetch, and never
 * imports app.js.
 *
 * What it draws and how it words it comes from admin-model.js (pure); the
 * linked ticks are selection.js's, over the catalogue's universe. The server
 * owns the tracked set: Save sends the draft, and a tracked name the catalogue
 * lacks cannot be saved, so it is out of the draft from the first load. Its
 * work starts at DOMContentLoaded.
 */

import {
    adminUniverse, trackedSets, missingNote, catalogueAgeText, repositoryGroups, jiraRows, recentScan, recentScanText,
    groupScanText, unsavedSummary, isUnsaved, savedText, dashboardHref, scanBatches, applyScan
} from './admin-model.js';
import { tickRepository, untickRepository, tickJiraProject, untickJiraProject } from './selection.js';
import { apiFetch, initializePageUpdatedButton } from './page-updated.js';
import { initializeTheme, initializeHelpModal, DASHBOARD_VIEW_STORAGE_KEY } from './app-shell.js';
import { readSessionStorage } from './local-storage.js';
import { parsePauseEnd, formatPauseEnd } from './atlassian-pause.js';

const kinds = ['repositories', 'jiraProjects'];
const noChange = () => ({ repositories: new Set(), jiraProjects: new Set() });
const repositoriesPhrase = count => `${count} ${count === 1 ? 'repository' : 'repositories'}`;

const staleText = 'The dashboard was updated on the server: reload the page (changes not saved are lost).';
const reloadTitle = 'The dashboard was updated on the server since this page was loaded: reload the page. The changes not saved are lost.';
const jsonHeaders = { 'Content-Type': 'application/json' };

// The answer of /api/catalogue, then each scan applied; its universe for the linked ticks
let catalogue = null;
let universe = null;
// The server's tracked set and the one edited, each { repositories, jiraProjects }
let saved = null;
let draft = null;
// The names the last tick changed besides the one clicked: highlighted
let changed = noChange();
let search = '';
let trackedOnly = false;
// The groups the user folded or opened without a search, and those of the search typed (Decision 18)
let opened = new Map();
let searchOpened = new Map();
// The batch scan running: null, or { total, done, stopping }
let scan = null;
const inFlight = new Set();
const failed = new Set();
// The repositories ticked while their mapping was unknown: their Jira projects
// tick when a scan of them lands, the tick's own or a batch's (Decision 14)
const awaiting = new Set();
let saving = false;
let reading = false;
// Bumped by each catalogue read: an answer a later read overtook is dropped
let readGeneration = 0;
// The kind of the message shown: 'success', 'error' or null
let messageKind = null;

const byId = id => document.getElementById(id);

// ------------------------------------------------------------------ nodes

function iconNode(className) {
    const icon = document.createElement('i');
    icon.className = className;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
}

function textNode(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
}

// A text written again only when it changed: a status region would announce it again
function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

function noResultsNode() {
    return textNode('div', 'admin-no-results', 'No results');
}

// ---------------------------------------------------------------- message

/**
 * The message above the lists, as nodes: its icon, its text and, after a
 * Save, the link back to the dashboard (returned, null without one)
 */
function showMessage(text, kind, link = null) {
    const message = byId('adminMessage');
    const nodes = [iconNode(kind === 'success' ? 'fas fa-check-circle' : 'fas fa-exclamation-triangle'), text];
    let anchor = null;
    if (link) {
        anchor = document.createElement('a');
        anchor.className = 'admin-message-link';
        anchor.href = link.href;
        anchor.append(iconNode('fas fa-arrow-left'), link.text);
        nodes.push(anchor);
    }
    message.className = `admin-message ${kind}`;
    message.replaceChildren(...nodes);
    message.hidden = false;
    messageKind = kind;
    return anchor;
}

function hideMessage() {
    const message = byId('adminMessage');
    message.hidden = true;
    message.replaceChildren();
    messageKind = null;
}

function pauseText(rateLimitedUntil, then, thenWithoutEnd = then) {
    const end = parsePauseEnd(rateLimitedUntil);
    // no end: the pause ended between the answer and its reading
    if (end === 0) return `Atlassian paused the dashboard's requests: ${thenWithoutEnd}`;
    return `Atlassian paused the dashboard's requests until ${formatPauseEnd(end)}: ${then}`;
}

// The JSON of an answer, or {} when it has none
async function readBody(response) {
    try {
        return await response.json();
    } catch (error) {
        return {};
    }
}

// ------------------------------------------------------------------ focus

// A control a render replaces, by what names it in the next render
function describeControl(element) {
    if (!(element instanceof HTMLElement)) return null;
    if (element.matches('input[type="checkbox"][data-kind]')) return { type: 'checkbox', kind: element.dataset.kind, name: element.value };
    if (element.matches('.admin-group-toggle')) return { type: 'toggle', key: element.dataset.group };
    if (element.matches('[data-scan-group]')) return { type: 'groupScan', key: element.dataset.scanGroup };
    if (element.matches('.admin-row-scan')) return { type: 'rowScan', name: element.dataset.scan };
    return null;
}

const findIn = (container, selector, matches) => [...container.querySelectorAll(selector)].find(matches) ?? null;

function controlOf(control) {
    const groups = byId('repositoryGroups');
    switch (control.type) {
        case 'checkbox': return findIn(control.kind === 'repositories' ? groups : byId('jiraProjectOptions'), 'input[type="checkbox"]', input => input.value === control.name);
        case 'toggle': return findIn(groups, '.admin-group-toggle', button => button.dataset.group === control.key);
        case 'groupScan': return findIn(groups, '[data-scan-group]', button => button.dataset.scanGroup === control.key);
        case 'rowScan': return findIn(groups, '.admin-row-scan', button => button.dataset.scan === control.name);
        default: return control.element ?? null;
    }
}

// Where the focus goes when a control refuses it: a row's Scan (hidden out of
// hover and focus, disabled during a scan) to the row's checkbox, a group's
// Scan to the group's toggle
function fallbackOf(control) {
    if (control.type === 'rowScan') return { type: 'checkbox', kind: 'repositories', name: control.name };
    if (control.type === 'groupScan') return { type: 'toggle', key: control.key };
    return null;
}

/** Focuses the control, else its fallback: whether one took the focus (a disabled or hidden control refuses it) */
function restoreFocus(control) {
    for (let next = control; next; next = fallbackOf(next)) {
        const element = controlOf(next);
        if (element) {
            element.focus();
            if (document.activeElement === element) return true;
        }
    }
    return false;
}

// No control holds the focus: the page has it, or a control a render disabled
// or hid still does until the browser moves it to the page
function focusLost() {
    const active = document.activeElement;
    return !active || active === document.body || active.disabled === true || Boolean(active.closest('[hidden]'));
}

// ----------------------------------------------------------------- render

const currentOpened = () => (search.trim() ? searchOpened : opened);

function currentGroups(now) {
    return repositoryGroups({ catalogue, draft, changed, search, trackedOnly, opened: currentOpened(), now });
}

function repositoryRowNode(row) {
    const option = document.createElement('div');
    option.className = ['admin-option', row.changed && 'changed', row.neverScanned && 'unscanned'].filter(Boolean).join(' ');
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.kind = 'repositories';
    checkbox.value = row.name;
    checkbox.checked = row.checked;
    label.append(checkbox, ' ', textNode('span', 'admin-option-name', row.name));
    const hint = document.createElement('span');
    hint.className = 'admin-option-hint';
    const origin = inFlight.has(row.name) ? 'scanning…' : failed.has(row.name) ? 'scan failed' : row.origin;
    if (row.keys) hint.append(textNode('span', 'admin-option-keys', row.keys), ' · ');
    hint.append(textNode('span', 'admin-option-origin', origin));
    const scanButton = document.createElement('button');
    scanButton.type = 'button';
    scanButton.className = 'link-button admin-row-scan';
    scanButton.dataset.scan = row.name;
    scanButton.setAttribute('aria-label', `Scan ${row.name}`);
    scanButton.append(iconNode('fas fa-sync-alt'), 'Scan');
    scanButton.disabled = scan !== null || inFlight.has(row.name);
    option.append(label, hint, scanButton);
    return option;
}

function groupNode(group) {
    const container = document.createElement('div');
    container.className = 'admin-group';
    const head = document.createElement('div');
    head.className = 'admin-group-head';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'admin-group-toggle';
    toggle.setAttribute('aria-expanded', String(group.open));
    toggle.dataset.group = group.key;
    toggle.append(iconNode(group.open ? 'fas fa-caret-down' : 'fas fa-caret-right'));
    // The group of the repositories without a Bitbucket project has no key
    // The spaces are not drawn in a flex box, but make the button's name "SEC_CORE SECollab Core"
    if (group.key) toggle.append(textNode('span', 'admin-group-key', group.key), ' ');
    toggle.append(textNode('span', 'admin-group-name', group.name));
    const count = textNode('span', 'admin-group-count', `${group.ticked} of ${group.total} tracked`);
    if (group.changedCount > 0) count.append(textNode('span', 'admin-group-changed', ` · ${group.changedCount} changed`));
    head.append(toggle, count);
    if (group.scan.length > 0) {
        const scanButton = textNode('button', 'button admin-scan-button', groupScanText(group.scan.length));
        scanButton.type = 'button';
        scanButton.dataset.scanGroup = group.key;
        scanButton.setAttribute('aria-label', `${groupScanText(group.scan.length)} in ${group.key || group.name}`);
        scanButton.disabled = scan !== null;
        head.append(scanButton);
    }
    container.append(head);
    if (group.open) {
        const options = document.createElement('div');
        options.className = 'admin-group-options';
        options.append(...group.repositories.map(repositoryRowNode));
        container.append(options);
    }
    return container;
}

function jiraRowNode(row) {
    const label = document.createElement('label');
    label.className = row.changed ? 'admin-option changed' : 'admin-option';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.kind = 'jiraProjects';
    checkbox.value = row.key;
    checkbox.checked = row.checked;
    label.append(checkbox, ' ', textNode('span', 'admin-option-key', row.key), ' ', textNode('span', 'admin-option-jira-name', row.name), ' ', textNode('span', 'admin-option-hint', row.hint));
    return label;
}

function renderScanBar(now) {
    const recentButton = byId('recentScan');
    const text = recentScanText(recentScan(catalogue, now));
    setText(recentButton, text);
    recentButton.hidden = text === '';
    recentButton.disabled = scan !== null;
    byId('scanProgress').hidden = scan === null;
    if (scan) {
        setText(byId('scanProgressText'), scan.stopping ? 'Stopping after the scan in flight…' : `Scanning ${scan.done} of ${scan.total}…`);
        const bar = byId('scanProgressBar');
        bar.max = scan.total;
        bar.value = scan.done;
        byId('scanStop').disabled = scan.stopping;
    }
}

/**
 * Draws the page from the state; nothing before the first catalogue. The
 * control holding the focus in the lists is focused again in the new lists
 */
function render() {
    if (!catalogue) return;
    const focused = describeControl(document.activeElement);
    const now = Date.now();
    if (!reading) setText(byId('catalogueAge'), catalogueAgeText(catalogue.readAt, now));
    const note = missingNote(catalogue);
    const noteElement = byId('missingNote');
    noteElement.hidden = note === null;
    setText(noteElement, note ?? '');
    setText(byId('repositoriesCount'), `${draft.repositories.length} of ${catalogue.repositories.length} tracked`);
    setText(byId('jiraProjectsCount'), `${draft.jiraProjects.length} of ${catalogue.jiraProjects.length} tracked`);
    const groups = currentGroups(now);
    byId('repositoryGroups').replaceChildren(...(groups.length > 0 ? groups.map(groupNode) : [noResultsNode()]));
    const rows = jiraRows({ catalogue, universe, draft, changed, search, trackedOnly });
    byId('jiraProjectOptions').replaceChildren(...(rows.length > 0 ? rows.map(jiraRowNode) : [noResultsNode()]));
    renderScanBar(now);
    setText(byId('unsavedSummary'), unsavedSummary(saved, draft));
    const unsaved = isUnsaved(saved, draft);
    byId('discardButton').disabled = !unsaved;
    byId('saveButton').disabled = !unsaved || saving;
    // A control the lists no longer show: the search box, rather than the page
    if (focused && !restoreFocus(focused)) byId('adminSearch').focus();
}

// -------------------------------------------------------------- catalogue

// A catalogue read: the first sets the saved set and the draft; a later one
// (Refresh, after a Save) the saved set, the draft keeping its names the
// catalogue still has
function adoptCatalogue(next) {
    const first = catalogue === null;
    catalogue = next;
    universe = adminUniverse(catalogue);
    const sets = trackedSets(catalogue);
    saved = sets.saved;
    if (first) {
        draft = sets.draft;
    } else {
        const known = {
            repositories: new Set(catalogue.repositories.map(repository => repository.name)),
            jiraProjects: new Set(catalogue.jiraProjects.map(project => project.key))
        };
        draft = Object.fromEntries(kinds.map(kind => [kind, draft[kind].filter(name => known[kind].has(name))]));
    }
    changed = noChange();
    // A Save's message stays: this read follows it
    if (messageKind === 'error') hideMessage();
}

async function loadCatalogue({ refresh = false } = {}) {
    const age = byId('catalogueAge');
    const refreshButton = byId('catalogueRefresh');
    const refreshHadFocus = document.activeElement === refreshButton;
    const generation = ++readGeneration;
    reading = true;
    setText(age, 'Reading the catalogue…');
    refreshButton.disabled = true;
    let next = null;
    let failure = null;
    try {
        const response = await apiFetch(refresh ? '/api/catalogue?refresh=1' : '/api/catalogue');
        if (!response) {
            failure = staleText;
        } else if (response.status === 503) {
            failure = pauseText((await readBody(response)).rateLimitedUntil, 'the catalogue can be read after that.', 'the catalogue can be read again in a few minutes.');
        } else if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        } else {
            next = await response.json();
        }
    } catch (error) {
        console.error('Error reading the catalogue:', error);
        failure = 'Could not read the catalogue. Refresh to try again.';
    }
    // A read started meanwhile (a Save's after a Refresh) answers for both
    if (generation !== readGeneration) return;
    if (failure) showMessage(failure, 'error');
    reading = false;
    refreshButton.disabled = false;
    // On a failure the lists shown stay (a refresh during a pause answers 503)
    if (next) adoptCatalogue(next);
    if (catalogue) render();
    else setText(age, 'Catalogue not read');
    // Refresh was disabled while reading, which drops its focus to the page
    if (refreshHadFocus && focusLost()) refreshButton.focus();
}

// ------------------------------------------------------------------ ticks

// The names of each kind whose state differs between two drafts (selection-panel.js's, written again here)
function changedNames(before, after) {
    return Object.fromEntries(kinds.map(kind => {
        const was = new Set(before[kind]);
        const is = new Set(after[kind]);
        return [kind, new Set([...was, ...is].filter(name => was.has(name) !== is.has(name)))];
    }));
}

const mappingOf = name => catalogue.repositories.find(repository => repository.name === name)?.mapping;

// A tick: the linked ticks on the draft; the names it changed besides the one
// clicked are highlighted. A repository whose mapping is unknown waits for it,
// scanned at once unless a batch scans it now (its answer serves the tick)
function tick(kind, name, checked) {
    const before = draft;
    if (kind === 'repositories') {
        draft = checked ? tickRepository(draft, name, universe) : untickRepository(draft, name, universe);
    } else {
        draft = checked ? tickJiraProject(draft, name, universe) : untickJiraProject(draft, name);
    }
    changed = changedNames(before, draft);
    changed[kind].delete(name);
    hideMessage();
    render();
    if (kind !== 'repositories') return;
    if (!checked) {
        awaiting.delete(name);
    } else if (mappingOf(name) === null) {
        awaiting.add(name);
        if (!inFlight.has(name)) scanOne(name);
    }
}

// ------------------------------------------------------------------ scans

// The answer's mappings into the catalogue. A repository waiting for its
// mapping that the draft still ticks then ticks its Jira projects, which are
// highlighted as a tick's would be. A failed scan leaves it waiting for the next
function adoptScanned(scanned) {
    catalogue = applyScan(catalogue, scanned);
    universe = adminUniverse(catalogue);
    const landed = Object.keys(scanned);
    for (const name of landed) failed.delete(name);
    const ticked = landed.filter(name => awaiting.has(name) && draft.repositories.includes(name));
    for (const name of landed) awaiting.delete(name);
    if (ticked.length === 0) return;
    const before = draft;
    for (const name of ticked) draft = tickRepository(draft, name, universe);
    changed = changedNames(before, draft);
    for (const name of ticked) changed.repositories.delete(name);
}

/**
 * Scans the names (one request) and applies what it read: whether it
 * succeeded. A failure shows its message: the caller stops. `before` is the
 * count a batch scan already scanned, for the pause's message
 */
async function postScan(names, before = 0) {
    for (const name of names) inFlight.add(name);
    render();
    try {
        const response = await apiFetch('/api/scan', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ repositories: names }) });
        if (!response) {
            showMessage(staleText, 'error');
            return false;
        }
        const body = await readBody(response);
        if (response.status === 503) {
            const scanned = body.scanned ?? {};
            adoptScanned(scanned);
            for (const name of body.failed ?? []) failed.add(name);
            showMessage(pauseText(body.rateLimitedUntil, `the scan stopped, ${repositoriesPhrase(before + Object.keys(scanned).length)} scanned.`), 'error');
            return false;
        }
        if (!response.ok) {
            showMessage(`Could not scan: ${body.error ?? `HTTP ${response.status}`}`, 'error');
            return false;
        }
        adoptScanned(body.scanned);
        const failedNames = new Set(body.failed);
        for (const name of names) {
            if (failedNames.has(name)) failed.add(name);
            else failed.delete(name);
        }
        return true;
    } catch (error) {
        console.error('Error scanning:', error);
        showMessage(`Could not scan: ${error.message}`, 'error');
        return false;
    } finally {
        for (const name of names) inFlight.delete(name);
    }
}

// Where the focus goes back after a batch scan: the button that started it
function scanOrigin(button) {
    return describeControl(button) ?? { type: 'element', element: button };
}

/**
 * A batch scan (Decision 15): batches of 5 names, one request at a time, so
 * the progress moves and Stop takes effect after the batch in flight
 */
async function runScan(names, origin) {
    if (scan || names.length === 0) return;
    const back = scanOrigin(origin);
    const onScanButton = Boolean(document.activeElement?.matches?.('.admin-scan-button, .admin-row-scan'));
    scan = { total: names.length, done: 0, stopping: false };
    render();
    // The scan buttons are disabled now: Stop takes the focus
    if (onScanButton) byId('scanStop').focus();
    for (const batch of scanBatches(names)) {
        if (scan.stopping) break;
        if (!(await postScan(batch, scan.done))) break;
        scan.done += batch.length;
    }
    scan = null;
    render();
    // Stop is hidden now: the focus goes back to where the scan started, else the search box
    if (focusLost() && !restoreFocus(back)) byId('adminSearch').focus();
}

// A tick's own scan (Decision 14): sent at once, outside the batches; its
// answer ticks the Jira projects of the repository still ticked (adoptScanned)
async function scanOne(name) {
    await postScan([name]);
    render();
}

// ------------------------------------------------------------------- save

async function save() {
    if (saving) return;
    saving = true;
    render();
    let link = null;
    try {
        const response = await apiFetch('/api/tracked', { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(draft) });
        if (!response) {
            showMessage(staleText, 'error');
        } else {
            const body = await readBody(response);
            if (response.ok) {
                // At once: the footer, Save and the question before leaving follow without waiting for a read
                saved = { repositories: body.repositories.map(repository => repository.name), jiraProjects: body.jiraProjects };
                link = showMessage(savedText(body, new Date()), 'success', { href: byId('dashboardLink').getAttribute('href'), text: 'Dashboard' });
            } else if (response.status === 400 && body.name) {
                showMessage(`${body.name} is not in the catalogue any more: refresh the catalogue, then save again.`, 'error');
            } else if (response.status === 503) {
                showMessage(pauseText(body.rateLimitedUntil, 'save again after that.', 'save again in a few minutes.'), 'error');
            } else {
                showMessage(`Could not save: ${body.error ?? `HTTP ${response.status}`}`, 'error');
            }
        }
    } catch (error) {
        console.error('Error saving:', error);
        showMessage(`Could not save: ${error.message}`, 'error');
    }
    saving = false;
    render();
    // Save was disabled while saving, which drops its focus to the page: the
    // link back after a Save (Save is disabled now), else Save again
    if (focusLost()) (link ?? byId('saveButton')).focus();
    // The tracked flags and the missing names of the catalogue (cached: no Atlassian request)
    if (link) loadCatalogue();
}

// Back to the set saved (after a Save, the answer's, even when the read after
// it failed), without the names the catalogue lacks (Decision 16)
function discard() {
    const missing = { repositories: new Set(catalogue.missing.repositories), jiraProjects: new Set(catalogue.missing.jiraProjects) };
    draft = Object.fromEntries(kinds.map(kind => [kind, saved[kind].filter(name => !missing[kind].has(name)).sort()]));
    awaiting.clear();
    changed = noChange();
    hideMessage();
    render();
    // Discard is disabled now
    byId('adminSearch').focus();
}

// ------------------------------------------------------------------ start

function handleGroupsClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest('.admin-group-toggle, [data-scan-group], .admin-row-scan');
    if (!button || button.disabled) return;
    if (button.matches('.admin-group-toggle')) {
        currentOpened().set(button.dataset.group, button.getAttribute('aria-expanded') !== 'true');
        render();
    } else if (button.matches('[data-scan-group]')) {
        const group = currentGroups(Date.now()).find(candidate => candidate.key === button.dataset.scanGroup);
        runScan(group?.scan ?? [], button);
    } else {
        runScan([button.dataset.scan], button);
    }
}

function handleTick(event) {
    const checkbox = event.target;
    if (!(checkbox instanceof HTMLInputElement) || checkbox.type !== 'checkbox' || !checkbox.dataset.kind) return;
    tick(checkbox.dataset.kind, checkbox.value, checkbox.checked);
}

function start() {
    initializeTheme();
    initializeHelpModal();
    initializePageUpdatedButton({ title: reloadTitle });
    // The dashboard view the gear was clicked from (Decision 19)
    byId('dashboardLink').href = dashboardHref(readSessionStorage(DASHBOARD_VIEW_STORAGE_KEY), window.location.origin);

    const searchInput = byId('adminSearch');
    const trackedOnlyCheckbox = byId('trackedOnly');
    // A reload may restore the controls' state: the page starts from it
    search = searchInput.value;
    trackedOnly = trackedOnlyCheckbox.checked;
    searchInput.addEventListener('input', () => {
        search = searchInput.value;
        searchOpened = new Map();
        render();
    });
    trackedOnlyCheckbox.addEventListener('change', () => {
        trackedOnly = trackedOnlyCheckbox.checked;
        render();
    });
    byId('catalogueRefresh').addEventListener('click', () => {
        if (!reading) loadCatalogue({ refresh: true });
    });
    byId('repositoryGroups').addEventListener('change', handleTick);
    byId('jiraProjectOptions').addEventListener('change', handleTick);
    byId('repositoryGroups').addEventListener('click', handleGroupsClick);
    byId('recentScan').addEventListener('click', event => {
        runScan(recentScan(catalogue, Date.now()).names, event.currentTarget);
    });
    byId('scanStop').addEventListener('click', () => {
        if (!scan) return;
        scan.stopping = true;
        render();
    });
    byId('saveButton').addEventListener('click', save);
    byId('discardButton').addEventListener('click', discard);
    // 3A: the browser's own question before leaving with unsaved changes
    window.addEventListener('beforeunload', event => {
        if (catalogue && isUnsaved(saved, draft)) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    loadCatalogue();
    // The ages (Decision 22)
    setInterval(render, 60000);
}

document.addEventListener('DOMContentLoaded', start);
