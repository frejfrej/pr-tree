/**
 * The "Your setup" tab of the admin page (#171): the Git tool of the person,
 * where Claude opens and with which prompt, and where the clones are, read
 * from /api/setup and saved there, the whole setup at once. It owns its form,
 * its footer, its message regions and its draft; admin.js owns the tabs
 * and the Tracked tab, and says when a Save must stay on the page (`mustStay`,
 * read when the Save's answer arrives) and how to leave for the dashboard
 * (`leave`). It never imports app.js nor admin.js, sends through apiFetch and
 * writes text through textContent.
 *
 * A setup that cannot be read shows no form: a Save over it would replace the
 * setup with the defaults. The clone lines are the repositories tracked on the
 * server (/api/tracked). The draft follows the typing; it is never edited in
 * place. The boxes are written at the load, a Discard and a Save's answer,
 * never while typing.
 */

import { apiFetch } from './page-updated.js';
import { byId, setText, readBody, focusLost, jsonHeaders, staleText, createMessageRegion } from './admin-parts.js';
import { setupUnsavedSummary, isSetupUnsaved, setupSavedText, typedPath, withClonePath, cloneText, isInvalidPath } from './setup-model.js';

const unreadableText = 'Could not read your setup. Reload the page to try again.';
const unreadableTrackedText = 'Could not read the tracked repositories. Reload the page to try again.';

/**
 * @param {object} options
 * @param {() => boolean} options.mustStay - the other tab has something a leaving page would lose
 * @param {(text: string) => void} options.leave - goes to the dashboard, which shows the text
 * @returns {{ start: () => void, isUnsaved: () => boolean, isSaving: () => boolean, readRepositories: () => Promise<void> }}
 */
export function createSetupTab({ mustStay, leave }) {
    const message = createMessageRegion('setupMessage');
    const linesMessage = createMessageRegion('cloneLinesMessage');
    // The server's setup and the one edited, null until it is read
    let saved = null;
    let draft = null;
    // Nothing changes the draft while a Save is in flight
    let saving = false;

    // The tracked repositories read, null until then or after a failed read; those the lines show
    let repositories = null;
    let shownRepositories = null;
    // A read a later one overtook is dropped
    let linesGeneration = 0;

    const radios = name => [...byId('setupForm').querySelectorAll(`input[name="${name}"]`)];
    const lineBoxes = () => [...byId('cloneLines').querySelectorAll('input[data-clone]')];
    const isUnsaved = () => draft !== null && isSetupUnsaved(saved, draft);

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
        const name = box.dataset.clone;
        box.value = Object.hasOwn(draft.clonePaths, name) ? draft.clonePaths[name] : '';
    }

    function render() {
        if (!draft) return;
        for (const name of ['git', 'claude']) {
            for (const radio of radios(name)) radio.checked = radio.value === draft[name];
        }
        for (const control of byId('setupForm').querySelectorAll('input, textarea')) control.disabled = saving;
        markValidity(byId('clonesFolder'), draft.clonesFolder);
        for (const box of lineBoxes()) {
            const name = box.dataset.clone;
            setText(byId(`${box.id}-path`), cloneText(draft, name));
            markValidity(box, Object.hasOwn(draft.clonePaths, name) ? draft.clonePaths[name] : '');
        }
        setText(byId('setupUnsaved'), setupUnsavedSummary(saved, draft));
        const unsaved = isUnsaved();
        byId('setupDiscard').disabled = !unsaved || saving;
        byId('setupSave').disabled = !unsaved || saving;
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

    // Built once both the setup and the repositories are read, in either order; the same names leave them, and the focus in them, alone
    function buildLines() {
        if (!draft || !repositories) return;
        if (shownRepositories && shownRepositories.length === repositories.length
            && repositories.every((name, index) => name === shownRepositories[index])) return;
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
        if (focusLost()) radios('git').find(radio => radio.checked)?.focus();
    };

    // A field edited: a new draft, never the old one changed
    function edit({ target }) {
        const { name, id, value } = target;
        let change;
        if (name === 'git' || name === 'claude') change = { [name]: value };
        else if (id === 'setupPrompt') change = { prompt: value };
        else if (id === 'clonesFolder') change = { clonesFolder: typedPath(value) };
        else if (target.dataset.clone !== undefined) change = { clonePaths: withClonePath(draft.clonePaths, target.dataset.clone, typedPath(value)) };
        else return;
        draft = { ...draft, ...change };
        message.hide();
        render();
    }

    async function load() {
        try {
            const response = await apiFetch('/api/setup');
            if (!response) {
                message.show(staleText, 'error');
                return;
            }
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            saved = await response.json();
        } catch (error) {
            console.error('Error loading the setup:', error);
            message.show(unreadableText, 'error');
            return;
        }
        draft = { ...saved };
        byId('setupForm').hidden = false;
        writeBoxes();
        buildLines();
        render();
    }

    async function save() {
        if (saving || !draft) return;
        saving = true;
        render();
        try {
            const response = await apiFetch('/api/setup', { method: 'PUT', headers: jsonHeaders, body: JSON.stringify(draft) });
            if (!response) {
                message.show(staleText, 'error');
            } else {
                const body = await readBody(response);
                if (response.ok) {
                    saved = body;
                    draft = { ...body };
                    writeBoxes();
                    const text = setupSavedText(new Date());
                    if (!mustStay()) {
                        leave(text);
                        // saving stays true: the page is leaving
                        return;
                    }
                    message.show(text, 'success');
                } else {
                    message.show(`Could not save: ${body.error ?? `HTTP ${response.status}`}`, 'error');
                }
            }
        } catch (error) {
            console.error('Error saving the setup:', error);
            message.show(`Could not save: ${error.message}`, 'error');
        }
        saving = false;
        render();
        // Save was disabled while saving, which drops its focus to the page; saved, it stays disabled
        if (isUnsaved()) {
            if (focusLost()) byId('setupSave').focus();
        } else {
            focusChecked();
        }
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
            load();
            readRepositories();
        },
        isUnsaved,
        isSaving: () => saving,
        readRepositories
    };
}
