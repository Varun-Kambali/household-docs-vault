# M4b findings: exploratory testers

Task 81, Step 3 (ProjectWork rule 19). Four testers, one at a time, on a fresh copy of the synthetic sample vault served as a phone behind `tailscale serve` would see it (Galaxy S24 on Chromium, iPhone 15 on WebKit) and as the Mac at 1440 px:

| Tester | Knows |
|---|---|
| Claude, with context | the requirements, the case study and the design system |
| Claude, blind | only why the app was built: a family's papers are scattered; one app to find, ask and add them, from the Mac and two phones |
| Antigravity, with context | the same documents, judging the Claude testers' recordings and screenshots |
| Antigravity, blind | only the why, judging the same recordings |

Antigravity cannot drive a browser in a headless run, so it judges recordings instead (Step 2).

Each finding: who found it, the phone, steps, and what was done: fixed (with the commit and test) or kept, with the reason.
