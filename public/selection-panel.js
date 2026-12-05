/**
 * The selection panel of the banner: the one control choosing the view's
 * repositories and Jira projects (the owner's mockup, 2026-12-05). A button
 * says what is shown and opens a non-modal dialog: a search box over both
 * lists, the repositories (each with the Jira projects of its mapping) and the
 * Jira projects side by side, then Clear all, Cancel and Apply. A draft is
 * edited, Apply applies it, any other close drops it (Cancel, Escape, a click
 * outside, the button). A tick follows the linked ticks of selection.js, and
 * the items it changed besides the one clicked are highlighted until the next
 * tick. Tab leaving the panel does not close it, unlike the multi-selects, so
 * a long edit is not lost by a stray Tab.
 *
 * It is not a filter, so Clear filters and the badge ignore it. app.js owns
 * the applied selection and the tracked set, and gives them with setApplied
 * and setTracked; the panel calls onApply with a draft that differs from the
 * selection applied. With nothing tracked the button is disabled, an open
 * panel closed first: the admin page is then the only way forward. The names
 * are text: the options are DOM nodes, their name and hint written through
 * textContent, and the markup written at construction holds no name. Nothing
 * here touches the DOM at import time.
 */

import { selectionKey, tickRepository, untickRepository, tickJiraProject, untickJiraProject, selectionButtonText, panelColumns } from './selection.js';

const panelMarkup = `
    <button type="button" id="selectionButton" class="selection-button" aria-expanded="false" aria-controls="selectionDropdown" disabled>
        <span class="selection-button-text">Loading…</span>
        <i class="fas fa-chevron-down selection-button-arrow" aria-hidden="true"></i>
    </button>
    <div id="selectionDropdown" class="selection-dropdown" role="dialog" aria-label="Repositories and Jira projects" hidden>
        <div class="selection-search"><input type="search" class="selection-search-input" placeholder="Search repositories and Jira projects..." aria-label="Search repositories and Jira projects" autocomplete="off" spellcheck="false"></div>
        <div class="selection-columns">
            <fieldset class="selection-column"><legend>Repositories</legend><div class="selection-options" data-kind="repositories"></div></fieldset>
            <fieldset class="selection-column"><legend>Jira projects</legend><div class="selection-options" data-kind="jiraProjects"></div></fieldset>
        </div>
        <div class="selection-footer">
            <button type="button" class="link-button selection-clear">Clear all</button>
            <span class="selection-footer-spacer"></span>
            <button type="button" class="button selection-cancel">Cancel</button>
            <button type="button" class="button button-primary selection-apply">Apply</button>
        </div>
    </div>`;

const kinds = ['repositories', 'jiraProjects'];

const emptySelection = () => ({ repositories: [], jiraProjects: [] });

const noChange = () => ({ repositories: new Set(), jiraProjects: new Set() });

// The names of each kind whose state differs between two selections
function changedNames(before, after) {
    return Object.fromEntries(kinds.map(kind => {
        const was = new Set(before[kind]);
        const is = new Set(after[kind]);
        return [kind, new Set([...was, ...is].filter(name => was.has(name) !== is.has(name)))];
    }));
}

// One item of a list: a checkbox in its label, the name, and the hint at the end of the row
function optionNode({ name, hint, checked, changed }) {
    const label = document.createElement('label');
    label.className = changed ? 'selection-option changed' : 'selection-option';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = name;
    checkbox.checked = checked;
    const nameElement = document.createElement('span');
    nameElement.className = 'selection-option-name';
    nameElement.textContent = name;
    const hintElement = document.createElement('span');
    hintElement.className = 'selection-option-hint';
    hintElement.textContent = hint;
    label.append(checkbox, ' ', nameElement, ' ', hintElement);
    return label;
}

function noResultsNode() {
    const message = document.createElement('div');
    message.className = 'selection-no-results';
    message.textContent = 'No results';
    return message;
}

const isPageTarget = target => target === document.body || target === document.documentElement;

/**
 * Builds the panel in `element` (an empty element of index.html).
 * @param {HTMLElement} element
 * @param {{ onApply: (selection: { repositories: string[], jiraProjects: string[] }) => void }} options -
 *   called by Apply with the draft, when it differs from the selection applied
 * @returns {{ setTracked: (tracked: object) => void, setApplied: (selection: object | null) => void, close: () => void }}
 *   setTracked takes the body of /api/tracked (or its update), and disables the button when it is empty;
 *   setApplied the selection shown (null: nothing)
 */
