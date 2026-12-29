import { initializeFilter, filterBranches, countActiveFilters } from './app-filter.js';
import { renderRepositories, renderOrphanedIssues, initializePopovers, treeRelatedPullRequests } from './app-render.js';
import { issueLinkStorageKey, issueLinkOptions, readIssueLinkPhrases, mergeIssueLinkPhrases } from './issue-links.js';
import { readStorage, writeStorage, takeSessionStorage } from './local-storage.js';
import { initializeSyncControls, resetSyncStatuses, syncStatusesLoaded, loadedSyncStatuses, syncPauseEnd, applySyncStatuses, updateSyncControls } from './app-sync.js';
import { createMultiSelect, getMultiSelect } from './multi-select.js';
import { handleCopyClick } from './copy-branch.js';
import { handleTreeClick, captureToggleStates, restoreToggleStates, storedToggleStates, storeToggleStates, pruneStoredToggleStates, migrateCollapseStates, onFoldChange, unfoldToRow } from './tree-toggle.js';
import { handleTreeKey, captureFocusedRow, restoreFocusedRow, paintSelectedRow, markSelectedRow, rowOf, rowKey } from './tree-keyboard.js';
import { SAVED_NOTICE_STORAGE_KEY, initializeAppShell, updateDocumentTitle, closeSidebarDrawer, updateActiveFilterBadge, setToolbarVisible, showPartialDataIndicator } from './app-shell.js';
import { filtersFromUrl, urlWithFilters, filtersKeptOverGaps, selectedFromUrl, urlWithSelection } from './app-url.js';
import { selectionFromUrl, urlWithViewSelection, selectionKey, isEmptySelection, selectionQuery, selectionTitle, selectionPhrase, trackedNamesChanged } from './selection.js';
import { createSelectionPanel } from './selection-panel.js';
import { multiSelectFilters, defaultFilters, singleValueFilters, applyFilterRequirements, readSingleValueControls, writeSingleValueControls } from './filter-registry.js';
import { readProjectResponse, pauseEndAfter, pausedStateText, failedDuringPauseText, showPauseIndicator } from './atlassian-pause.js';
import { apiFetch, pageIsStale, pageUpdatedStateText, initializePageUpdatedButton } from './page-updated.js';
import { defaultSetup } from './setup-rules.mjs';

// The tracked repositories and Jira projects, the body of /api/tracked (then
// the tracked set every answer with data carries, adoptTracked); null until it answers
let tracked = null;
// The setup of the person (/api/setup), read once at the load with the tracked set; it decides the actions of its rows
let setup = defaultSetup;
// The selection shown (selection.js), null when nothing is selected
let currentSelection = null;
// The banner control choosing the selection (selection-panel.js)
let selectionPanel = null;
// The filters, in the shape of defaultFilters(): what the controls show, what
// the URL carries and what the filter pass applies
let filters = defaultFilters();
let currentApiResult = null;
let reloadInterval = null;
// The end of the server's Atlassian pause (epoch ms), 0 when none is known
// ahead: it belongs to the server, not to a selection, so it is kept across
// selection changes (see pauseEndAfter)
let pausedUntil = 0;
// Just after the end of the pause, independent of the periodic checks: hides
// the indicator and, while the checks run, checks at once
let pauseEndTimer = null;
// Counts the selection changes: a load or a check compares it after its fetch,
// so the answer of a fetch started before a later change is dropped, even when
// the change came back to the same selection (Back then Forward)
let loadGeneration = 0;
// While a selection load is in flight no check is sent: it would build the same
// data again and could paint over the loading message
let selectionLoading = false;
// While checkTrackedSet's read of /api/tracked is in flight, another call does nothing
let trackedCheckInFlight = false;
// The rows the last filter pass left displayed, in document order: where j and k go (tree-keyboard.js)
let treeRows = [];
// The phrases of the Jira issue links drawn under each issue (the Links
// setting, issue-links.js): read once from localStorage, the default when
// nothing is stored, written only when the user changes the control. Not a
// filter: not in the URL, the history, Clear filters or the badge
let issueLinkPhrases = readIssueLinkPhrases(readStorage(issueLinkStorageKey));
// The row the user last selected (its key, the `selected` URL parameter), and
// the row selected: that one when the last pass shows it, the first row shown
// otherwise. Only a selection by the user changes the first (see selectRow)
let wantedRowKey = null;
let selectedRow = null;
// The URL write of a selection waits for the keys to rest (see selectRow)
let selectionWriteTimer = null;
// While a re-render gives the focus back, the focus selects nothing: a refresh never writes the URL
let restoringFocus = false;
// Whether the last click was in the tree's pane: the arrows then move the selection
// with the focus on the page itself; after a click in the sidebar or the banner they scroll it
let lastPointerInTree = true;

const emptySelection = { repositories: [], jiraProjects: [] };

// The names of the selection shown (selection.js): the title of the tab and of the
// pause message, the phrase of the other messages ("all repositories")
const viewTitle = () => selectionTitle(currentSelection ?? emptySelection, tracked);
const viewPhrase = () => selectionPhrase(currentSelection ?? emptySelection, tracked);

