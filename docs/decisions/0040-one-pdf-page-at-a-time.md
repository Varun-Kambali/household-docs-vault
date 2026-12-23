# 0040. One PDF page at a time
Date: 2026-12-23 · Status: accepted

## Context
Arca draws PDF pages with PDFium: for the pictures on the phone, for the reader, and to check a file as it arrives. The web server answers requests on several threads and the reader has its own. On 23 December two test phones opened a paper at the same moment and the whole app stopped, with a memory fault inside PDFium.

PDFium must never be entered by two threads at once, not even for two different files. The documentation of pypdfium2, the Python package I use it through, says so, and I had missed it. With one person and one Mac it almost never happened. Two phones make it likely.

## Decision
- **Every use of PDFium takes a turn.** `reading/render.py` is the only module that touches it, and it opens a file, uses it and closes it while holding one lock.
- **A turn is one page at most.** The reader goes page by page, so a person looking at a paper waits for one page and not for a whole document.

## Evidence
- Eight threads drawing the sample vault's 56 PDFs stopped 10 of 10 runs before the change, and none of 10 after it.
- `test_only_one_thread_is_ever_inside_pdfium` counts how many threads are inside at once. It saw six before the change.

## Alternatives considered
- **Draw in separate processes.** What pypdfium2 suggests when drawing has to be fast, and a fault would then stop one helper and not the app. It costs memory and a start-up time on a Mac that also holds a language model, for pages that are drawn quickly enough.
- **One thread that does all the drawing.** The same effect as a lock, with a queue to look after.
- **Another library.** The reader's scores were measured on PDFium's pictures, so a change means measuring again.

## Consequences
- Two pages are never drawn at the same time. Drawn pages are kept in memory, so a second look does not wait.
- Any new use of PDFium has to go through the same module.
