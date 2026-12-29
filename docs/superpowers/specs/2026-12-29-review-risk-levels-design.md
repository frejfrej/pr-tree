# Risk levels of Claude's review comments in the tree

Date: 2026-12-29. Topic #168. Shaped with the owner on 2026-12-28 and 2026-12-29.
The owner then asked for an unattended topic ("let's implement that in an
unattended topic!"). The choices marked *My call* are the designer's. They were
decided without the owner, from the UX standpoint (relay.md, "Unattended").

## 1. Intent

At the office, Claude reviews pull requests and posts its findings as
Bitbucket comments. Each finding opens with a risk tag, for example:

```
[🔵 Suggestion] The rule is absolute and lists handleClick() as wrong, …
Suggested fix: …
```

The owner wants to see, on each pull request's row in the tree, how many
comments it has at each risk level. The tree shows how much review is left at
a glance, without opening each pull request.

## 2. Decided by the owner, don't reopen

1. (2026-12-28) Count the comments of each risk level on each pull request,
   shown in the tree.
2. (2026-12-29) The levels are Error, Warning, Info and Suggestion. The row
   shows the coloured badge (circle) the comment uses, not the level's word.
   Then an "Other" label.
3. (2026-12-29) The count comes before the circle: `1 🔴  2 🟡  3 🔵  4 Other`.
4. (2026-12-29) An unattended topic.

## 3. Goals, non-goals, anti-goals

- **Goal:** every pull request row shows, after its existing badges, one
  badge per level with at least one counted comment, in the order Error,
  Warning, Info, Suggestion, then Other. Each badge is `<count> <circle>`, and
  `<count> Other` for Other.
- **Goal:** the counts stay right as comments are added, edited, deleted or
  resolved, at the dashboard's usual refresh. Reading them never puts the
  Bitbucket hourly limit at risk.
- **Non-goal:** a filter on the counts, a sort by them, a total per
  repository, or showing the comments' text. None was asked for.
- **Non-goal:** telling Claude's comments apart by author. The tag is the
  signal. Who posts at the office is unknown.
- **Anti-goal:** a request per pull request at every build. That would spend
  the hourly limit on unchanged pull requests (the commit-count lesson, #78).
- **Anti-goal:** a comment's text reaching the page as HTML (CLAUDE.md
  pitfall 2). Only the counts and the circles leave the server.

## 4. Approaches

- **A. Fetch each pull request's comments on the server, again only when the
  pull request changed (chosen).** The listing already gives `comment_count`
  and `updated_on`. The comments of a pull request are read again only when
  one of those moved, as the commit counts are when a commit moves
  (`commitCountsByRepository`, project-data.mjs). The counts travel in the
  `/api/pull-requests` response and reach the hash, so the page re-renders
  when they change.
- **B. Read the comments on demand, behind a button, like SYNC.** This saves
  requests, but the counts would be missing until clicked. The owner wants
  them in sight on the tree. Turned down.
- **C. Parse the rendered HTML of the comments in the page.** This would
  put untrusted HTML in the page's parsing path, and it still needs the same
  requests. Turned down.

## 5. Design

### 5.1 What counts

- A comment is **tagged** when its raw text (`content.raw`), after leading
  whitespace, starts with `[<circle> <Level>]`. `<Level>` is Error, Warning,
  Info or Suggestion, case ignored. `<circle>` is the non-space text before
  it: one emoji, possibly several code points. *My call:* also accept the tag
  wrapped in `**…**` and with markdown-escaped brackets (`\[…\]`). A comment
  posted through a markdown editor may carry either form, and accepting both
  costs nothing.
- **Other** counts every comment that is not tagged with one of the four
  levels, replies included. That covers people's comments and the replies
  under Claude's findings. *My call* (option A of the shaping, the designer's
  pick, not answered by the owner): it shows how much discussion a pull
  request has, and it is the simplest rule to read. A tag with an unknown
  level (`[⚪ Note]`) also counts as Other.
- **Not counted:** deleted comments (`deleted: true`), and every comment of a
  resolved thread (the root comment has a `resolution`; its replies follow
  their root). *My call:* a resolved finding has been dealt with, and the
  tree should show what is left. Cost if wrong: the owner wanted all the
  findings ever made. Then the filter on resolution goes, a one-line change.