// The tracked set is known and holds no repository and no Jira project: the admin page is the way forward
const nothingTracked = () => Boolean(tracked) && tracked.repositories.length === 0 && tracked.jiraProjects.length === 0;

// Runs the filter pass and refreshes everything that depends on it: the
// counters (inside filterBranches), the active-filter badge, the clear button
// and the attention count in the tab title.
function applyFilters() {
    const { attentionCount, shownRows } = filterBranches(filters, loadedSyncStatuses());
    treeRows = shownRows;
    selectedRow = paintSelectedRow(treeRows, wantedRowKey, selectedRow);
    // The selection moved without the user (Back, a filter): a row still holding the focus
    // lets it go, so the keys and the focus a refresh gives back follow the selected row
    const focusedRow = rowOf(document.activeElement);
    if (focusedRow && focusedRow !== selectedRow) document.activeElement.blur();
    updateActiveFilterBadge(countActiveFilters(filters));
    updateDocumentTitle({ view: viewTitle(), attentionCount });
}

// The filter controls are looked up by id (filter-registry.js)
const elementById = id => document.getElementById(id);

// Puts every filter control back to its default without applying anything:
// the search box, the multi-selects and the single-value controls (the Work
// select's disabled state follows the participants in readFilterControls)
function resetFilterControls() {
    const textFilter = document.getElementById('textFilter');
    if (textFilter) textFilter.value = '';
    for (const { elementId } of multiSelectFilters) {
        const multiSelect = getMultiSelect(elementId);
        if (multiSelect) multiSelect.clearAll(false);
    }
    writeSingleValueControls(defaultFilters(), elementById);
}

// Empties the option lists of the multi-selects, and their selections
// (setOptions keeps them), as before the first load; the Links setting's
// too, which then reads "None" while its stored phrases stay (no change
// notified, nothing written)
function clearFilterOptions() {
    for (const { elementId } of multiSelectFilters) {
        const multiSelect = getMultiSelect(elementId);
        if (!multiSelect) continue;
        multiSelect.setOptions([]);
        multiSelect.clearAll(false);
    }
    const issueLinkSelect = getMultiSelect('issueLinkSelect');
    if (issueLinkSelect) {
        issueLinkSelect.setOptions([]);
        issueLinkSelect.setSelectedValues(issueLinkPhrases);
    }
}

// Resets every filter and applies the result once.
// The selection and the loaded SYNC statuses are kept.
function clearAllFilters() {
    resetFilterControls();
    handleFilterChange();
}

// A selection by the user: a key, a click in a row, Tab into a row. The URL
// entry is replaced (no entry per row, like typing in the search box), once
// the keys rest: a held arrow would spend the browser's budget of URL updates.
// A refresh never gets here: the focus it gives back selects nothing
// (restoringFocus), so a refresh never writes the URL (#61)
function selectRow(row) {
    const key = rowKey(row);
    if (key === wantedRowKey && row === selectedRow) return;
    wantedRowKey = key;
    selectedRow = markSelectedRow(row, selectedRow);
    clearTimeout(selectionWriteTimer);
    selectionWriteTimer = setTimeout(writeSelection, 250);
}

function writeSelection() {
    selectionWriteTimer = null;
    try {
        window.history.replaceState(window.history.state, '', urlWithSelection(new URL(window.location), wantedRowKey));
    } catch (error) {
        // Safari's update limit: the address bar catches up at the next write
    }
}

// A selection not written yet: a write of the URL takes it along, Back/Forward drop it
function cancelSelectionWrite() {
    clearTimeout(selectionWriteTimer);
    selectionWriteTimer = null;
}

// Replaces the URL of the entry, for a name of the selection no longer tracked
// or an old `project` parameter dropped. Safari throws past 100 updates per 30
// seconds: the address bar then catches up at the next write
function replaceUrl(url) {
    try {
        window.history.replaceState({}, '', url);
    } catch (error) {
        // Only the address bar lags
    }
}

// The selected row after a selection load or Back/Forward: in the middle of the view
function scrollToSelectedRow() {
    selectedRow?.scrollIntoView({ block: 'center' });
}

// The scroll button of a related pull request's preview: unfolds what hides the row
// (stored like the user's folds), selects it as a click would (the pane's focusin
// listener selects a focused row) and brings it to the middle of the view
function revealRow(row) {
    unfoldToRow(row);
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
}

// Writes the filters (the state unless others are given) and the wanted row to
// the URL; the parameters of the selection stay as they are. `replace` swaps
// the current history entry instead of pushing one: while typing in the search
// box, and when the address bar catches up after a load.
function updateUrlWithFilters({ replace = false, filters: written = filters } = {}) {
    cancelSelectionWrite();
    const url = urlWithSelection(urlWithFilters(new URL(window.location), { filters: written }), wantedRowKey);

    // Update URL without reloading the page. Safari throws past 100 updates
    // per 30 seconds: the URL then catches up on the next change
    try {
        if (replace) {
            window.history.replaceState({}, '', url);
        } else {
            window.history.pushState({}, '', url);
        }
    } catch (error) {
        // The filters are already applied; only the address bar lags
    }
}

// Selects the values a multi-select offers among the given ones, and returns what it kept
function restoreMultiSelect(id, values) {
    const multiSelect = getMultiSelect(id);
    if (!multiSelect) return values;
    multiSelect.setSelectedValues(values);
    return multiSelect.getSelectedValues();
}

