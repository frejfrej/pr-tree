# The behind badge syncs the stack in Claude

Date: 2026-12-29. A small change, shaped with the owner in the conversation; it
builds on `2026-12-29-user-setup-design.md` (the Claude shortcut, #172).

## Intent

A pull request late on its destination shows a red badge, `-3`. One click on it
opens the Claude of the setup with the prompt that syncs the stack up to that
pull request; the person presses Enter.

## Decided by the owner

1. The link is on the badge, and opens the Claude configured in "Your setup".
2. The prompt is `/ai-skills:sync-prs up to and including <PR>`: the command
   does what needs to be done. The wording is not editable, so the setup gains
   no field.

## Design

- `claudeSyncLink` (claude-link.js) shares the target, the clone and the fork
  rule of `claudeLink`. The prompt holds the pull request's number and no
  branch name, so the plain-name rule does not apply.
- The badge counts the commits behind the direct destination only. It is a link
  when its pull request, or one under it in the stack, is behind: a `-0` over a
  late parent still needs a sync. Proposed to the owner, not objected to.
- Without a link the badge is the `<span>` it always was; an unknown count still
  shows no badge.
- At rest the link looks like the badge; it fills on hover. Its tooltip holds the
  prompt, its accessible name the count and what it does. No new key: the badge
  is reached with Tab.

## Approaches

1. **The badge itself is the link.** *Picked, as asked.*
2. A second editable prompt in "Your setup": turned down by the owner.
3. The list of the stack's branches in the prompt: the command finds them, and
   each name would be untrusted text in a prompt.

## For the release

Merged (PR #177, 7f25673), released in 4.2.0 (2026-12-29).

* With Claude chosen in "Your setup", the red badge of the commits behind opens Claude with `/ai-skills:sync-prs up to and including <number>`: the stack is synced from its root up to that pull request
