/**
 * The links opening a pull request in Claude, as the setup says: Claude Desktop
 * or Claude Code, in the clone of its repository, the prompt filled in: the
 * setup's prompt (the row's icon), or the sync of its stack up to it (the
 * behind badge), whose prompt is fixed. The page only links: nothing is sent,
 * and the person reads the prompt before pressing Enter.
 *
 * The branch name is untrusted text bound for a prompt Claude acts on: git
 * allows a backtick, `$(…)`, `;`, `|`, spaces of all kinds and bidirectional
 * characters in one, so a name could close the backticks of the prompt, read
 * as a sentence, or run a command in the shell Claude pastes it in. Only a
 * plain name gets the setup's prompt. The sync names no branch, only the pull
 * request's number, so any name does.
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

// What makes the link of a prompt in the clone of a pull request's repository, or
// null: no Claude, a fork (its branch is not on the clone's origin), or no clone
function linkMaker(pullRequest, setup) {
    const target = apps.get(setup.claude);
    const fullName = pullRequest.destination.repository?.full_name;
    if (!target || !fullName || pullRequest.source.repository?.full_name !== fullName) return null;
    const clone = cloneOf(setup, fullName.slice(fullName.indexOf('/') + 1));
    if (!clone) return null;
    return prompt => ({ url: target.link(encodeURIComponent(clone), encodeURIComponent(prompt)), app: target.app, prompt });
}

/**
 * The Claude link of a pull request, or null: no Claude, a fork, a branch name
 * that is not plain, no clone, or a filled-in prompt over 5,000 characters.
 * @returns {{ url: string, app: 'Claude Desktop' | 'Claude Code', prompt: string } | null}
 */
export function claudeLink(pullRequest, setup) {
    const branch = pullRequest.source.branch.name;
    const linkOf = linkMaker(pullRequest, setup);
    if (!linkOf || !isPlainBranchName(branch)) return null;
    const values = { branch, pullRequest: String(pullRequest.id) };
    const prompt = setup.prompt.replace(/\{(branch|pullRequest)\}/g, (match, name) => values[name]);
    if (prompt.length > maxPromptLength) return null;
    return linkOf(prompt);
}

/**
 * The Claude link syncing the stack of a pull request, from its root branch up
 * to it, or null: no Claude, a fork, or no clone.
 * @returns {{ url: string, app: 'Claude Desktop' | 'Claude Code', prompt: string } | null}
 */
export function claudeSyncLink(pullRequest, setup) {
    return linkMaker(pullRequest, setup)?.(`/ai-skills:sync-prs up to and including ${pullRequest.id}`) ?? null;
}
