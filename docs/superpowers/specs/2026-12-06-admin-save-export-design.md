# Admin page: Save returns to the dashboard; export and import

Date: 2026-12-06. Topic #164. Follow-up to topic #157 (the admin page, PR #163, merged
4e84a63). Designed with the owner in one conversation; the choices marked
*My call* are the designer's, open to the owner's correction at approval.

## 1. Intent

The admin page chooses the tracked repositories and Jira projects. Today a
Save keeps the user on the admin page with a message and a "← Dashboard"
link; the owner wants the Save to take them back to the dashboard, with the
confirmation still in sight there. And the server's state (what is tracked,
the repositories' mappings, the SYNC conflict results) should move to
another server through the page: an export file, imported on the other
server, merged with what that server already has.

## 2. Decided by the owner (2026-12-06), don't reopen

1. A successful Save saves, then goes to the dashboard (the view the admin
   page was opened from, where "← Dashboard" goes).
2. The confirmation stays visible on the dashboard; its form is left to the
   designer (§5.2).
3. Save is disabled while a scan runs. Discard is not (nor Stop).
4. Export and import, for a server migration. `config.js` is never exported.
5. An import merges the file's `tracked.json` and `sync-cache.json` data with
   the data the server has. Unknown data is not restored.
6. The playback of 2026-12-06, accepted as a whole ("the rest is fine"):
   the tick's own scan counts as a scan for rule 3; the confirmation is a bar
   at the top of the dashboard, closed by ×, shown once; the export is one
   JSON file downloaded from the admin page; the import's tracked names are
   added to the draft (highlighted) and the user's Save applies them, while
   the mappings and the SYNC results are merged on the server at once; a
   mapping on both sides keeps the more recently scanned one, undated ones
   are combined; a SYNC result on both sides keeps the existing one;
   "unknown" is a name the server's catalogue does not list, a SYNC result of
   another conflict rule version or older than 90 days, and any field the
   format does not know.
7. Approach A (§4).

## 3. Goals, non-goals, anti-goals

Goals: the three requests above; the import and export tested like the
other write routes (CLAUDE.md, "Add or change an endpoint").

Non-goals: exporting `config.js`, the logs, the catalogue (each server reads
its own) or the cache; an import that untracks anything (it only adds);
importing into fixture mode's files (§5.5); a version bump (the owner's call
at release).

