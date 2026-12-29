/**
 * What a setup is for the server and the page alike: its defaults and the rule
 * of a clone's path. It touches no DOM, reads no file and fetches nothing
 * (.mjs: setup.mjs imports it).
 */

/** The setup without a setup.json, and the page's fallback when it cannot read one */
export const defaultSetup = {
    git: 'cli',
    claude: 'none',
    prompt: 'Fetch the branch `{branch}` from origin. If this clone has no uncommitted\n' +
        'changes, switch to it and pull; otherwise create a git worktree on it.\n' +
        'Then, in that checkout, run: simplify then /ai-skills:sowi-review {pullRequest}',
    clonesFolder: '',
    clonePaths: {}
};

// "/…" or "X:\…", "X:/…"; two leading separators, in any mix, are a network path
const absolutePattern = /^(?:\/(?![/\\])|[A-Za-z]:[/\\])/;
// Claude Code refuses these in a link
const invisiblePattern = /[\p{C}\p{Default_Ignorable_Code_Point}]/u;

/**
 * Whether a value may be the path of a clone or of the folder of the clones:
 * absolute, no network path, no ".." segment, nothing invisible.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isClonePath(value) {
    return typeof value === 'string' && absolutePattern.test(value)
        && !value.split(/[/\\]/).includes('..') && !invisiblePattern.test(value);
}