- **The circle shown for a level** is the circle of that level's comments.
  When they differ, the most recent comment's circle wins. The circles are
  never built into the dashboard, so if the review prompt changes its colours
  the tree follows. Only the shaping's example (🔵 for Suggestion) is known.
- **Inline and general comments** count alike. The task comments of
  Bitbucket (`task_count`) are not comments and stay where they are.

### 5.2 The data

- **The request:** `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{id}/comments`
  with `pagelen=100` and a `fields=` keeping only what 5.1 reads (`id`,
  `content.raw`, `deleted`, `resolution`, `parent.id`, `created_on`, `next`).
  The fetch follows `next` until the last page, through `atlassianFetch` and a
  limiter like the commit counts'.
- **When it is read again:** the comments of a pull request are remembered
  per repository, keyed by pull request with its `comment_count` and
  `updated_on`. They are fetched again only when one of the two moved since
  the last build that showed the pull request. The builder checks whether
  resolving a thread moves `updated_on`. If neither field moves, the counts
  of a resolution show up only when something else changes on the pull
  request. That limit is acceptable: record it in the README, not as a
  failure. A pull request with `comment_count` 0 needs no request.
- **The response:** each pull request carries
  `reviewComments: { levels: [{ level, circle, count }], other }`. Levels with
  no counted comment are omitted, so the order is the display order. If the
  comments could not be read, `reviewComments` is `null` (no badge) and they
  are retried at the next build. A failure is tolerated like a commit count's,
  except a `RateLimitError`, which is rethrown (`rethrowRateLimit`, CLAUDE.md
  pitfall 3). It is not a gap of `incomplete` (commit counts are not either).
- **The hash:** `reviewComments` reaches `calculateHash` with the pull request,
  so a change re-renders the page.
- **Fixtures:** the generator gives some pull requests tagged comments, with
  a circle per level (*My call:* 🔴 Error, 🟠 Warning, 🟢 Info, 🔵 Suggestion),
  deterministically. Some get only Other comments and some none, so every
  case shows in fixture mode.

### 5.3 The row

- After the existing badges of the row (Draft, commit counts, open tasks),
  one badge per entry: `<count> <circle>`, and `<count> Other` last.
  Nothing when every count is zero or `reviewComments` is `null`.
- *My call:* each badge is a small neutral pill like the commit badges, the
  circle carrying the colour. There is no new colour, so no new token
  (CLAUDE.md pitfall 15).
- Accessibility: each badge is named for a screen reader, for example
  `role="img"` with `aria-label="2 Warning comments"`, plus a `title` with
  the same words. The circle itself is `aria-hidden`. The level word and the
  circle are escaped with `escapeHtml` (they come from a comment).
- Both themes. The 24-deep SECOLLAB stack keeps the filter pass around a
  millisecond (the counts are rendered, never filtered).

### 5.4 Records

- A release line is the owner's, but the next change bumps the version
  (memory: version 4.0.0 released): the builder bumps it to 4.1.0, adds a
  changelog entry at the top of README.md's Changelog, a requirement line in
  PRD.md, and a short README paragraph on what the badges count.

## 6. Constraints

- Server modules take `fetch` and the logs as parameters (CLAUDE.md
  conventions). The comment parsing is a pure function, tested alone.
- No real comment can be read in this chain: Bitbucket is the owner's
  (relay.md, "Only the owner"). The tag format comes from the shaping's
  example. After the merge the owner checks one real pull request.
- CRLF files keep their line endings (relay.md).

## 7. Left to the builder

- The module layout: a new `review-comments.mjs` for the pure parsing and
  counting, or functions in project-assembly.mjs.
- The limiter's size (the commit counts use 10).
- The exact markup and CSS class names.

## Delivery

1. One PR, `claude/review-risk-levels`: fetching, counting, fixtures, the row
   badges, the tests, the version 4.1.0 records. Fixes #168.

## Rulings

1. (2026-12-29) Other = every comment without one of the four tags, replies
   included (designer's pick, unattended). Cost if wrong: Other has to be
   narrowed to unknown tags, a change to one function and its tests.
2. (2026-12-29) Resolved threads and deleted comments are not counted
   (designer's call, unattended). Cost if wrong: one filter dropped.

## Progress

- 2026-12-29 Shape done: this spec.
