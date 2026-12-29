/**
 * The risk levels of the review comments of a pull request (#168): the pure
 * count, and the reader of the comments, which remembers each pull request's
 * counts and reads them again only when the listing says it moved or the read
 * is an hour old. Nothing here talks to Atlassian by itself: getJson is
 * injected.
 *
 * A comment is tagged when its raw text, after leading whitespace, opens with
 * `[<circle> <Level>]`, the level being Error, Warning, Info or Suggestion;
 * every other comment is "other", replies included. Deleted and pending
 * comments and the comments of a resolved thread are not counted. No comment
 * text leaves this module nor reaches a log line, only counts, the four level
 * words and the circle of a tag.
 */

import { RateLimitError } from './atlassian-fetch.mjs';
import { createLimiter } from './limiter.mjs';
import { pullRequestKey } from './public/pull-request-key.mjs';

// The fields the count reads, and the link to the next page
const commentFields = 'next,values.id,values.content.raw,values.deleted,values.pending,values.resolution.type,values.parent.id';
// The refusals a read repeated at once would get again
const refusals = [400, 403, 404];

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

/**
 * The reader of the comments. What it knows is kept per destination repository,
 * by pull request id; a read in flight is shared by the builds that need it.
 * @param {object} options
 * @param {(url: string) => Promise<object>} options.getJson - one Bitbucket GET; its error carries `status`
 * @param {string} options.workspace
 * @param {{ error: (message: string) => void, performance: (message: string) => void }} options.log
 * @param {() => number} [options.now] - the clock
 * @param {number} [options.maxConcurrent=10] - pull requests read at once, whatever their pages
 * @param {number} [options.maxAgeMs=3600000] - the age at which a read is done again (resolving a thread may move neither field)
 * @returns {{ readReviewComments: (selectionKey: string, pullRequests: object[]) => Promise<(ReturnType<typeof countReviewComments> | null)[]> }}
 *   one entry per pull request, in their order; null when its comments could not be read
 */
export function createReviewComments({ getJson, workspace, log, now = Date.now, maxConcurrent = 10, maxAgeMs = 60 * 60 * 1000 }) {
    const knownByRepository = new Map(); // repository -> id -> { commentCount, updatedOn, readAt, counts }
    const readsInFlight = new Map(); // "repository/id@count@updatedOn" -> the entry being read
    const limit = createLimiter(maxConcurrent);

    function knownOf(repository) {
        let known = knownByRepository.get(repository);
        if (!known) {
            known = new Map();
            knownByRepository.set(repository, known);
        }
        return known;
    }

    async function fetchComments(repository, id) {
        let next = `https://api.bitbucket.org/2.0/repositories/${workspace}/${repository}/pullrequests/${id}/comments?pagelen=100&fields=${commentFields}`;
        const comments = [];
        while (next) {
            const data = await getJson(next);
            comments.push(...(data.values ?? []));
            next = data.next || null;
        }
        return comments;
    }

    // The entry read and remembered at once, or null after a failure (logged); a
    // refusal is remembered too, with the counts known before it if current.
    // Stored and forgotten inside the function, never by a .finally() on its
    // promise (see addCommitCounts, project-data.mjs)
    function readEntry(pullRequest, repository, key, current) {
        const reading = limit(async () => {
            const readAt = now();
            const remember = counts => {
                const entry = { commentCount: pullRequest.comment_count, updatedOn: pullRequest.updated_on, readAt, counts };
                knownOf(repository).set(pullRequest.id, entry);
                return entry;
            };
            try {
                return remember(countReviewComments(await fetchComments(repository, pullRequest.id)));
            } catch (error) {
                if (error instanceof RateLimitError) throw error;
                // A SyntaxError's message quotes the body: never logged
                log.error(`Error reading the comments of pull request ${pullRequestKey(pullRequest)}: ${error instanceof SyntaxError ? 'unreadable answer' : error.message}`);
                return refusals.includes(error.status) ? remember(current?.counts ?? null) : null;
            } finally {
                readsInFlight.delete(key);
            }
        });
        readsInFlight.set(key, reading);
        return reading;
    }

    async function readReviewComments(selectionKey, pullRequests) {
        // Per destination repository, in first-seen order: the ids with comments, and the tally logged
        const listed = new Map();
        const tally = new Map();
        const results = await Promise.all(pullRequests.map(async pullRequest => {
            const repository = pullRequest.destination.repository.name;
            if (!tally.has(repository)) {
                tally.set(repository, { fetched: 0, shared: 0, kept: 0 });
                listed.set(repository, new Set());
            }
            const { id, comment_count: commentCount, updated_on: updatedOn } = pullRequest;
            if (!(commentCount > 0)) return { levels: [], other: 0 };
            listed.get(repository).add(id);
            const known = knownOf(repository).get(id);
            const current = known?.commentCount === commentCount && known.updatedOn === updatedOn ? known : null;
            if (current && now() - current.readAt < maxAgeMs) {
                tally.get(repository).kept++;
                return current.counts;
            }
            const key = `${pullRequestKey(pullRequest)}@${commentCount}@${updatedOn}`;
            let reading = readsInFlight.get(key);
            if (reading) {
                tally.get(repository).shared++;
            } else {
                tally.get(repository).fetched++;
                reading = readEntry(pullRequest, repository, key, current);
            }
            const entry = await reading;
            return entry ? entry.counts : current?.counts ?? null;
        }));
        for (const [repository, ids] of listed) {
            const known = knownOf(repository);
            for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
        }
        const perRepository = [...tally].map(([repository, { fetched, shared, kept }]) => `${repository}: ${fetched} fetched, ${shared} shared, ${kept} kept`);
        log.performance(`Review comments for selection ${selectionKey} - ${perRepository.length ? perRepository.join('; ') : 'no pull request'}`);
        return results;
    }

    return { readReviewComments };
}
