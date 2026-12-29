/**
 * What both tabs of the admin page use: finding, icons and texts written as
 * DOM nodes, an answer's JSON, the lost focus, the message region of a tab.
 * It holds no state of a tab and never imports admin.js, admin-setup.js or
 * app.js; it touches the DOM only when called.
 */

export const staleText = 'The dashboard was updated on the server: reload the page (changes not saved are lost).';
export const jsonHeaders = { 'Content-Type': 'application/json' };

export const byId = id => document.getElementById(id);

export function iconNode(className) {
    const icon = document.createElement('i');
    icon.className = className;
    icon.setAttribute('aria-hidden', 'true');
    return icon;
}

// A text written again only when it changed: a status region would announce it again
export function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

// The JSON of an answer, or {} when it has none
export async function readBody(response) {
    try {
        return await response.json();
    } catch (error) {
        return {};
    }
}

// No control holds the focus: the page has it, or a control a render disabled
// or hid still does until the browser moves it to the page
export function focusLost() {
    const active = document.activeElement;
    return !active || active === document.body || active.disabled === true || Boolean(active.closest('[hidden]'));
}

/** The message region of a tab, by id: its icon and its text; `kind` is that of the message shown, or null */
export function createMessageRegion(id) {
    let kind = null;
    return {
        show(text, next) {
            const message = byId(id);
            message.className = `admin-message ${next}`;
            message.replaceChildren(iconNode(next === 'success' ? 'fas fa-check-circle' : 'fas fa-exclamation-triangle'), text);
            message.hidden = false;
            kind = next;
        },
        hide() {
            const message = byId(id);
            message.hidden = true;
            message.replaceChildren();
            kind = null;
        },
        get kind() {
            return kind;
        }
    };
}
