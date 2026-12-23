# 0042. The speech model runs in a program of its own
Date: 2026-12-23 · Status: accepted

## Context
A recorded visit has to become sentences with start times before anything can be written from it. [ADR 0011](0011-transcription-model.md) chose Whisper large-v3-turbo, with the silences left out and each stretch heard on its own. The model's package, `mlx-whisper`, brings torch, about 530 MB. It runs only on a Mac with Apple silicon, the Mac has 16 GB that the page reading models already share, and a transcript holds what a doctor said about one of us.

## Decision
- **A program, not an import.** `listener/` is a uv project with its own environment, set up by `make listener-setup`. The app never imports it: it starts `listener/listen.py`, waits and reads the answer. Its memory is returned when it ends, and a crash in the model cannot stop the app.
- **The request goes in on standard input.** The word list is a person's medicines, and any program on the Mac can read a command line. The program's error output is thrown away, because it may quote the recording.
- **The original is only read.** `afconvert`, which comes with macOS, makes a 16 kHz WAV in a private folder under staging, and Python averages the channels. The folder is removed afterwards, and at the next start if the app was killed.
- **Pauses are left out, unless the room is too loud to find them.** A stretch is speech when it is louder than the recording's own quiet. With noise 10 dB under the voices that left out 0.2% of the speech, at 5 dB 1.3%, at 3 dB 10% and at 0 dB 62%, without a word about it. So when the loud moments (90th percentile) are less than three times the quiet ones (10th), everything is heard, in stretches of at most 15 seconds, and the answer says the room was noisy. That ratio was about 3.8 at 10 dB and 2.4 at 5 dB, and 4.0 or more in the made-up room with echo and long pauses.
- **What cannot be trusted is marked, not dropped.** A phrase that comes three times in a row over eight words or more, or six of the given names in their given order, is marked as not heard.
- **Every failure has one of four reasons:** the file cannot be opened, it is over two hours, the program died or ran past its time (120 seconds plus half the recording), or the listener is not set up on this Mac. Everything else in the app works without it.
- **The same recording gives the same words.** The model is pinned to one version, loaded from the disk only, and its random seed is fixed.

## Measured
On the five made-up visits, on this Mac: 3.8% word errors on average (3.9% in the speech test) and 5.7% in the made-up room (6.0%). A visit of about four minutes takes about 11 seconds, and the peak memory of one run was 2.6 GiB. Each visit heard twice gave the same sentences.

## Alternatives considered
- **Import `mlx-whisper` in the app.** Simpler to call, but every install and the CI image would carry torch, the model's memory would stay with a server that runs all day, and a native crash would end it.
- **A speech server that stays up.** It would save the few seconds of loading. A visit is rare, and it would hold memory for nothing the rest of the time.
- **Let Whisper read the file.** It needs ffmpeg, which macOS does not have.

## Consequences
- A new Mac needs `make listener-setup` before visits can be heard. The model is 1.6 GB.
- A room with nobody speaking and only a steady noise counts as too loud, so all of it is heard, and the model makes up sentences for it. In one test, 60 seconds of noise gave 41 lines, 13 of them unmarked. Whatever writes the note must not take a noisy recording's words on trust.
- The ratio is one number for the whole recording. A voice much quieter than the other, in a room where the louder one is clear, can still be left out.
- A line is what the model writes as one, which may be part of a sentence or several.
- `afconvert` does not open WebM. Phone recorders write M4A, which it does.
