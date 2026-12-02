# 0024. What we have: one summary, shown on screen and drawn to a PDF
Date: 2026-12-01 · Status: accepted

## Context
The point of the vault is that someone else could find out what exists, what is missing and what runs out. That needs one page per person, on the screen and as a printable file in that person's folder. Both must be safe to hand to a relative, so neither can hold an identifier in full or any secret.

## Decision
**One model, two outputs.** `summary/model.py` builds a person's summary from the filed documents, a per-person checklist and the reminder rules: what needs attention (expired, running out, not on file, no nominee found), then rows by area with status, key details, where the paper is kept and where the login is kept. The screen shows it, and `summary/pdf.py` draws the same data.

**Home has its own page.** A household-wide document (a rent agreement) belongs to `home`, which gets a page and a PDF like a person. A document owned by home also shows on a person's page when it is linked to them.

**Masked at the source.** An identifier value shows its last four characters only, on the screen and in the PDF. The two notes I type by hand (where the paper is, where the login is) go through one mask (`mask_text`): a card-shaped run keeps four digits, and PAN, GSTIN, Aadhaar and any long digit run are masked, as is the document's own identifier. Card numbers and CVVs never appear. A note that looks like a card number is refused when I save it and told to go in `Secrets.kdbx`.

**The PDF is rendered from the masked summary only.** reportlab draws it in invariant mode, so the same summary gives the same bytes, with the title as the only metadata. It is written through `VaultRoot.write_atomic` into that person's folder as `<Person> - What we have.pdf`, and only when its bytes differ from the file already there, so Drive does not sync a copy that did not change. A cell is capped in length so one very long note cannot stop the page.

**One summary job rewrites every changed owner.** Filing, an undo and a saved note queue a single summary job (a second is never queued behind a waiting one). It writes every owner's page, and one owner's failure is one activity line that names no content and does not stop the others. The nightly run writes every page again so the dates move with the day.

## Alternatives considered
- **HTML to PDF through a browser engine.** A large dependency and a headless browser for a one-page table. reportlab is one pure-Python package.
- **A per-person page written only when I press a button.** The PDF would go stale, and the page I hand someone is the one that matters.
- **Showing identifiers in full to me and masking only the PDF.** Two code paths for the same values is how a leak starts. One mask serves both.

## Consequences
The PDF font is Helvetica, which holds Latin-1 only, so a name or note in Devanagari or another script prints as "?". That is a known limit of M4a. Embedding a font that covers those scripts would fix it and is not built.
