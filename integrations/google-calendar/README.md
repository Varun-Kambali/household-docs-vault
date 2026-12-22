# Reminders in Google Calendar

A small script for your own Google account. It makes a calendar called Arca and keeps it equal to the reminders the app sends from the Mac, so an Android phone's own calendar can notify with the Mac off.

- **What it may do:** make calendars, and add, change and delete events on the calendars it made. It cannot read or change your other calendars, your mail or your files.
- **What Google stores:** a short title, the date, and a few lines on whose paper it is and what to do. Policy, ID and card numbers, amounts and dates of birth stay on the Mac.
- **Who can use it:** its address takes requests without a Google sign-in, so each one must carry a secret that only the Mac holds. The script keeps a hash of it. Someone with both the address and the secret could change that one calendar and nothing else.

Connecting the Mac is not built yet. The steps below make the calendar and check that your phone alerts on time.

## Set up the calendar

1. Open [script.google.com](https://script.google.com), signed in to the account your phone's calendar uses, and choose **New project**.
2. Replace everything in `Code.gs` with [`Code.js`](Code.js).
3. Open **Project Settings** and tick **Show "appsscript.json" manifest file in editor**. Back in the editor, replace everything in `appsscript.json` with [this one](appsscript.json), and save.
4. Choose **setUp** beside **Run**, then **Run**. Google asks for permission and says it has not verified the app, because the script is your own.
5. The log gives a time ten minutes ahead. Your phone should alert at that minute with "Arca test reminder". If it does not, open the phone's calendar app and check that the Arca calendar is switched on.

## Tests

`make script-test` runs the script against stand-ins for Google's services.
