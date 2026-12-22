# 0039. Sharing a paper to Arca from another app
Date: 2026-12-22 · Status: accepted

## Context
Papers reach a phone in WhatsApp, Gmail and Photos. Getting one into Arca meant saving it, opening Arca and finding it again. An Android app can be a place to share to, and a web app can too once it is installed as a real app. [ADR 0030](0030-installable-app-and-the-shell.md) left this out because my phone had only made a shortcut then. It is installed as an app now.

## Decision
- **The manifest names Arca as a place to share photos and PDFs to.** Android then lists it in the Share sheet.
- **The phone takes the files in, not the Mac.** Android sends a share as a form that loads a page. The service worker answers it, keeps the files on the phone and opens Add. This works with the Mac asleep, with no network and while signed out.
- **Nothing is sent without a tap on Send.** The files land in the same tray as photos chosen in Add, with the same limits and the same way of waiting for the Mac. Another web site could post a file at this address, so arriving must never be enough.
- **What is shared together is one paper; a second share is another.** Two bills shared one after the other are often two people's. As pages of one paper they would be filed under one of them. The line above Send says which pages go together.
- **A shared file stays on the phone until it leaves the tray.** It goes when the paper is held for sending, taken out or refused, and at sign-out. It cannot go earlier: the next share replaces the open page, and everything the page held only in memory goes with it.
- **Every way it can fail has words on Add:** a share that arrived without its files, a file that came with only its name and nothing in it, a phone that is out of space, a file over 25 MB, a phone whose worker was not running.
- **The Mac answers the same address when no worker is running.** It reads the files to the end, keeps none, and sends the phone to Add with "Share it again".

## Evidence
- Browser tests post the same form Android does: one photo, five photos and then a PDF, two shares of photos in a row, a 26 MB file beside a good one, a share with no files, an empty file, no network, signed out, and no worker.
- Not yet seen: the Share sheet on the phone itself. That is part of the phone run.

## Alternatives considered
- **Let the Mac take the upload.** It fails exactly when the Mac is asleep, and whoever sends it has not been checked.
- **Send at once.** One tap fewer, but a photo shared by mistake would be filed, and so would one posted by another site.
- **A small Android app.** Real control over the Share sheet, and one more thing to build, sign and install.

## Consequences
- Only Android, and only when Arca was installed from Chrome. iPhone has no way to share to a web app.
- Android leaves out any file that is not a photo or a PDF before Arca sees it, so a video shared together with photos goes missing without a word.
- An installed app takes a new manifest within about a day. Installing it again is quicker.
- Photos taken in Add and not yet sent are held in memory only. A share from another app replaces the page, and they are lost.
