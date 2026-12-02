# 0025. The nightly run, the launch agent and one app at a time
Date: 2026-12-01 · Status: accepted

## Context
The app has to keep working when I am not at a terminal: watching Inbox, working out reminders and keeping a restore point of the database, which lives on the Mac's disk and not in Drive ([ADR 0006](0006-database-on-the-mac.md)). Starting it at login with `launchd` is the natural way, and it brings two problems: a second copy of the app could run beside it, and a crashed agent looks loaded when it is not.

## Decision
**The backup.** Once a day the app copies its database with SQLite's own backup API into a database held in memory, serialises that and writes the bytes through `VaultRoot.write_atomic` to `_system/backup/vault-YYYY-MM-DD.db`. No temporary file exists outside the vault, and a live database is never copied byte by byte while it is being written. The 14 newest copies are kept. `Secrets.kdbx` is never read or copied. The leak scan reads a backup copy value by value, as it reads the live database.

**When.** The run is due once a local day, at or after 02:00, or at the first moment after that when the Mac is awake. The day is marked only after the backup is written. If the vault folder is away, nothing is marked and the app tries again ten minutes later, with one activity line for the first failure of a day. The same run writes every What we have page again ([ADR 0024](0024-what-we-have-and-its-pdf.md)).

**The launch agent.** `vault agent install` writes a plist for `~/Library/LaunchAgents` with `plistlib`, so a path with spaces or an ampersand is escaped correctly. It uses the absolute path of `uv`, because `launchd` has no `PATH`, and refuses to run from a git worktree under `.worktrees/`, whose checkout can disappear. It runs at load and does not restart on a crash, so a crash shows in the log and does not loop. Its output goes to the app's own log folder, the one the leak scan reads. `uninstall` unloads it and deletes the plist.

**Status tells running from dead.** `launchctl` calls an agent loaded even when its app died at login. `status` reads the agent's state and last exit code and says `running`, or `not running (last exit N)` with the log to read.

**One app at a time.** The worker ends and requeues every job that is running when it starts, so a second `vault run`, `vault process` or `vault index --rebuild` on one database would take the first one's work away. The first process takes an exclusive `flock` on a file beside the database, which the operating system drops however the process ends. A second one exits at once and names the launch agent as the likely holder.

**Installing is my step.** The tests use a temporary home and a stand-in for `launchctl`, so no test installs anything. I run the real `install` once, log out and in, and check that `status` says `running` and the app opens. macOS may ask whether `uv` or `python` may use Downloads or Google Drive, and only a real login shows that. I did it on 2026-12-02: after logging back in, `status` said `running` and the app opened.

## Alternatives considered
- **A cron job or a sleeping thread started by hand.** Neither runs at login or catches up after sleep.
- **Copying the database file.** It can be caught mid-write. The backup API gives a consistent copy.
- **A PID file for the single-instance guard.** It goes stale after a crash. A lock the system releases cannot.
- **Closing M4a on automated tests and moving the real install to M4b (D-022).** Rejected: the privacy prompts cannot be found any other way.

## Consequences
After moving the checkout I must run `install` again. The nightly copy is a restore point and not a sync: a restore means copying a file back by hand with the app stopped.
