# 0026. A renewal retires the document it replaces
Date: 2026-12-01 · Status: accepted

## Context
Last year's policy stays filed, because nothing is thrown away. The first M4a build kept every document separate (the plan's Review Focus 17), so a renewed policy stayed Expired in What we have for ever and its renewal reminder kept showing. The opus range review found this, and I changed my mind (D-022).

## Decision
**A newer document of the same kind retires the older one.** One function, `replaced_by(store)` in `reminders/renewal.py`, returns each replaced document's id and the id of the newest one that replaces it. What we have and Coming up both ask it, so they cannot disagree. A replaced document shows "Renewed", leaves Needs attention and has no reminder.

**Matched per type**, within the same type and owner, and only when the newer document's date is strictly later:
- vehicle papers (vehicle policy, registration certificate, PUC, FASTag): the registration number. Two cars in one household share an insurer and people, so for a vehicle policy those are not a match;
- passport and driving licence: the owner alone, because the number changes on renewal;
- life policies: the policy number only;
- other policies: the policy number, or the same insurer for the same insured people when the newer policy starts within 45 days of the older one's end, before or after. A renewal follows the old policy in time; two policies I hold together (a base health policy and a super top-up, or two policies on one life) overlap, so they stay separate. Without a readable start date there is no match on insurer and people.

**What stays in attention.** An expired document with no newer match stays there. A document with a different registration number, or a different policy number from a different insurer, is a separate thing and is not retired. Two documents whose dates tie do not retire each other.

**Reverses part of Review Focus 17.** The plan kept every document separate to avoid the app guessing wrongly that one paper replaces another. The cost showed up in the first real use. The rules above guess only on identifiers that name the same thing, and a wrong guess hides a warning, so each key is narrow.

## Alternatives considered
- **Keep every document separate (the first build).** Honest, but it fills attention with old papers.
- **Ask me to mark a renewal.** Another chore per document, and one I would forget.
- **Match on type and owner alone.** A second car's policy would retire the first's.

## Consequences
A wrong match hides a real warning, so the old document stays filed and listed with its status. Types with no match key (a warranty, a rent agreement) are never retired this way.
