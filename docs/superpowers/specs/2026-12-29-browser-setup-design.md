# Your setup is kept by the browser

Date: 2026-12-29. A small change, decided with the owner in the conversation. It
reverses decision 3 of `2026-12-29-user-setup-design.md` (released in 4.2.0).

## Intent

4.2.0 kept "Your setup" in the server's `setup.json`: one for everybody using
that server, the last Save winning. The users of the dashboard all have
different setups (Git tool, Claude, prompt, folder of the clones), and the
Claude links open on the machine of whoever clicks.

## Decided by the owner

1. The setup is the browser's, not the server's.
2. All the users of the dashboard have different setups.

## Design

- One localStorage entry, `prTree.setup`, the whole setup as JSON, read and
  written by `setup-store.js`. The "Your setup" tab, its Save and Discard, the
  dashboard's rows and keys stay as they are; a line of the tab says whose it is.
- What a field may hold moves from `setup.mjs` to `setup-rules.js`. The names of
  `clonePaths` are not checked any more: they come from the tracked
  repositories and reach nobody else.
- A stored setup that is broken never stops the page: its bad fields get their
  defaults. The Save is read back, so a browser that keeps nothing (a private
  window, blocked site data) says so instead of pretending.
- The server loses `GET` and `PUT /api/setup`, `setup.mjs` and `setup.json`, and
  with them a write route anybody reaching the port could use to change another
  person's prompt.
- No migration of a `setup.json`: 4.2.0 was released the same evening. It stays
  git-ignored, so that a leftover is not committed.
- The browser keeps it per origin: `localhost:3000` and `127.0.0.1:3000` are two.

## Approaches

1. **localStorage.** *Picked:* no login, and the page keeps its theme, sidebar
   and folds there already.
2. A setup per user on the server: it needs to know who is asking, which the
   server does not (#167).
3. A cookie: sent to the server at each request for nothing, 4 kB at most.

## For the release

Merged (PR #178, 3b91a40), released in 4.2.1 (2026-12-29).

* "Your setup" is kept by your browser instead of the server's `setup.json`: the people using the same dashboard each have their own Git tool, Claude, prompt and clones
* Upgrading from 4.2: save your setup once in each browser you use, in the admin page's "Your setup" tab; a `setup.json` left by 4.2.0 is not read any more and can be deleted