// Copies the filters the URL describes into the state and the controls. Runs
// after every render, once every option list is populated, and on Back and
// Forward. Each multi-select keeps only the values its options offer, so a
// stale name in a shared link or an ended sprint is dropped (and cannot leave
// the Work select enabled over an empty selection). SYNC follows the URL only
// while its statuses are loaded: they are fetched on demand, so a reload starts
// at "Show all". The URL holds the trimmed query: while the user is typing the
// box keeps its own content (a re-render must not eat a trailing space); after
// a load (`preferTypedText: false`: page load, Apply in the selection panel,
// Back and Forward) the URL wins, unless the box holds the URL's query with extra
// whitespace, the same filter: a query typed during a page load keeps its
// trailing space.
function restoreFiltersFromUrl({ preferTypedText = true } = {}) {
    const restored = filtersFromUrl(window.location.search);
    for (const { key, elementId } of multiSelectFilters) restored[key] = restoreMultiSelect(elementId, restored[key]);

    const syncSelect = document.getElementById('syncSelect');
    const syncOffered = syncSelect && Array.from(syncSelect.options).some(option => option.value === restored.sync);
    if (!syncStatusesLoaded() || !syncOffered) restored.sync = defaultFilters().sync;
    writeSingleValueControls(restored, elementById);

    const textFilter = document.getElementById('textFilter');
    const typing = textFilter && document.activeElement === textFilter;
    if (typing && (preferTypedText || textFilter.value.trim() === restored.text)) {
        restored.text = textFilter.value;
    } else if (textFilter) {
        textFilter.value = restored.text;
    }

    filters = restored;
    applyFilterRequirements(filters, elementById);
    updateTextFilterClearButton();
}

function initializeSingleValueFilters() {
    for (const { elementId } of singleValueFilters) document.getElementById(elementId)?.addEventListener('change', handleFilterChange);
    applyFilterRequirements(filters, elementById);
}


