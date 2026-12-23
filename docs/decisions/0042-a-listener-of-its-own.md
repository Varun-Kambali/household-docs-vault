# 0042. The speech model runs in a program of its own
Date: 2026-12-23 · Status: accepted

## Context
A recorded visit has to become sentences with start times before anything can be written from it. [ADR 0011](0011-transcription-model.md) chose Whisper large-v3-turbo, with the silences left out and each stretch heard on its own. The model's package, `mlx-whisper`, brings torch, about 530 MB. It runs only on a Mac with Apple silicon, the Mac has 16 GB that the page reading models already share, and a transcript holds what a doctor said about one of us.

## Decision
- **A program, not an import.** `listener/` is a uv project with its own environment, set up by `make listener-setup`. The app never imports it: it starts `listener/listen.py`, waits and reads the answer. Its memory is returned when it ends, and a crash in the model cannot stop the app.
- **The request goes in on standard input.** The word list is a person's medicines, and any program on the Mac can read a command line. The program's error output is thrown away, because it may quote the recording.
- **The original is only read.** `afconvert`, which comes with macOS, makes a 16 kHz WAV in a private folder under staging, and Python averages the channels. The folder is removed afterwards, and at the next start if the app was killed.
- **Only long silences are left out, and the rule leans towards hearing too much.** Speech left out is lost without a word about it, and the person being seen often sits further from the phone than the doctor. My first rule called a moment speech at 1.6 times the recording's quiet level and left out pauses of two seconds. With one voice 12 dB quieter and noise 10 dB under the louder one, it lost 75% of the quieter voice and said nothing. Now a moment counts at 1.3 times the quiet level, and only a silence of ten seconds or more is left out.
- **A loud room is heard whole.** When the loud moments (90th percentile) are less than three times the quiet ones (10th), everything is heard, in stretches of at most 15 seconds, and the answer says the room was noisy.
- **A recording of nothing gives nothing.** When neither the loud moments (99th percentile) nor the loudest second reaches 1.25 times the quiet level, the model is not started. Heard whole, 60 seconds of noise had given 41 made-up lines. Noise alone stays under 1.18 and speech 5 dB under the noise reaches 1.35. The loudest second is there for a few words in a long recording: ten seconds of talk in twenty minutes look like noise to a percentile.
- **What cannot be trusted is marked, not dropped.** A phrase that comes three times in a row over eight words or more, or six of the given names in their given order, is marked as not heard.
- **Every failure has one of four reasons:** the file cannot be opened, it is over two hours, the program died or ran past its time (120 seconds plus half the recording), or the listener is not set up on this Mac. Everything else in the app works without it.
- **The same recording gives the same words.** The model is pinned to one version, loaded from the disk only, and its random seed is fixed.

## Measured
On the five made-up visits, on this Mac: 3.8% word errors on average (3.9% in the speech test) and 5.6% in the made-up room (6.0%), with nothing written in its 45-second silences. A visit of about four minutes takes about 11 seconds, and the peak memory of one run was 2.6 GiB. Each visit heard twice gave the same sentences.

With the second voice made 6 to 18 dB quieter, over noise 25, 15 and 10 dB under the first, the rule leaves out under 2% of the quieter voice on average in every case but one: 18 dB quieter with the noise at 10 dB, 4.9% on average and 18% in the worst visit, where the model missed nearly every word even when it heard everything. Where the model can make the words out, what it writes matches what it writes from the whole recording, give or take where the pieces are cut.

## Alternatives considered
- **Import `mlx-whisper` in the app.** Simpler to call, but every install and the CI image would carry torch, the model's memory would stay with a server that runs all day, and a native crash would end it.
- **A speech server that stays up.** It would save the few seconds of loading. A visit is rare, and it would hold memory for nothing the rest of the time.
- **Let Whisper read the file.** It needs ffmpeg, which macOS does not have.

## Consequences
- A new Mac needs `make listener-setup` before visits can be heard. The model is 1.6 GB.
- A room whose noise comes and goes (traffic, a door, a television) looks like something to hear. Its silences are kept, and the model may fill them. Whatever writes the note must not take a line on trust.
- The quiet level is one number for the whole recording. A voice 18 dB under the other with noise 10 dB under the louder one, so 8 dB below the noise, can still be left out without the room being called noisy.
- A line is what the model writes as one, which may be part of a sentence or several.
- `afconvert` does not open WebM. Phone recorders write M4A, which it does.
