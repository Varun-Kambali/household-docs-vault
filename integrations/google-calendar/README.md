# Reminders in Google Calendar

A small script for your own Google account. It makes a calendar called Arca and keeps it equal to the reminders the app sends from the Mac, so an Android phone's own calendar can notify with the Mac off.

- **What it may do:** make calendars, and add, change and delete events on the calendars it made. It cannot read or change your other calendars, your mail or your files.
- **What Google stores:** a short title, the date, and a few lines on whose paper it is, what to do, where the original is kept and a link that opens it in the app. A health check-up says only that it is due. Policy, ID and card numbers, amounts and dates of birth stay on the Mac.
- **Who can use it:** its address takes requests without a Google sign-in, so each one must carry a secret that only the Mac holds. The script keeps a hash of it. Someone with both the address and the secret could change that one calendar and nothing else.

## Set up the calendar

1. Open [script.google.com](https://script.google.com), signed in to the account your phone's calendar uses, and choose **New project**.
2. Replace everything in `Code.gs` with [`Code.js`](Code.js).
3. Open **Project Settings** and tick **Show "appsscript.json" manifest file in editor**. Back in the editor, replace everything in `appsscript.json` with [this one](appsscript.json), and save.
4. Choose **setUp** beside **Run**, then **Run**. Google asks for permission and says it has not verified the app, because the script is your own.
5. The log gives a time ten minutes ahead. Your phone should alert at that minute with "Arca test reminder". If it does not, open the phone's calendar app and check that the Arca calendar is switched on.

## Connect the Mac

1. In the script, choose **Deploy**, then **New deployment**. Pick **Web app**, set **Execute as** to **Me** and **Who has access** to **Anyone**, and choose **Deploy**. Copy the **Web app URL**; it ends with `/exec`.
2. On the Mac, in this repository's folder, run `uv run vault calendar connect --app` and paste the address.
3. Back in the script, choose **newSecret**, then **Run**. Copy the secret from the log and paste it at the Mac's next question, where it stays hidden. Only people who can edit the script can see that log.

The Mac sends the reminders at once and says how many it added. From then on it sends changes within a minute (later while it is filing papers), and the whole list once a night, which also puts back a reminder moved or deleted on the phone. **Signed-in devices** in the app shows when the calendar was last brought up to date.

- `uv run vault calendar status --app` says how it is going and, after a failure, what to do.
- `uv run vault calendar send --app` sends now.
- `uv run vault calendar disconnect --app` empties the calendar and forgets the address and the secret.
- After changing the script's code, choose **Deploy**, **Manage deployments**, edit the deployment and pick **New version**. The address stays the same.
- If someone may have the secret, run **newSecret** again and connect again. The old secret stops working at once.

## Tests

`make script-test` runs the script against stand-ins for Google's services.