Anti-goals (a failure even if it works):
- a name from the import file reaching an Atlassian URL, `tracked.json` or
  `sync-cache.json` without an exact match against the catalogue through a
  `Set` (#105: `constructor`, `__proto__` are names like any other);
- the import or export reachable from another site (the request guard stays
  first), an import from a stale page (409), a form posting one (415);
- a Save that drops a ticked repository's Jira projects because it left
  while that repository's scan was in flight;
- the import file's text, or a name from it, through `innerHTML`
  (NFR-SEC7);
- a credential in the export.

## 4. Approaches

- **A. Two server routes (chosen).** `GET /api/export` builds one JSON file
  on the server; `POST /api/import` takes it, merges the mappings and the
  SYNC results at once, drops what is unknown, and answers the tracked names
  it knows, which the page adds to its draft for the user's Save. Each part
  goes through the path it already has; a bad file is refused before
  anything is written.
- B. Everything rides on Save: the import only fills the page's draft, and
  Save carries the mappings and the SYNC results. Discard would undo the
  whole import, but Save's body limit grows and Save would write SYNC
  results, which have nothing to do with what is tracked. Turned down.
- C. Command-line `npm run export` / `npm run import <file>`, server stopped.
  Least code, no new route, but a shell on both machines and no catalogue
  check until the next start. Turned down.

## 5. Design

### 5.1 Save returns to the dashboard (admin.js)

- On a successful `PUT /api/tracked`, the page writes the confirmation text
  (`savedText(body, new Date())`, unchanged: "Saved at 14:32: 8 repositories
  and 4 Jira projects tracked. Open dashboard tabs follow at their next
  check.") into the tab's sessionStorage under `prTree.savedNotice`
  (local-storage.js's `writeSessionStorage`; the key exported from
  app-shell.js beside `DASHBOARD_VIEW_STORAGE_KEY`), then goes to the
  `#dashboardLink` href (`window.location.assign`). `saved` is set from the
  answer first, so the `beforeunload` question does not fire. The admin
  page's own success message and its "← Dashboard" link (3A's) go; the
  follow-up catalogue read after a Save goes. An admin page reached without
  the gear (a bookmark, a new tab: nothing in sessionStorage) returns to the
  bare dashboard (`./`), which shows the confirmation the same way.
- A refused Save is unchanged: the message above the lists, the draft kept,
  the focus back on Save.
- Save is disabled while a batch scan runs (`scan !== null`) or any scan
  request is in flight (`inFlight.size > 0`, which covers the tick's own
  scan), besides today's rules (no unsaved change, saving). Discard and Stop
  stay enabled. *My call:* while Save waits for a scan, the footer's summary
  reads "Unsaved: … · Save after the scan", so the disabled button has a
  visible reason.
- *Changed on 2026-12-06, spec review (finding 3)*: while a Save is in
  flight nothing changes the draft: the ticks, Discard and the scan buttons
  are disabled (Import already is, §5.4), since a tick, a Discard or a
  scan's landing in that window would make the draft differ from the
  answer, the leave ask "Leave site?", and a cancelled leave strand the
  confirmation in sessionStorage for a later dashboard load. A successful
  Save then always leaves without the browser's question. A catalogue read
  changes the draft too (a later read drops the names the catalogue no
  longer lists): Refresh is disabled while a Save is in flight, and Save
  while a catalogue read is (`reading`), as for a scan (scoped re-review).

### 5.2 The confirmation on the dashboard (index.html, app.js, styles.css)

*My call* (the owner left the form open): a bar at the top of the main pane,
above the tree toolbar and outside `#pull-requests` (so no render replaces
it):

```
│ ✓ Saved at 14:32: 8 repositories and 4 Jira projects tracked. Open dashboard tabs follow at their next check.   ✕ │
```

- `<div id="savedNotice" class="saved-notice" role="status" hidden>`: a
  check icon (`aria-hidden`), the text in a `<span>` (`textContent`), a close
  button (`icon-button`, `aria-label="Close the confirmation"`, an
  `fa-times` icon). *Changed on 2026-12-06, spec review (finding 7)*: the
  name was "Close", which says nothing out of context (the help's is "Close
  help").
- At start, app.js reads `prTree.savedNotice` from sessionStorage, removes it
  at once, and shows the bar when it held text. It stays until × (the focus
  then goes to the main pane's first focusable control, or the page); a
  reload shows nothing (the entry is gone); a selection change, a refresh or
  a filter keeps it.
- Colours: the success tokens (a `--success-strong` border and icon, the
  surface background), both themes (pitfall 15); styles.test.mjs's checks
  apply.

### 5.3 Export (`GET /api/export`)

- Answers one JSON document (the page saves it; the route sets no
  `Content-Disposition`):

  ```json
  {
    "format": "pr-tree-export",
    "version": 1,
    "exportedAt": "2026-12-06T10:00:00.000Z",
    "tracked": {
      "repositories": ["products.oslc"],
      "jiraProjects": ["PRDOSLC"],
      "mappings": { "products.oslc": { "jiraProjects": ["PRDOSLC"], "updatedAt": "2026-12-05T20:51:29.256Z" } }
    },
    "syncResults": {
      "conflictRuleVersion": 2,
      "entries": { "products.oslc/8e28849851c5..9ada47928d0e": { "conflicts": false, "computedAt": "2026-09-12T21:37:47.000Z" } }
    }
  }
  ```

  `tracked` comes from the store (its Sets and `allMappings()`), the SYNC
  results from the sync cache: the entries of the current rule version
  computed within the last 90 days, their keys without the version prefix,
  with `computedAt` (a new `entriesForExport()` in sync-cache.mjs). Nothing
  else: no `config.js`, log, catalogue or cache entry. *Changed on
  2026-12-06, spec review (finding 4)*: "within the last 90 days" added: the
  sync cache prunes only when it writes, so entries past 90 days stay in
  memory until the next SYNC load, and the import would drop them anyway.
- Behind the request guard like every `/api` route; a GET, so no write
  guard. Sends nothing to Atlassian.
- The admin page: an "Export" button reads it through `apiFetch` and saves
  it as `pr-tree-export-YYYY-MM-DD.json` (a `Blob`, an `<a download>`
  clicked, the object URL revoked; nothing inline, CSP unchanged; checked
  in Chrome under the served policy at the spec review), then says
  "Exported to pr-tree-export-2026-12-06.json." above the lists. *Changed
  on 2026-12-06, spec review (finding 5)*: the file holds what the server
  tracks, not the ticks on screen, so with unsaved changes the message adds
  "Unsaved changes are not in it: save first to include them."

### 5.4 Import (`POST /api/import`)

**The route**, its refusals in the write routes' order (Decision 9 of PR 3's
plan), each JSON, nothing written: the request guard's 403; 415 JSON only;
409 another page build; the body through its own `express.json({ limit:
'2mb' })` (400 not JSON, 413 "Body over 2 MB"; the other routes keep
100 kB); 400 `Not a pr-tree export` unless `format` is `pr-tree-export`,
`version` is 1, `tracked` an object (its `repositories` and `jiraProjects`
lists, `mappings` an object, each optional) and `syncResults`, when present,
an object with `conflictRuleVersion` and `entries`. Then the catalogue
(cached, or read: a 503 during a pause, 500 on a failure, as the Save).

**What is kept** (the rest is dropped and counted, nothing refused for it):
- tracked repositories: strings the catalogue's repository `Set` has;
  tracked Jira projects: strings its Jira key `Set` has;
- a mapping: its repository in the catalogue, its `jiraProjects` filtered to
  catalogue keys, its `updatedAt` kept when it parses as a date (else the
  mapping is undated); a mapping left with no key is still a mapping (a
  repository whose pull requests name none);
- a SYNC result: `syncResults.conflictRuleVersion` equal to the server's
  `conflictRuleVersion` (else every result is dropped); its key
  `<repository>/<hex 7-40>..<hex 7-40>` with the repository in the
  catalogue; one of the two shapes the sync cache stores
  (sync-statuses.mjs): `{ conflicts: boolean, files?: string[], reason?: string }`
  (a complete result, or one over the file limit with conflicts known) or
  `{ error: true, reason: string }` (over the limit with none known); and
  `computedAt`, a date within the sync cache's 90 days. Only those fields
  are kept.

*Changed on 2026-12-06, spec review (finding 4)*: a date kept from the file
(a mapping's `updatedAt`, a SYNC result's `computedAt`) is written as
ISO 8601 (`new Date(…).toISOString()`), and a date after the server's now
is taken as now: an odd but parsable date, or one in the future, would
otherwise be stored as written, read "scanned just now" for good and win
every later merge. The clamp comes first, then the 90-day check (a future
`computedAt` becomes now and passes). Dates are compared through
`Date.parse`, never as strings (tracked.json accepts any string as
`updatedAt`); a mapping here whose `updatedAt` does not parse counts as
undated; a SYNC result here whose `computedAt` does not parse counts as
past the 90 days, as the sync cache's own prune treats it (scoped
re-review).

Malformed contents inside a valid envelope (a name that is not a string, a
mapping that is not an object or whose `jiraProjects` is not a list, a SYNC
entry of neither shape) are dropped and counted like unknown data, never a
400: only the envelope is refused (*My call*).

**The merge** (the server, at once):
- mappings (a new `mergeMappings(found)` in tracked.mjs, on the store's one
  write queue, memory first as `replaceMappings`): absent here, taken; both
  dated, the later `updatedAt` wins; one dated, the union of both sides'
  keys with the dated side's date (*My call*, changed below); both undated,
  the union of their keys. Written durably, logged as the store logs; never
  rejects (it logs). It reports, from memory before any await, how many of
  the file's mappings changed one here (`merged`: taken, replaced by a later
  scan, dated, or given a key it lacked) and how many left it as it was
  (`kept`), beside its write: each of the file's mappings kept after the
  catalogue check counts in exactly one of the two; equal dates are kept;
  a date taken with the same keys is merged. *Changed on 2026-12-06, spec
  review (findings 1 and 2)*: the counts were not defined (counting every
  mapping kept from the file, a second import of the same file read "6
  mappings merged" with nothing changed); and with one side dated the dated
  side won whole, dropping the undated side's keys, while the store itself
  adds a build's growth to a scanned mapping and keeps its date (Decision 4
  of PR 3's plan): those keys come from real pull requests, so they are
  kept. This refines §2 item 6 for the one-dated case (the scanned side's
  keys and date are kept, the other side's keys added), ruled by the owner
  with finding 2; with both sides dated the later still wins whole;
- SYNC results (a new `mergeEntries(entries)` in sync-cache.mjs): a key the
  cache has (under the current rule version's prefix) keeps its entry; a new
  one is added as it came, with the file's `computedAt` (not `set()`, which
  stamps now); the cache is marked changed only when something was added,
  then `save()`; it returns the counts added and kept. A write failure is
  logged, the answer still 200 (the entries stay pending for the next save,
  as today). *Changed on 2026-12-06, spec review (finding 4)*: an entry here
  not computed within the last 90 days (an unparsable `computedAt`
  included) counts as absent (the file's is added): kept, it would be
  pruned at the save and the key left with neither. `entriesForExport`,
  `mergeEntries` and the prune share that one test.
- The tracked sets are **not** changed by the import.

**The answer:**

```json
{
  "tracked": { "repositories": ["products.oslc"], "jiraProjects": ["PRDOSLC"] },
  "mappings": { "merged": 6, "kept": 24, "dropped": 1 },
  "syncResults": { "added": 110, "kept": 6, "dropped": 0 },
  "unknown": { "repositories": ["products.old"], "jiraProjects": [] }
}
```

`tracked`: every tracked name of the file the catalogue knows, tracked here
already or not; `unknown`: the file's tracked names it does not (sorted, for
the message). The page decides what is new to its draft.

**The page** (admin.js): an "Import" button opens a hidden
`<input type="file" accept=".json,application/json">`. The file is read in
the page (`file.text()`), parsed (a parse failure: "This file is not a
pr-tree export." and nothing sent), and posted through `apiFetch` (method
POST, JSON). On 200: the catalogue is read again (`loadCatalogue()`: the
merged mappings and their origins show), then the answer's `tracked` names
are added to the draft (a union: the user's ticks stay, and a name the user
had unticked is ticked again: the import's purpose; *My call*), the ones it
added highlighted as a tick's would be (`changed`), and a message above the
lists says what happened, its counts those of the names newly added to the
draft:
"Imported: 2 repositories and 1 Jira project ticked (Save to track them),
6 mappings and 110 SYNC results merged. Not found here, so not imported:
products.old." (the parts with nothing to say left out; names as text; the
counts merged are `mappings.merged` and `syncResults.added`; with nothing
ticked or merged, "Imported: nothing new.", so a second import of the same
file says so). A
refusal shows its reason (400 "This file is not a pr-tree export.", 413 "This
file is over 2 MB.", 503 the pause text, 409 the stale text); the draft is
untouched. Import is disabled while a scan runs (a batch scan or any scan
request in flight, the tick's own included, as for Save: *changed on
2026-12-06, spec review, finding 7*, "a scan runs" was ambiguous) or a Save
is in flight, and Save while an import is in flight (*My call*); the
catalogue read after an
import keeps the scans in flight and the repositories waiting for a mapping,
as a Refresh does today. The file input is cleared after each pick (the same
file can be picked again).

The merge on the server is not undone by leaving the page or by Discard:
the mappings and SYNC results are data, not choices (decision 6). Discard
drops the import's ticks with the rest of the draft, its highlights and its
message, as for any tick.

*My call:* Export and Import are link-buttons in the toolbar, after the
catalogue's age and Refresh:

```
[ Search repositories and Jira projects…   ] ☐ Tracked only   Catalogue read 12 minutes ago · ↻ Refresh · ⭳ Export · ⭱ Import
```

Below 900 px they wrap with the catalogue's age, as Refresh does.

### 5.5 Fixture mode

The tracked part works on the memory store as a Save does (a fixture import
holds until the server stops). The SYNC part: fixture mode exports no SYNC
results (`syncResults.entries` empty) and its import counts them `dropped`,
writing nothing: fixture mode writes no file (§6.3 of topic #157's spec; the
sync cache is opened there but fixture SYNC statuses never use it).
*Changed on 2026-12-06, spec review (finding 7)*, the reason that matters:
the fixture server opens the checkout's real `sync-cache.json` (index.mjs
opens it whatever the mode; a fixture start logs "sync-cache.json: N
conflict results loaded"), so an export reading it would carry the
developer's real results, and an import merging into it would write that
file. #157's §6.3 speaks of `tracked.json` only.

### 5.6 Documents

README (the admin page: Save returns to the dashboard; Export and Import,
what the file holds and what is not restored; "Network access": the import
route's 2 MB), PRD (F1 lines for the redirect and the export/import; §7.5's
two routes and their refusals; NFR-SEC9 names the import), CLAUDE.md ("Where
things are": the two routes; pitfall 1: `tracked.json` and `sync-cache.json`
are also written by an import). No version, no changelog (the owner's call).

*Changed on 2026-12-06, spec review (finding 6)*, also: PRD §14.2's CSRF
bullet (it lists the requests that change the server's state and what they
write: `POST /api/import` joins it, writing `tracked.json` and
`sync-cache.json`); README's "Network access" line on "the two routes that
change the server's state", reworded: three routes, 100 kB at most for Save
and the scan, 2 MB for the import, names of the catalogue only for all
three; README's fixture-mode bullet (an import there merges the mappings in
memory and drops the SYNC results).

## 6. Constraints

CLAUDE.md applies whole; in particular pitfalls 1 (only `public/` served; the
request guard first), 2 (names as text), 3 (every Atlassian request through
`atlassianFetch`; the import sends none beyond the catalogue read), 9
(`apiFetch` for every `/api` request, writes naming the page build), 14 (no
inline script, style or handler), 15 (colour tokens in both themes), 16
(named controls, `aria-hidden` icons, no `outline: none`), 17 (`index.mjs`
and `cache.mjs` are CRLF). Tests: `node:test`, no DOM; the routes in
server.test.mjs (fixture mode) with a test of each refusal; the merge rules
in tracked.test.mjs and sync-cache.test.mjs; the page's pure parts (the
import message, the union into the draft) in admin-model.js with tests; the
browser checks of the redirect, the bar, Save disabled during a scan, export
and import in both themes.

## 7. Delivery

One pull request, `claude/admin-save-export` to `master`, `Fixes #164`. Its
plan: `docs/superpowers/plans/2026-12-06-admin-save-export.md` (a draft
written before the spec review; the plan stage brings it in line with the
review's rulings and rehearses it). Progress lives in the plan's `## Status`
and on #164's dashboard (relay.md: specs here carry no Progress section).

## 8. Left to the builder

The names of the new functions and modules beyond those above; where the
import's validation lives (a pure module tested on its own is welcome); the
exact wording of the refusal messages beyond those given; whether the
export's `exportedAt` uses the server's clock (yes unless a reason appears).
