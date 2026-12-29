/**
 * The link opening a pull request in Claude, as the setup says: Claude Desktop
 * or Claude Code, in the clone of its repository, the prompt filled in. The
 * page only links: nothing is sent, and the person reads the prompt before
 * pressing Enter.
 *
 * The branch name is untrusted text bound for a prompt Claude acts on: git
 * allows a backtick, `$(…)`, `;`, `|`, spaces of all kinds and bidirectional
 * characters in one, so a name could close the backticks of the prompt, read
 * as a sentence, or run a command in the shell Claude pastes it in. Only a
 * plain name gets a link.
 *
 * It touches no DOM and fetches nothing.
 */

import { cloneOf } from './setup-model.js';

// Letters, digits, marks and . _ / - # + @ = , ; no leading "-" nor "@", nothing drawn as nothing
const plainBranchPattern = /^(?![-@])(?!.*\p{Default_Ignorable_Code_Point})[\p{L}\p{N}\p{M}._/#+@=,-]+$/u;
const maxPromptLength = 5000;

// The app a value of `claude` opens, and its link; "none" has none
const apps = new Map([
    ['desktop', { app: 'Claude Desktop', link: (folder, prompt) => `claude://code/new?folder=${folder}&q=${prompt}` }],
    ['cli', { app: 'Claude Code', link: (folder, prompt) => `claude-cli://open?cwd=${folder}&q=${prompt}` }]
]);

export const isPlainBranchName = name => plainBranchPattern.test(name);

/**
 * The Claude link of a pull request, or null: no Claude, a fork (its branch is
 * not on the clone's origin), a branch name that is not plain, no clone, or a
 * filled-in prompt over 5,000 characters.
 * @returns {{ url: string, app: 'Claude Desktop' | 'Claude Code', prompt: string } | null}
 */
export function claudeLink(pullRequest, setup) {
    const target = apps.get(setup.claude);
    const fullName = pullRequest.destination.repository?.full_name;
    const branch = pullRequest.source.branch.name;
    if (!target || !fullName || pullRequest.source.repository?.full_name !== fullName || !isPlainBranchName(branch)) return null;
    const clone = cloneOf(setup, fullName.slice(fullName.indexOf('/') + 1));
    if (!clone) return null;
    const values = { branch, pullRequest: String(pullRequest.id) };
    const prompt = setup.prompt.replace(/\{(branch|pullRequest)\}/g, (match, name) => values[name]);
    if (prompt.length > maxPromptLength) return null;
    return { url: target.link(encodeURIComponent(clone), encodeURIComponent(prompt)), app: target.app, prompt };
}
