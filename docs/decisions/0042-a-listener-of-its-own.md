# 0042. The speech model runs in a program of its own
Date: 2026-12-23 · Status: accepted

## Context
A recorded visit has to become sentences with start times before anything can be written from it. [ADR 0011](0011-transcription-model.md) chose Whisper large-v3-turbo, with the silences left out and each stretch heard on its own. The model's package, `mlx-whisper`, brings torch. It runs only on a Mac with Apple silicon, whose memory the page reading models already share, and a transcript holds what a doctor said about one of us.

## Decision
- **A program, not an import.** `listener/` is a uv project with its own environment, set up by `make listener-setup`. The app never imports it: it starts `listener/listen.py`, waits and reads the answer. Its memory is returned when it ends, and a crash in the model cannot stop the app.
- **The request goes in on standard input.** The word list is a person's medicines, and any program on the Mac can read a command line. The program's error output is thrown away, because it may quote the recording.
- **The original is only read.** `afconvert`, which comes with macOS, makes a 16 kHz WAV in a private folder under staging, and Python averages the channels. The folder is removed afterwards, and at the next start if the app was killed.
- **Only long silences are left out, and the rule leans towards hearing too much.** Speech left out is lost without a word about it. What counts as silence is in `listener/stretches.py`:
  - The sound is looked at in narrow bands across the range of speech. Each band's quiet level is measured over the seconds around each moment, not over the whole recording, so a fan or traffic that stops does not hide what is said after it.
  - A moment counts when the bands stand 1.4 times above their quiet on average. A tap on the phone is taken out of this measure first; the model still hears it.
  - Only a silence of 10 seconds or more is left out, and a recording shorter than that is heard whole. No piece is longer than 15 seconds.
- **A loud room is heard whole.** When the loudest tenth of what stands out is less than 2.1 times the noise, everything is heard, silences too, and the answer says the room was noisy.
- **A recording of nothing gives nothing.** When nothing stands out, the model is not started.
- **What cannot be trusted is marked, not dropped.** A phrase said over and over, a long run of the given names in their given order, or a line the model times after the end of what it was given, is marked as not heard.
- **Every failure has one of four reasons:** the file cannot be opened, it is too long, the program died or ran past its time, or the listener is not set up on this Mac. Everything else in the app works without it.
- **The same recording gives the same words.** The model is pinned to one version, loaded from the disk only, and its random seed is fixed.

## Measured
`uv run python -m evals.listener_eval --model` on this Mac, over the five made-up visits and noise made in code. The figures are in `evals/results/2026-12-24_listener_a984055.json`. The two thresholds were chosen with other random seeds than the ones reported there.

| Case | Result |
|---|---|
| The visits as they are | 4.0% word errors on average; each heard twice gave the same sentences |
| The visits in the made-up room, with two long silences | 5.5% word errors; no line in the silences |
| Silences of 20 to 300 seconds, or a recorder left running for 30 minutes | All the talk heard, nothing of the silence |
| Noise falling or rising by 8 to 22 dB part of the way through | All the speech heard in all 96 cases |
| Steady noise 10 dB under the voices, to 5 dB over them | All the speech heard; called noisy from 5 dB under |
| A second voice 6 to 18 dB quieter, over noise 25 to 10 dB under the first | At most 2.8% of the quieter voice left out, in the worst visit |
| An empty room: white, pink, brown, ventilation and mains hum, with and without taps | Nothing heard in all 80 cases, and the model not started |

A visit took 15 to 24 seconds, the largest run held 1.9 GiB, and choosing the pieces of a two hour recording took under 2 seconds.

## Alternatives considered
- **Import `mlx-whisper` in the app.** Simpler to call, but every install and the CI image would carry torch, the model's memory would stay with a server that runs all day, and a native crash would end it.
- **A speech server that stays up.** It would save the few seconds of loading. A visit is rare, and it would hold memory for nothing the rest of the time.
- **Let Whisper read the file.** It needs ffmpeg, which macOS does not have.
- **One quiet level for the whole recording, by loudness.** I built this first. A room that grew quieter part way hid the speech after it, a quiet room with little talk was taken for a loud one, and one tap in an empty room started the model.

## Consequences
- A new Mac needs `make listener-setup` before visits can be heard. The model is 1.6 GB.
- Only steady noise is told from speech. A door, a television or passing traffic counts as something to hear, and the model may write lines for it. Whatever writes the note must not take a line on trust.
- In an empty room where a fan starts or stops, about 17 seconds around the change are heard.
- When the noise is nearly as loud as the voices, every silence is heard, so lines may be written where nobody spoke. The note has to show that the room was noisy.
- The margins are not wide. Empty rooms reach 1.29 against the threshold of 1.4. For the loud room, noise 5 dB under the voices and worse reaches 1.86 and the quiet made-up room starts at 2.70, against 2.1.
- All of this was measured on computer voices with noise made in code. A real room has not been tried.
- A line is what the model writes as one, which may be part of a sentence or several.
- `afconvert` does not open WebM. Phone recorders write M4A, which it does.
