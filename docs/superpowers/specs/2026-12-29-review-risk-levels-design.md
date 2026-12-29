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
- **Goal:** the counts stay right as comments are added or deleted, at the
  dashboard's usual refresh, and as they are edited or resolved, within
  about an hour (Ruling 3). Reading them never puts the Bitbucket hourly
  limit at risk.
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
  (`commitCountsByRepository`, project-data.mjs), or when the last read is an
  hour old. The counts travel in the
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
  Info or Suggestion, case ignored. `<circle>` is one emoji, of 8 code points
  at most (`\p{Extended_Pictographic}`, with its variation selectors, joiners
  and modifiers), or the shortcode of a coloured circle (`:red_circle:`,
  `:orange_circle:`, `:yellow_circle:`, `:green_circle:`, `:blue_circle:`,
  `:large_blue_circle:`), read as that circle. Any other text there is no tag
  (Ruling 5): the circle is sent to the page, and anyone who can comment
  writes it. *My call:* also accept the tag wrapped in `**…**` and with
  markdown-escaped brackets (`\[…\]`). A comment posted through a markdown
  editor may carry either form, and accepting both costs nothing.
- **Other** counts every comment that is not tagged with one of the four
  levels, replies included. That covers people's comments and the replies
  under Claude's findings. *My call* (option A of the shaping, the designer's
  pick, not answered by the owner): it shows how much discussion a pull
  request has, and it is the simplest rule to read. A tag with an unknown
  level (`[⚪ Note]`) also counts as Other.
- **Not counted:** deleted comments (`deleted: true`, which the endpoint
  still returns), pending ones (`pending: true`, a review draft not published:
  Ruling 6), and every comment of a resolved thread: one with a `resolution`,
  or with one anywhere up its chain of parents. A reply's parent may itself be
  a reply, so the chain is walked to its root, without recursion, once every
  page is read. *My call:* a resolved finding has been dealt with, and the
  tree should show what is left. Cost if wrong: the owner wanted all the
  findings ever made. Then the filter on resolution goes, a one-line change.
- **The circle shown for a level** is the circle of that level's counted
  comments on that pull request. When they differ, the most recent comment's
  circle wins: the last one listed (Bitbucket lists the oldest first). Which
  circle goes with which level is never built into the dashboard, so if the
  review prompt changes its colours the tree follows. Only the shaping's example (🔵 for Suggestion) is known.
- **Inline and general comments** count alike. The task comments of
  Bitbucket (`task_count`) are not comments and stay where they are.

### 5.2 The data

- **The request:** `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{id}/comments`
  with `pagelen=100` and
  `fields=next,values.id,values.content.raw,values.deleted,values.pending,values.resolution.created_on,values.parent.id`.
  `{repo}` is the **destination** repository, where the pull request lives
  (the commit counts ask the source repository: don't copy that). The fetch
  follows `next` until the last page, through `atlassianFetch` and a limiter
  like the commit counts'. The token scope is the listing's
  (`read:pullrequest:bitbucket`).
- **When it is read again:** the counts of a pull request are remembered per
  destination repository, by pull-request id, with the `comment_count` and
  `updated_on` they were read at and the time of the read. They are fetched
  again when one of the two moved, or when the read is an hour old (Ruling 3).
  The clock is a parameter, for the tests. A pull request whose
  `comment_count` is 0 or absent needs no request: its counts are empty.
  `comment_count` leaves deleted comments out (checked on public pull
  requests); whether it leaves resolved ones out too is not known.
- **Shared and kept like the commit counts:** a read in flight is awaited by
  the other builds that need it, never sent twice. It is known by repository,
  id, `comment_count` and `updated_on`, so a build whose listing is newer
  sends its own read instead of keeping an older one under its fields. A read is remembered at
  once, so a build ended by a rate-limit pause keeps it for the next one. A
  merged pull request's counts are forgotten. `performance.log` gets a line
  per build (fetched, shared, kept). A log line never holds a comment's text.
- **The response:** each pull request carries
  `reviewComments: { levels: [{ level, circle, count }], other }`. Levels with
  no counted comment are omitted, and the order is the display order; `level`
  is one of the four words, never the comment's own text. If the
  comments could not be read, they are retried at the next build, or, when
  Bitbucket refused them (400, 403, 404), once an hour old or once the pull
  request moved (Ruling 8). Meanwhile a
  pull request where neither field moved (the hourly read failed or was refused) keeps the
  counts it had, and any other has `reviewComments: null` (no badge). A failure is tolerated like a commit count's,
  except a `RateLimitError`, which is rethrown (`rethrowRateLimit`, CLAUDE.md
  pitfall 3). It is not a gap of `incomplete` (commit counts are not either).
- **The hash:** `reviewComments` reaches `calculateHash` with the pull request,
  so a change re-renders the page.
- **Fixtures:** the generator gives some pull requests tagged comments, with
  a circle per level (*My call:* 🔴 Error, 🟡 Warning, 🟢 Info, 🔵 Suggestion),
  deterministically, from a random stream of their own so the rest of the data
  stays what it was. Some get only Other comments and some none, so every case
  shows in fixture mode. The counts never add up to more than the pull
  request's `comment_count`.

### 5.3 The row

- In the reviewers line, after the commit counts and the open tasks and
  before the branch actions, which stay last (PRD F2.11), one badge per entry:
  `<count> <circle>`, and `<count> Other` last. They wrap with the line.
  Nothing when every count is zero or `reviewComments` is `null`.
- *My call:* each badge is a small neutral pill like the commit badges
  (`--neutral-strong`), the circle carrying the colour. There is no new
  colour, so no new token (CLAUDE.md pitfall 15).
- Accessibility: each badge is named for a screen reader, for example
  `role="img"` with `aria-label="2 Warning comments"` ("1 Warning comment",
  "4 other comments"), plus a `title` with the same words. The circle itself
  is `aria-hidden`. The circle comes from a comment: it is escaped with
  `escapeHtml`, although the server only lets an emoji through.
- Both themes. The 24-deep SECOLLAB stack keeps the filter pass around a
  millisecond (the counts are rendered, never filtered).

### 5.4 Records

- No version bump and no changelog entry: a release is the owner's (relay.md,
  Ruling 4).
