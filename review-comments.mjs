/**
 * The risk levels of the review comments of a pull request (#168).
 *
 * A comment is tagged when its raw text, after leading whitespace, opens with
 * `[<circle> <Level>]`, the level being Error, Warning, Info or Suggestion;
 * every other comment is "other", replies included. Deleted and pending
 * comments and the comments of a resolved thread are not counted. The count is
 * pure; no comment text leaves this module, only counts, the four level words
 * and the circle of a tag.
 */

const levelOrder = ['Error', 'Warning', 'Info', 'Suggestion'];
const shortcodeCircles = { red: '🔴', orange: '🟠', yellow: '🟡', green: '🟢', blue: '🔵', large_blue: '🔵' };
const pictograph = '\\p{Extended_Pictographic}[\\u{FE0E}\\u{FE0F}\\u{1F3FB}-\\u{1F3FF}]*';
const tagPattern = new RegExp(
    `^(?:\\*\\*)?\\\\?\\[(?:(?<emoji>(?=\\S{1,8}\\s)${pictograph}(?:\\u{200D}${pictograph})*)|:(?<shortcode>${Object.keys(shortcodeCircles).join('|')})_circle:)\\s+(?<level>error|warning|info|suggestion)\\\\?\\]`,
    'iu'
);

/** The level and circle the comment's tag gives, or null when it has none */
function readTag(comment) {
    const raw = comment.content?.raw;
    const match = typeof raw === 'string' ? raw.trimStart().match(tagPattern) : null;
    if (!match) return null;
    const { emoji, shortcode, level: word } = match.groups;
    const level = levelOrder.find(name => name.toLowerCase() === word.toLowerCase());
    return level ? { level, circle: emoji ?? shortcodeCircles[shortcode.toLowerCase()] } : null;
}

/** Whether the comment or one of its ancestors has a resolution */
function inResolvedThread(comment, byId) {
    const seen = new Set();
    for (let current = comment; current && !seen.has(current.id); current = byId.get(current.parent?.id)) {
        if (current.resolution) return true;
        seen.add(current.id);
    }
    return false;
}

/**
 * The comments left at each risk level, the levels present in display order.
 * @param {object[]} comments Bitbucket's, every page, oldest first
 * @returns {{ levels: { level: string, circle: string, count: number }[], other: number }}
 */
export function countReviewComments(comments) {
    const byId = new Map(comments.map(comment => [comment.id, comment]));
    const found = new Map();
    let other = 0;
    for (const comment of comments) {
        if (comment.deleted || comment.pending || inResolvedThread(comment, byId)) continue;
        const tag = readTag(comment);
        if (!tag) {
            other++;
            continue;
        }
        const entry = found.get(tag.level);
        found.set(tag.level, { level: tag.level, circle: tag.circle, count: (entry?.count ?? 0) + 1 });
    }
    return { levels: levelOrder.filter(level => found.has(level)).map(level => found.get(level)), other };
}
