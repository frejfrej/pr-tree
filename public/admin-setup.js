/**
 * The "Your setup" tab of the admin page (#171): the Git tool of the person,
 * read from /api/setup and saved there, the whole setup at once. It owns its
 * form, its footer, its message region and its draft; admin.js owns the tabs
 * and the Tracked tab, and says when a Save must stay on the page (`mustStay`,
 * read when the Save's answer arrives) and how to leave for the dashboard
 * (`leave`). It never imports app.js nor admin.js, sends through apiFetch and
 * writes text through textContent.
 *
 * A setup that cannot be read shows no form: a Save over it would replace the
 * setup with the defaults.
 */

import { apiFetch } from './page-updated.js';
import { byId, setText, readBody, focusLost, jsonHeaders, staleText, createMessageRegion } from './admin-parts.js';
import { setupUnsavedSummary, isSetupUnsaved, setupSavedText } from './setup-model.js';

const unreadableText = 'Could not read your setup. Reload the page to try again.';

/**
 * @param {object} options
 * @param {() => boolean} options.mustStay - the other tab has something a leaving page would lose
 * @param {(text: string) => void} options.leave - goes to the dashboard, which shows the text
 * @returns {{ start: () => void, isUnsaved: () => boolean, isSaving: () => boolean }}
 */
export function createSetupTab({ mustStay, leave }) {
    const message = createMessageRegion('setupMessage');
    // The server's setup and the one edited, null until it is read
    let saved = null;
    let draft = null;
    // Nothing changes the draft while a Save is in flight
    let saving = false;

    const radios = () => [...byId('setupForm').querySelectorAll('input[name="git"]')];
    const isUnsaved = () => draft !== null && isSetupUnsaved(saved, draft);

    function render() {
        if (!draft) return;
        for (const radio of radios()) {
            radio.checked = radio.value === draft.git;
            radio.disabled = saving;
        }
        setText(byId('setupUnsaved'), setupUnsavedSummary(saved, draft));
        const unsaved = isUnsaved();
        byId('setupDiscard').disabled = !unsaved || saving;
        byId('setupSave').disabled = !unsaved || saving;
    }

    const focusChecked = () => {
        if (focusLost()) radios().find(radio => radio.checked)?.focus();
    };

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
        message.hide();
        render();
        // Discard is disabled now
        focusChecked();
    }

    return {
        start() {
            byId('setupForm').addEventListener('change', event => {
                if (event.target.name !== 'git') return;
                draft = { ...draft, git: event.target.value };
                message.hide();
                render();
            });
            byId('setupSave').addEventListener('click', save);
            byId('setupDiscard').addEventListener('click', discard);
            load();
        },
        isUnsaved,
        isSaving: () => saving
    };
}