- PRD.md: requirement F2.13, and the comments in §7.4 (what is remembered, the
  hourly read, the shared reads).
- README.md: a line in the features on what the badges count, what they leave
  out, and that resolving a thread can take about an hour to show.
- CLAUDE.md: the new module if there is one, and the new performance.log line.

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
   badges, the tests, the records of 5.4. Fixes #168.

## Rulings

1. (2026-12-29) Other = every comment without one of the four tags, replies
   included (designer's pick, unattended). Cost if wrong: Other has to be
   narrowed to unknown tags, a change to one function and its tests.
2. (2026-12-29) Resolved threads and deleted comments are not counted
   (designer's call, unattended). Cost if wrong: one filter dropped.
3. (2026-12-29, spec review) A remembered read of the comments is read again
   once it is an hour old, even when nothing moved. Whether
   resolving a thread moves `comment_count` or `updated_on` could not be found
   out without the owner's Bitbucket; if it moves neither, a resolved review
   would keep its badges for good without this. Cost if wrong: about 110 needless requests
   an hour on the largest selection; one condition dropped.
4. (2026-12-29, spec review) No version bump nor changelog entry in the PR:
   relay.md leaves the release to the owner. Cost if wrong: both written at
   the release, as for 4.0.0.
5. (2026-12-29, spec review) The circle of a tag is an emoji (or a coloured
   circle's shortcode), 8 code points at most; anything else is not a tag and
   counts as Other. Cost if wrong: a tag without an emoji is counted as Other
   until one pattern is widened.
6. (2026-12-29, spec review) Pending comments are not counted: they are not
   published yet. Cost if wrong: one filter dropped.
7. (2026-12-29, plan review) The plan's decisions 1 to 6 as recommended: a
   module of its own, a limiter of its own (10 pull requests at once), the age
   of a read told from its start, the merged pull requests forgotten at the end
   of a build, an unreadable answer logged without its text, the fixtures
   counted by the real rule. Cost if wrong: each is local to
   `review-comments.mjs` or the fixtures.
8. (2026-12-29, plan review) A read Bitbucket refuses (400, 403, 404) is
   remembered like an answer, as the boards Jira refuses are (#166): asked
   again at every build, about 110 refusals every two minutes would pass the
   hourly limit and pause the whole dashboard. Cost if wrong: a refusal that
   was passing leaves a pull request without badges for an hour at most.

## Progress

- 2026-12-29 Shape done: this spec.
- 2026-12-29 Spec reviewed: 16 findings, all applied; Rulings 3 to 6 added;
  the re-review's 3 minor findings applied.
- 2026-12-29 Plan written and rehearsed:
  `docs/superpowers/plans/2026-12-29-review-risk-levels.md`, 4 tasks,
  7 decisions for the plan review.
- 2026-12-29 Plan reviewed: 5 findings, all applied and rehearsed; Rulings 7
  and 8 added.
- 2026-12-29 Built: the plan's 4 tasks, 616 tests, 614 pass, 0 fail, 2 skipped;
  checked in the browser on the fixtures, both themes.
- 2026-12-29 PR #169 reviewed: 3 Minor findings, all fixed (566ea07); §5.2 now
  asks `resolution.created_on` instead of `resolution.type`; 617 tests, 615
  pass, 0 fail, 2 skipped.
- 2026-12-29 PR #169 security reviewed: d6f5404 (the origins an Atlassian
  request may go to, the repository encoded in the comments URL); 619 tests, 617
  pass, 0 fail, 2 skipped. Merged (ff7a2c9), released in
  4.1.0.
