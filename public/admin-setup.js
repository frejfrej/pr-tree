/**
 * The "Your setup" tab of the admin page (#171): the Git tool of the person,
 * where Claude opens and with which prompt, and where the clones are, kept by
 * the browser (setup-store.js), the whole setup at once: the server knows none
 * of it. It owns its form, its footer, its message regions and its draft;
 * admin.js owns the tabs and the Tracked tab, and says when a Save must stay on
 * the page (`mustStay`) and how to leave for the dashboard (`leave`). It never
 * imports app.js nor admin.js and writes text through textContent.
 *
 * The clone lines are the repositories tracked on the server (/api/tracked,
 * through apiFetch). The draft follows the typing; it is never edited in place.
 * The boxes are written at the load and a Discard, never while typing.
 */

import { apiFetch } from './page-updated.js';
import { byId, setText, focusLost, staleText, createMessageRegion } from './admin-parts.js';
import { setupUnsavedSummary, isSetupUnsaved, setupSavedText, typedPath, ownClonePath, withClonePath, cloneText, isInvalidPath } from './setup-model.js';
import { readSetup, saveSetup } from './setup-store.js';
import { sameList } from './selection.js';

const unreadableTrackedText = 'Could not read the tracked repositories. Reload the page to try again.';

/**
 * @param {object} options
 * @param {() => boolean} options.mustStay - the other tab has something a leaving page would lose
 * @param {(text: string) => void} options.leave - goes to the dashboard, which shows the text
 * @returns {{ start: () => void, isUnsaved: () => boolean, readRepositories: () => Promise<void> }}
 */
export function createSetupTab({ mustStay, leave }) {
    const message = createMessageRegion('setupMessage');
    const linesMessage = createMessageRegion('cloneLinesMessage');
    // The setup kept and the one edited
    let saved = readSetup();
    let draft = { ...saved };

    // The tracked repositories read, null until then or after a failed read; those the lines show
    let repositories = null;
    let shownRepositories = null;
    // A read a later one overtook is dropped
    let linesGeneration = 0;

    const lineBoxes = () => [...byId('cloneLines').querySelectorAll('input[data-clone]')];
    const isUnsaved = () => isSetupUnsaved(saved, draft);

    function markValidity(box, path) {
        if (isInvalidPath(path)) box.setAttribute('aria-invalid', 'true');
        else box.removeAttribute('aria-invalid');
    }

    // The text boxes, from the draft; never while typing
    function writeBoxes() {
        byId('setupPrompt').value = draft.prompt;
        byId('clonesFolder').value = draft.clonesFolder;
        for (const box of lineBoxes()) writeLineBox(box);
    }

    function writeLineBox(box) {
        box.value = ownClonePath(draft.clonePaths, box.dataset.clone) ?? '';
    }

    function render() {
        for (const radio of byId('setupForm').querySelectorAll('input[type="radio"]')) radio.checked = radio.value === draft[radio.name];
        markValidity(byId('clonesFolder'), draft.clonesFolder);
        for (const box of lineBoxes()) {
            const name = box.dataset.clone;
            setText(byId(`${box.id}-path`), cloneText(draft, name));
            markValidity(box, ownClonePath(draft.clonePaths, name) ?? '');
        }
        setText(byId('setupUnsaved'), setupUnsavedSummary(saved, draft));
        const unsaved = isUnsaved();
        byId('setupDiscard').disabled = !unsaved;
        byId('setupSave').disabled = !unsaved;
    }

    // A line per tracked repository: its name, the path it resolves to, a box for a path of its own
    function lineNode(name, index) {
        const line = document.createElement('div');
        line.className = 'admin-clone';
        const label = document.createElement('label');
        label.htmlFor = `clone-${index}`;
        label.textContent = name;
        const path = document.createElement('span');
        path.id = `clone-${index}-path`;
        const box = document.createElement('input');
        box.type = 'text';
        box.id = `clone-${index}`;
        box.className = 'admin-text';
        box.autocomplete = 'off';
        box.spellcheck = false;
        box.dataset.clone = name;
        box.setAttribute('aria-describedby', path.id);
        line.replaceChildren(label, path, box);
        return line;
    }

    // The same names leave the lines, and the focus in them, alone
    function buildLines() {
        if (shownRepositories && sameList(shownRepositories, repositories)) return;
        shownRepositories = repositories;
        const hint = document.createElement('p');
        hint.className = 'admin-hint';
        hint.textContent = 'No tracked repository.';
        byId('cloneLines').replaceChildren(...(repositories.length > 0 ? repositories.map(lineNode) : [hint]));
        for (const box of lineBoxes()) writeLineBox(box);
        render();
    }

    function showLinesError(text) {
        repositories = null;
        shownRepositories = null;
        byId('cloneLines').replaceChildren();
        linesMessage.show(text, 'error');
    }

    async function readRepositories() {
        const generation = ++linesGeneration;
        try {
            const response = await apiFetch('/api/tracked');
            if (generation !== linesGeneration) return;
            if (!response) {
                showLinesError(staleText);
                return;
            }
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const body = await response.json();
            if (generation !== linesGeneration) return;
            repositories = body.repositories.map(repository => repository.name);
        } catch (error) {
            console.error('Error loading the tracked repositories:', error);
            if (generation === linesGeneration) showLinesError(unreadableTrackedText);
            return;
        }
        linesMessage.hide();
        buildLines();
    }

    const focusChecked = () => {
        if (focusLost()) byId('setupForm').querySelector('input[name="git"]:checked')?.focus();
    };

    // A field edited: a new draft, never the old one changed
    function edit({ target }) {
        const { name, id, value } = target;
        let change;
        if (target.type === 'radio') change = { [name]: value };
        else if (id === 'setupPrompt') change = { prompt: value };
        else if (id === 'clonesFolder') change = { clonesFolder: typedPath(value) };
        else if (target.dataset.clone !== undefined) change = { clonePaths: withClonePath(draft.clonePaths, target.dataset.clone, typedPath(value)) };
        else return;
        draft = { ...draft, ...change };
        message.hide();
        render();
    }

    function save() {
        const refusal = saveSetup(draft);
        if (refusal) {
            message.show(`Could not save: ${refusal}`, 'error');
            return;
        }
        // First: the question before leaving does not ask
        saved = draft;
        const text = setupSavedText(new Date());
        if (!mustStay()) {
            leave(text);
            return;
        }
        message.show(text, 'success');
        render();
        // Save is disabled now
        focusChecked();
    }

    function discard() {
        draft = { ...saved };
        writeBoxes();
        message.hide();
        render();
        // Discard is disabled now
        focusChecked();
    }

    return {
        start() {
            // a radio fires "input" too
            byId('setupForm').addEventListener('input', edit);
            byId('setupSave').addEventListener('click', save);
            byId('setupDiscard').addEventListener('click', discard);
            writeBoxes();
            render();
            readRepositories();
        },
        isUnsaved,
        readRepositories
    };
}