// The setup of the person, the defaults when it cannot be read: never rejects
async function readSetup() {
    try {
        const response = await apiFetch('/api/setup');
        if (!response) return defaultSetup;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (error) {
        console.error('Error loading the setup:', error);
        return defaultSetup;
    }
}

// The tracked repositories and Jira projects and the setup, then the selection the URL names,
// with the filters it carries. Until they answer the main pane says "Loading…",
// and Back or Forward does nothing: the URL read is the one found then. A name
// no longer tracked, or an old `project` parameter, is dropped from the entry
async function loadTracked() {
    try {
        const [response, readSetupBody] = await Promise.all([apiFetch('/api/tracked'), readSetup()]);
        if (!response) {
            showStateMessage('fas fa-redo', pageUpdatedStateText('the tracked repositories'));
            return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        // Both, before anything is drawn: Back or Forward does nothing until then
        setup = readSetupBody;
        tracked = body;
    } catch (error) {
        console.error('Error loading the tracked repositories:', error);
        showStateMessage('fas fa-exclamation-triangle', 'Could not load the tracked repositories. Reload the page to try again.', 'error');
        return;
    }
    selectionPanel.setTracked(tracked);
    const { selection, rewrite } = selectionFromUrl(window.location.search, tracked);
    if (rewrite) replaceUrl(urlWithViewSelection(new URL(window.location), selection, tracked));
    await loadSelection(selection);
}

// Shows a selection: at page load, on Apply in the panel, on Back and Forward,
// and again after a 404 (refreshTracked). The URL already describes the state
// to reach and is left alone: the render restores the filters it carries, and
// the URL wins over a focused search box (see restoreFiltersFromUrl). With
// nothing selected the option lists and the controls are cleared and nothing
// is fetched; the URL keeps its filters, which the next selection's render
// restores (Decision 11).
async function loadSelection(selection) {
    // The SYNC statuses and the checks belong to the selection being left: a
    // check of the new selection during its load could replace the loading message
    stopPeriodicChecking();
    resetSyncStatuses();
    const generation = ++loadGeneration;
    selectionLoading = false;
    // The row wanted is the URL's (Apply wrote the user's last one there).
    // A refresh does not read it: the state is the user's last selection
    cancelSelectionWrite();
    wantedRowKey = selectedFromUrl(window.location.search);
    selectedRow = null;
    // Nothing is rendered for the selection being loaded: a popstate meanwhile waits for the render
    currentApiResult = null;
    currentSelection = isEmptySelection(selection) ? null : selection;
    selectionPanel.setApplied(selection);
    updateSyncControls();
    updateDocumentTitle({ view: viewTitle(), attentionCount: 0 });
    closeSidebarDrawer();
    // The refresh time and the gaps belong to the data being left
    const lastRefreshElement = document.getElementById('lastRefreshTime');
    if (lastRefreshElement) lastRefreshElement.textContent = '';
    showPartialDataIndicator();

    if (!currentSelection) {
        clearFilterOptions();
        resetFilterControls();
        readFilterControls();
        setToolbarVisible(false);
        showEmptyState();
        applyFilters(); // no tree to filter: refreshes the badge and the tab title
        return;
    }

    showLoadingState();
    selectionLoading = true;
    const result = await fetchData(currentSelection);
    // Back and Forward make quick changes easy: a late response of a load replaced since is dropped
    if (generation !== loadGeneration) return;
    selectionLoading = false;
    // Another load runs: the tracked names changed, and the URL now gives another selection
    if (result.data && adoptTracked(result.data.tracked)) return;
    if (result.notTracked) {
        // Another load runs: of the selection the URL now gives, or a later one
        if (await refreshTracked(currentSelection, generation)) return;
    } else {
        takeAnswer(result);
        if (result.data) renderSelectionLoad(result.data);
    }
    // A hidden tab starts them when it becomes visible again. A 503 whose
    // pause ended while it was on its way: the check is sent at once.
    if (!document.hidden && !result.stale) startPeriodicChecking(Boolean(result.pausedUntil) && !pausedUntil);
}

// Apply in the selection panel: one history entry, with the filters kept and
// the row the user selected last (even one whose write was still waiting),
// then the load of the selection, as from the URL
function applySelection(selection) {
    cancelSelectionWrite();
    try {
        window.history.pushState({}, '', urlWithSelection(urlWithViewSelection(new URL(window.location), selection, tracked), wantedRowKey));
    } catch (error) {
        // Safari's update limit: the address bar catches up at the next write
    }
    loadSelection(selection);
}

// A 404 "Not tracked" of a load or a check: the server's tracked set changed
// since /api/tracked answered (tracked.json edited, the server restarted). The
// tracked set is fetched again and the URL read against it: when it drops a
// name, or gives another selection than the one sent (a bare URL, whose
// "everything" shrank), that selection is loaded, the entry replaced
// (Decision 12). Otherwise the server refuses a name it says it tracks: the
// error message over nothing rendered, a tree shown stays, and the next check
// tries again. Resolves true when another load runs (that one, or a later
// selection change), false when the caller goes on.
async function refreshTracked(sent, generation) {
    try {
        const response = await apiFetch('/api/tracked');
        if (!response) {
            // The server serves another page: its answers are not read
            takeAnswer({ stale: true });
            return false;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        tracked = await response.json();
        selectionPanel.setTracked(tracked);
    } catch (error) {
        console.error('Error loading the tracked repositories:', error);
    }
    if (generation !== loadGeneration) return true;
    const { selection, rewrite } = selectionFromUrl(window.location.search, tracked);
    if (rewrite || selectionKey(selection) !== selectionKey(sent)) {
        if (rewrite) replaceUrl(urlWithViewSelection(new URL(window.location), selection, tracked));
        loadSelection(selection);
        return true;
    }
    console.error(`Error fetching pull requests: the server does not track a name of ${selectionQuery(sent)}`);
    if (!currentApiResult) {
        setToolbarVisible(false);
        showErrorState();
    }
    return false;
}

// The tracked set an answer carries (every answer of /api/pull-requests with
// data, and /api/tracked for checkTrackedSet): a Save in the admin page or a
// restart changes it, and the answers bring it to every open tab (PR 2's final
// review, Minor 2). The panel takes it at once (the mappings are its hints).
// When the names changed, the URL is read against them as after a 404
// (refreshTracked): a name dropped leaves the entry, replaced, never pushed
// (pitfall 10), and a selection other than the one shown (a bare URL whose
// "everything" grew or shrank) is loaded (Decision 6). Returns true when
// another load runs; false for an answer without a tracked set, for unchanged
// names, and for names whose change leaves the selection as it is (with
// nothing selected, the message is painted again for the new set).
function adoptTracked(next) {
    if (!Array.isArray(next?.repositories) || !Array.isArray(next?.jiraProjects)) return false;
    const changed = trackedNamesChanged(tracked, next);
    tracked = next;
    selectionPanel.setTracked(tracked);
    if (!changed) return false;
    const { selection, rewrite } = selectionFromUrl(window.location.search, tracked);
    // Nothing selected counts as the empty selection, '|'
    if (!rewrite && selectionKey(selection) === selectionKey(currentSelection ?? emptySelection)) {
        // Still nothing selected (`?repository=`): the message follows the tracked set, nothing tracked or nothing selected
        if (!currentSelection) showEmptyState();
        return false;
    }
    if (rewrite) replaceUrl(urlWithViewSelection(new URL(window.location), selection, tracked));
    loadSelection(selection);
    return true;
}

// No check runs without a selection, so a tab with nothing tracked reads the
// tracked set when it is shown again (Decision 21): a Save made in another tab
// reaches it. One read at a time; the answer of a stale page, a refusal and an
// answer a load made late (pitfall 9) are dropped. Unchanged names do nothing:
// the message, and the focus on its link, stay; changed ones load the
// selection the URL now gives (adoptTracked).
async function checkTrackedSet() {
    if (trackedCheckInFlight) return;
    trackedCheckInFlight = true;
    const generation = loadGeneration;
    try {
        const response = await apiFetch('/api/tracked');
        // The server serves another page: its answers are not read, the banner offers the reload
        if (!response) return;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const answer = await response.json();
        if (generation !== loadGeneration) return;
        adoptTracked(answer);
    } catch (error) {
        console.error('Error checking the tracked repositories:', error);
    } finally {
        trackedCheckInFlight = false;
    }
}

// The address bar catches up with the filters the render validated, without
// a new entry. Over partial data the filters a gap feeds keep the values of
// the URL: the epic, story or sprint the data lacks stays there, and the next
// complete render restores it (#91)
function catchUpUrl() {
    const written = filtersKeptOverGaps(filters, filtersFromUrl(window.location.search), currentApiResult.incomplete);
    updateUrlWithFilters({ replace: true, filters: written });
}

// The first render of a selection: by its load, or by a later check when the
// load got no data (a failure, or the Atlassian pause). A load is always from
// the URL: it wins over a focused search box (see restoreFiltersFromUrl)
function renderSelectionLoad(data) {
    renderEverything(data, { preferTypedText: false });
    catchUpUrl();
    scrollToSelectedRow();
}

// Takes the server's pause from an answer of a load or a check (see
// pauseEndAfter); when the answer has no data and nothing is rendered, paints its
// message: the pause while it is ahead, a failure otherwise. The
// message follows the answer, the indicator the server: a failure during a
// pause still says "Could not load", with the time of the next check. An
// answer of a server serving another page is not read (#125): the checks
// stop, the tree shown stays, the banner offers the reload.
function takeAnswer(result) {
    if (result.stale) {
        stopPeriodicChecking();
        // The page reads nothing more, so it says nothing of the server's pause either
        setPause(0);
        updateSyncControls();
        if (!currentApiResult) {
            // Nothing to restore against: the options of the selection left must not be offered for this one
            clearFilterOptions();
            setToolbarVisible(false);
            showStateMessage('fas fa-redo', pageUpdatedStateText(viewPhrase()));
        }
        return;
    }
    setPause(pauseEndAfter(pausedUntil, result));
    if (result.data || currentApiResult) return;
    setToolbarVisible(false);
    // A 503 that arrived after the end of its pause is a failure: setPause dropped the end
    if (result.pausedUntil && pausedUntil) {
        showPausedState();
    } else {
        showErrorState();
    }
}

// Back and Forward: the page follows the URL, never the other way round.
// Another selection (or none): load it, the render restores the filters of
// that URL. Same selection: the filters are restored from the URL and
// applied, then the URL is replaced with what was kept, as a selection load
// does after its render (a value the options no longer offer since a refresh
// is dropped from the entry, except in a filter a gap of the data feeds).
// Nothing here pushes a history entry; a name no longer tracked is dropped
// from the entry. Browsers no longer fire popstate on page load.
function handlePopState() {
    // A selection not written yet belongs to the entry left
    cancelSelectionWrite();
    // Before /api/tracked answers nothing is shown: loadTracked reads the URL it finds then
    if (!tracked) return;
    const { selection, rewrite } = selectionFromUrl(window.location.search, tracked);
    if (rewrite) replaceUrl(urlWithViewSelection(new URL(window.location), selection, tracked));
    // Nothing selected counts as the empty selection, '|'
    if (selectionKey(selection) !== selectionKey(currentSelection ?? emptySelection)) {
        loadSelection(selection);
        return;
    }
    // The row wanted is the entry's, rendered or not: the next render selects it and writes it back
    wantedRowKey = selectedFromUrl(window.location.search);
    // Nothing rendered (loading, or the last load failed): the next render restores the filters from the URL
    if (!currentApiResult) return;
    const selectedBefore = selectedRow;
    restoreFiltersFromUrl({ preferTypedText: false });
    applyFilters();
    catchUpUrl();
    if (selectedRow !== selectedBefore) scrollToSelectedRow();
}

// Messages shown in the main pane instead of the tree. Built with DOM nodes so
// repository names and Jira project keys never go through innerHTML. An
// action ({ href, text }) is a link styled as the primary button after the
// text, its address and text set as such (no markup).
function showStateMessage(iconClass, text, modifier = '', action = null) {
    const message = document.createElement('div');
    message.className = `state-message ${modifier}`.trim();
    const icon = document.createElement('i');
    icon.className = iconClass;
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = text;
    message.append(icon, label);
    if (action) {
        const link = document.createElement('a');
        link.className = 'button button-primary state-message-action';
        link.href = action.href;
        link.textContent = action.text;
        message.append(link);
    }
    document.getElementById('pull-requests').replaceChildren(message);
}

// Nothing selected; with nothing tracked, the admin page is the only way forward (Decision 21)
function showEmptyState() {
    if (nothingTracked()) {
        showStateMessage('fas fa-cog', 'No repository or Jira project is tracked yet. Choose the ones to follow in the admin page.', '', { href: 'admin.html', text: 'Choose what to track' });
        return;
    }
    showStateMessage('fas fa-code-branch', 'Choose repositories or Jira projects to display their pull requests');
}

function showLoadingState() {
    showStateMessage('fas fa-spinner fa-spin', `Loading ${viewPhrase()}…`);
}

// The checks are skipped during a pause: the next one is at its end
function showErrorState() {
    const phrase = viewPhrase();
    const text = pausedUntil ? failedDuringPauseText(phrase, pausedUntil) : `Could not load ${phrase}. The next automatic check will retry.`;
    showStateMessage('fas fa-exclamation-triangle', text, 'error');
}

function showPausedState() {
    showStateMessage('fas fa-hourglass-half', pausedStateText(viewTitle(), pausedUntil));
}

// Copies the filter controls into the filters object and refreshes the
// controls that depend on them (the Work select, the clear button)
function readFilterControls() {
    const read = defaultFilters();
    const textFilter = document.getElementById('textFilter');
    read.text = textFilter ? textFilter.value : '';
    for (const { key, elementId } of multiSelectFilters) {
        const multiSelect = getMultiSelect(elementId);
        read[key] = multiSelect ? multiSelect.getSelectedValues() : [];
    }
    readSingleValueControls(read, elementById);
    filters = read;
    applyFilterRequirements(filters, elementById);
    updateTextFilterClearButton();
}

function handleFilterChange() {
    readFilterControls();
    applyFilters();
    updateUrlWithFilters();
}

// Typing in the search box: same path, but the URL entry is replaced so the
// history does not gain an entry per keystroke
function handleTextFilterInput() {
    readFilterControls();
    applyFilters();
    updateUrlWithFilters({ replace: true });
}

// After a SYNC load, successful or not: the SYNC filter is only meaningful
// while statuses are loaded (a first load may have failed), and the filters
// run again so a selected SYNC filter uses the new statuses
function handleSyncLoadEnd() {
    if (!syncStatusesLoaded()) filters.sync = defaultFilters().sync;
    applyFilters();
    // A 429 of the SYNC load pauses every Atlassian request: the banner shows it now, not at the next check
    const syncPause = syncPauseEnd();
    if (syncPause > Math.max(pausedUntil, Date.now())) setPause(syncPause);
}

function updateTextFilterClearButton() {
    const clearButton = document.getElementById('textFilterClear');
    if (clearButton) clearButton.hidden = filters.text === '';
}

function initializeTextFilter() {
    const textFilter = document.getElementById('textFilter');
    const clearButton = document.getElementById('textFilterClear');
    if (!textFilter) return;
    textFilter.addEventListener('input', handleTextFilterInput);
    textFilter.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (textFilter.value !== '') {
            // Clear on Escape; the app shell leaves Escape to a filled text box
            event.preventDefault();
            textFilter.value = '';
            handleTextFilterInput();
        } else {
            textFilter.blur();
        }
    });
    if (clearButton) {
        clearButton.addEventListener('click', () => {
            textFilter.value = '';
            handleTextFilterInput();
            textFilter.focus();
        });
    }
}

// Function to format the refresh time
function formatRefreshTime(isoString) {
    const date = new Date(isoString);
    const options = {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    };
    return `Last refreshed: ${date.toLocaleString(undefined, options)}`;
}

// The collapse state of the tree shown, kept for the next page load (#142),
// after the user folds or unfolds. Only over the selection's tree: during its
// load the pane shows a message, and storing that would unfold its stored folds
function saveCollapseState() {
    if (currentSelection && currentApiResult) storeToggleStates();
}

function renderEverything(apiResult, { preferTypedText = true } = {}) {
    if (!currentSelection) {
        return;
    }

    // The folds to put back: the tree's own across a refresh, the stored ones
    // at the selection's first render, which replaces a message (#142)
    const toggleStates = currentApiResult ? captureToggleStates() : storedToggleStates();
    const container = document.getElementById('pull-requests');
    // The focus is lost with the rows it was in: the row is focused again after the pass
    const focusedRow = captureFocusedRow(container, document.activeElement);

    currentApiResult = apiResult;
    const filterIndex = initializeFilter(currentApiResult);

    // The pull requests of each issue the tree shows: the "see" lists of the cards and the "#"
    // links of the link lines, the orphaned issues' included
    const related = treeRelatedPullRequests(currentApiResult.pullRequests, currentApiResult.jiraIssuesMap);

    // Create main content, with the issue links of the phrases the Links setting ticked,
    // and the no-match message whenever there is a row to filter (F4.14)
    const mainContent = renderRepositories(
        currentApiResult.pullRequests,
        currentApiResult.jiraIssuesMap,
        currentApiResult.jiraIssuesDetails,
        currentApiResult.jiraSiteName,
        { linkPhrases: issueLinkPhrases, related, hasOrphanedIssues: currentApiResult.orphanedIssues?.length > 0, setup }
    );

    // Add orphaned issues section (a repository block, filtered with the tree)
    const orphanedIssuesHtml = renderOrphanedIssues(currentApiResult.orphanedIssues, currentApiResult.jiraSiteName, { linkPhrases: issueLinkPhrases, related });

    // Combine content
    container.innerHTML = mainContent + orphanedIssuesHtml;
    // Nothing open in the selection (a Jira project without an issue in review, a
    // repository without a pull request): a message where the pane would be blank.
    // The filters stay usable, and the message stays through their changes
    if (currentApiResult.pullRequests.length === 0 && !(currentApiResult.orphanedIssues?.length > 0)) {
        showStateMessage('fas fa-inbox', `No open pull request or issue in review in ${viewPhrase()}`);
    }

    // Restore toggle states after rendering; the stored ones lose the keys gone from the tree
    restoreToggleStates(toggleStates);
    pruneStoredToggleStates({ selectedRepositories: currentSelection.repositories, trackedRepositories: tracked.repositories.map(repository => repository.name) });

    // Re-paint the last loaded SYNC statuses (without fetching them again); the
    // filters read the statuses themselves, so the order does not matter
    applySyncStatuses();
    // Reflect the current SYNC load state (statuses are only fetched on demand)
    updateSyncControls();
    // The option lists come from the index, under the registry keys
    for (const { key, elementId } of multiSelectFilters) {
        const multiSelect = getMultiSelect(elementId);
        if (multiSelect) multiSelect.setOptions(filterIndex[key]);
    }
    // The Links setting offers the phrases of this selection's links; it shows the
    // ticked ones it offers, while the others stay stored (never written here)
    const issueLinkSelect = getMultiSelect('issueLinkSelect');
    if (issueLinkSelect) {
        issueLinkSelect.setOptions(issueLinkOptions([...currentApiResult.jiraIssuesDetails, ...(currentApiResult.orphanedIssues ?? [])]));
        issueLinkSelect.setSelectedValues(issueLinkPhrases);
    }

    // Every option list is populated: restore the filters from the URL (see restoreFiltersFromUrl for preferTypedText) and apply them once
    restoreFiltersFromUrl({ preferTypedText });
    applyFilters();
    // The focus is given back to the selected row only: a refresh must not select another (selectRow would write the URL)
    if (selectedRow && focusedRow?.key === rowKey(selectedRow)) {
        restoringFocus = true;
        try {
            restoreFocusedRow(focusedRow, treeRows);
        } finally {
            restoringFocus = false;
        }
    }
    setToolbarVisible(true);

    // Update the last refresh time
    const lastRefreshElement = document.getElementById('lastRefreshTime');
    if (lastRefreshElement && currentApiResult.lastRefreshTime) {
        lastRefreshElement.textContent = formatRefreshTime(currentApiResult.lastRefreshTime);
    }
    // The hash covers the gaps: a change of completeness alone renders here too
    showPartialDataIndicator(currentApiResult.incomplete);
}

// The answer of /api/pull-requests for a selection: { data }, { pausedUntil }
// during an Atlassian pause, { notTracked } when the server tracks a name of
// it no longer (a 404 "Not tracked"), { stale } from a server serving another
// page than this one (nothing is fetched once the page is stale), {} on any
// other failure
async function fetchData(selection) {
    try {
        const response = await apiFetch(`/api/pull-requests?${selectionQuery(selection)}`);
        if (!response) return { stale: true };
        if (response.status === 404 && (await response.json().catch(() => null))?.error === 'Not tracked') return { notTracked: true };
        const result = await readProjectResponse(response);
        if (!result.data && !result.pausedUntil) console.error(`Error fetching pull requests: HTTP ${response.status}`);
        return result;
    } catch (error) {
        console.error('Error fetching pull requests:', error);
        return {};
    }
}

// Keeps the end of the server's pause (0: none; an end already past is none:
// a timer may come late in a background tab), shows it in the banner and
// moves the timer at its end
function setPause(until) {
    pausedUntil = until > Date.now() ? until : 0;
    showPauseIndicator(pausedUntil);
    clearTimeout(pauseEndTimer);
    pauseEndTimer = null;
    // A second after the end, so the server's pause is over
    if (pausedUntil) pauseEndTimer = setTimeout(endPause, pausedUntil - Date.now() + 1000);
}

// Without a selection, or in a hidden tab, there is nothing to check: a tab
// shown again checks at once
function endPause() {
    setPause(0);
    if (reloadInterval) checkForUpdates();
}

async function checkForUpdates() {
    const selection = currentSelection;
    if (!selection) {
        return;
    }
    // During the pause the server answers 503 or the data already shown; the check at its end takes over.
    // During a load, the load answers.
    if (Date.now() < pausedUntil || selectionLoading) {
        return;
    }
    const generation = loadGeneration;
    // The refresh icon spins while a check runs, and marks it: a second check
    // meanwhile is skipped (before the try, so the finally below does not
    // stop the icon of the running check)
    const refreshIcon = document.getElementById('refreshIcon');
    if (refreshIcon && refreshIcon.classList.contains('checking')) {
        return;
    }
    if (refreshIcon) refreshIcon.classList.add('checking');
    try {
        const result = await fetchData(selection);
        // A selection changed to during the check has its own load: the late response is dropped
        if (generation !== loadGeneration) return;
        // Not awaited: the refresh icon stops now, and the checks go on (a 404 again runs it again)
        if (result.notTracked) {
            refreshTracked(selection, generation);
            return;
        }
        // Whatever the hash (the tracked set is outside it): another load runs
        // when the tracked names changed and the URL now gives another selection
        if (result.data && adoptTracked(result.data.tracked)) return;
        // The tree, if any, stays on an answer without data
        takeAnswer(result);
        const newData = result.data;
        if (!newData) return;

        // Always update the refresh time
        const lastRefreshElement = document.getElementById('lastRefreshTime');
        if (lastRefreshElement && newData.lastRefreshTime) {
            lastRefreshElement.textContent = formatRefreshTime(newData.lastRefreshTime);
        }

        // Nothing displayed yet because the load got no data: this is the load's render
        if (!currentApiResult) {
            renderSelectionLoad(newData);
        } else if (newData.dataHash !== currentApiResult.dataHash) {
            console.log('Data has changed. Updating...');
            // The URL is left alone: a value this data no longer offers is
            // dropped from the sidebar but kept in the URL, so it comes back
            // when a later refresh offers it again, unless a user action
            // rewrote the URL meanwhile (a Jira failure gives a response
            // without epics, stories or sprints, marked incomplete; #61, #91)
            renderEverything(newData);
        }
    } catch (error) {
        console.error('Error checking for updates:', error);
    } finally {
        if (refreshIcon) refreshIcon.classList.remove('checking');
    }
}
// A stale page checks nothing: only a reload brings it data again (#125)
function startPeriodicChecking(now) {
    if (pageIsStale()) return;
    if (reloadInterval) {
        clearInterval(reloadInterval);
    }
    if (now) {
        setTimeout(checkForUpdates, 0); // run now
    }
    reloadInterval = setInterval(checkForUpdates, 120000); // Check every minute
}

function stopPeriodicChecking() {
    if (reloadInterval) {
        clearInterval(reloadInterval);
        reloadInterval = null;
    }
}

// Add event listener for visibility change. A tab shown again with no
// selection has no check to run; with nothing tracked it reads the tracked set
// instead, so a Save in the admin page reaches it (checkTrackedSet)
document.addEventListener('visibilitychange', function() {
    if (document.hidden) {
        stopPeriodicChecking();
    } else {
        if (currentSelection) {
            startPeriodicChecking(true);
        } else if (nothingTracked()) {
            checkTrackedSet();
        }
    }
});

// Initialize multi-select components
function initializeMultiSelects() {
    for (const { elementId } of multiSelectFilters) createMultiSelect(elementId, { onChange: handleFilterChange });
    createMultiSelect('issueLinkSelect', { emptyText: 'None', onChange: handleIssueLinkChange });
}

// A change of the Links setting: the phrases ticked, plus those stored before
// that the selection shown does not offer (issue-links.js), stored, then the
// tree rendered again with the same data, as a refresh with new data does:
// folds, selected row, focus, filters and SYNC badges kept; no fetch, the URL
// and the history untouched
function handleIssueLinkChange(ticked) {
    const offered = getMultiSelect('issueLinkSelect').options.map(option => option.value);
    issueLinkPhrases = mergeIssueLinkPhrases(ticked, issueLinkPhrases, offered);
    writeStorage(issueLinkStorageKey, JSON.stringify(issueLinkPhrases));
    if (currentSelection && currentApiResult) renderEverything(currentApiResult);
}

// A Save in the admin page leaves its confirmation for the dashboard it returns to (#164, spec 5.2):
// shown once, kept across loads, selections and filters until it is closed (Decision 13)
function showSavedNotice(text) {
    if (!text) return;
    const notice = document.getElementById('savedNotice');
    notice.hidden = false;
    document.getElementById('savedNoticeText').textContent = text;
}

function closeSavedNotice() {
    const notice = document.getElementById('savedNotice');
    const focusWasInBar = notice.contains(document.activeElement);
    notice.hidden = true;
    document.getElementById('savedNoticeText').textContent = '';
    if (!focusWasInBar) return;
    document.querySelector('#treeToolbar:not([hidden]) button, #pull-requests a[href], #pull-requests button')?.focus();
}

// Update the DOMContentLoaded event listener
document.addEventListener('DOMContentLoaded', function() {
    initializeAppShell({
        onClearFilters: clearAllFilters,
        onTreeKey: event => handleTreeKey(event, { shownRows: treeRows, selectedRow, select: selectRow, arrowsFromPage: lastPointerInTree })
    });
    initializePageUpdatedButton();
    initializeMultiSelects();
    initializeTextFilter();
    selectionPanel = createSelectionPanel(document.getElementById('selectionPanel'), { onApply: applySelection });
    // Not the empty state: it would flash on every bare URL, which shows everything
    showStateMessage('fas fa-spinner fa-spin', 'Loading…');
    migrateCollapseStates();
    showSavedNotice(takeSessionStorage(SAVED_NOTICE_STORAGE_KEY));
    document.getElementById('savedNoticeClose').addEventListener('click', closeSavedNotice);
    loadTracked();
    initializePopovers({ isShown: row => treeRows.includes(row), reveal: revealRow });
    const treePane = document.getElementById('pull-requests');
    // The pane's one click listener: a copy button copies, anything else may toggle a block
    treePane.addEventListener('click', event => handleCopyClick(event) || handleTreeClick(event));
    // Every fold of the user's, by a click, a key or Collapse all, is kept for the next page load
    onFoldChange(saveCollapseState);
    // A click in a row, or Tab into one, selects it (a row is focusable)
    treePane.addEventListener('focusin', event => {
        const row = rowOf(event.target);
        if (row && !restoringFocus) selectRow(row);
    });
    document.addEventListener('pointerdown', event => {
        lastPointerInTree = event.target instanceof Element && Boolean(event.target.closest('.main-pane'));
    }, true);
    initializeSingleValueFilters();
    initializeSyncControls({
        getRepositories: () => currentSelection?.repositories ?? [],
        getSyncFilter: () => filters.sync,
        onLoadEnd: handleSyncLoadEnd
    });
    window.addEventListener('popstate', handlePopState);
});