export function createSelectionPanel(element, { onApply }) {
    element.innerHTML = panelMarkup;
    const button = element.querySelector('.selection-button');
    const buttonText = element.querySelector('.selection-button-text');
    const dropdown = element.querySelector('.selection-dropdown');
    const searchInput = element.querySelector('.selection-search-input');
    const lists = Object.fromEntries(kinds.map(kind => [kind, element.querySelector(`.selection-options[data-kind="${kind}"]`)]));

    let tracked = null;
    let applied = emptySelection();
    let draft = emptySelection();
    let changed = noChange();

    const isOpen = () => !dropdown.hidden;

    function updateButton() {
        if (!tracked) return;
        const text = selectionButtonText(applied, tracked);
        buttonText.textContent = text;
        button.title = text;
    }

    // The checkbox holding the focus, by its list and its name: a re-render replaces it
    function focusedOption() {
        const focused = document.activeElement;
        const list = kinds.find(kind => lists[kind].contains(focused));
        return list ? { kind: list, name: focused.value } : null;
    }

    // The two lists from the draft, the search and the last tick's changes. The
    // focused checkbox is focused again, or the search box when the search hides
    // it, so the focus is not dropped to the page
    function renderOptions() {
        const focused = focusedOption();
        const columns = panelColumns({ tracked, draft, search: searchInput.value, changed });
        for (const kind of kinds) {
            const items = columns[kind];
            lists[kind].replaceChildren(...(items.length > 0 ? items.map(optionNode) : [noResultsNode()]));
        }
        if (focused) {
            const checkboxes = [...lists[focused.kind].querySelectorAll('input[type="checkbox"]')];
            (checkboxes.find(checkbox => checkbox.value === focused.name) ?? searchInput).focus();
        }
    }

    function open() {
        draft = { repositories: [...applied.repositories], jiraProjects: [...applied.jiraProjects] };
        changed = noChange();
        searchInput.value = '';
        renderOptions();
        dropdown.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        searchInput.focus();
    }

    // The draft is dropped: the next opening starts from the selection applied.
    // The focus goes back to the button, except after a click outside, which put it elsewhere
    function close({ focusButton = true } = {}) {
        if (!isOpen()) return;
        dropdown.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        if (focusButton) button.focus();
    }

    function apply() {
        if (selectionKey(draft) !== selectionKey(applied)) onApply(draft);
        close();
    }

    // A tick: the linked ticks on the draft; the names it changed besides the one clicked are highlighted
    function tick(kind, name, checked) {
        const before = draft;
        if (kind === 'repositories') {
            draft = checked ? tickRepository(draft, name, tracked) : untickRepository(draft, name, tracked);
        } else {
            draft = checked ? tickJiraProject(draft, name, tracked) : untickJiraProject(draft, name);
        }
        changed = changedNames(before, draft);
        changed[kind].delete(name);
        renderOptions();
    }

    button.addEventListener('click', () => {
        if (isOpen()) {
            close();
        } else {
            open();
        }
    });
    searchInput.addEventListener('input', renderOptions);
    element.querySelector('.selection-columns').addEventListener('change', event => {
        const checkbox = event.target;
        if (!(checkbox instanceof HTMLInputElement) || checkbox.type !== 'checkbox') return;
        tick(checkbox.closest('.selection-options').dataset.kind, checkbox.value, checkbox.checked);
    });
    element.querySelector('.selection-clear').addEventListener('click', () => {
        draft = emptySelection();
        changed = noChange();
        renderOptions();
    });
    element.querySelector('.selection-cancel').addEventListener('click', () => close());
    element.querySelector('.selection-apply').addEventListener('click', apply);

    // Escape anywhere in the panel closes it; app-shell.js leaves the panel's keys alone while it is open
    element.addEventListener('keydown', event => {
        if (event.key === 'Escape' && isOpen()) {
            event.preventDefault();
            close();
        }
    });
    // Escape with the focus nowhere (Safari does not focus a clicked checkbox) closes it too
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && isOpen() && isPageTarget(event.target)) {
            event.preventDefault();
            close();
        }
    });
    // A click outside closes it. In the capture phase: the multi-selects stop the
    // propagation of the clicks on their triggers and dropdowns
    document.addEventListener('click', event => {
        if (isOpen() && !element.contains(event.target)) close({ focusButton: false });
    }, true);

    return {
        setTracked(next) {
            tracked = next;
            // A name the tracked set dropped leaves the draft of an open panel, and
            // its highlight: Apply never sends it, nor writes such a draft bare
            const known = { repositories: new Set(next.repositories.map(repository => repository.name)), jiraProjects: new Set(next.jiraProjects) };
            draft = Object.fromEntries(kinds.map(kind => [kind, draft[kind].filter(name => known[kind].has(name))]));
            changed = Object.fromEntries(kinds.map(kind => [kind, new Set([...changed[kind]].filter(name => known[kind].has(name)))]));
            // Nothing tracked: nothing to choose. An open panel is closed first:
            // left open over a disabled button, its close would give the focus back to it
            const nothingTracked = next.repositories.length === 0 && next.jiraProjects.length === 0;
            if (nothingTracked) close();
            button.disabled = nothingTracked;
            updateButton();
            if (isOpen()) renderOptions();
        },
        setApplied(selection) {
            applied = selection ?? emptySelection();
            updateButton();
        },
        close: () => close()
    };
}
