# 0042. The speech model runs in a program of its own
Date: 2026-12-23 · Status: accepted

## Context
A recorded visit has to become sentences with start times before anything can be written from it. [ADR 0011](0011-transcription-model.md) chose Whisper large-v3-turbo, with the silences left out and each stretch heard on its own. The model's package, `mlx-whisper`, brings torch. It runs only on a Mac with Apple silicon, whose memory the page reading models already share, and a transcript holds what a doctor said about one of us.

## Decision
- **A program, not an import.** `listener/` is a uv project with its own environment, set up by `make listener-setup`. The app never imports it: it starts `listener/listen.py`, waits and reads the answer. Its memory is returned when it ends, and a crash in the model cannot stop the app.
- **The request goes in on standard input.** The word list is a person's medicines, and any program on the Mac can read a command line. The program's error output is thrown away, because it may quote the recording.
- **The original is only read.** `afconvert`, which comes with macOS, makes a 16 kHz WAV in a private folder under staging, and Python averages the channels. The folder is removed afterwards, and at the next start if the app was killed.
- **Only long silences are left out, and the rule leans towards hearing too much.** What counts as silence is in `listener/stretches.py`:
  - The sound is looked at in narrow bands across the range of speech. Each band's quiet level is measured over the seconds around each moment, not over the whole recording, so a fan or traffic that stops does not hide what is said after it.
  - A moment counts when the bands stand 1.4 times above their quiet on average. A tap on the phone is as short as a one-word answer, so a copy with the bangs taken out says what is real, and the sound as it is counts only within 10 seconds of that. Without the limit, a tap every few seconds carries a stretch on through a long silence.
  - Only a silence of 10 seconds or more is left out, and a recording shorter than that is heard whole. No piece is longer than 15 seconds.
- **A loud room is heard whole.** When the loudest tenth of what stands out is less than 2.1 times the noise, everything is heard, silences too, and the answer says the room was noisy.
- **Noise that comes up for a while is heard and flagged.** Where even the quietest moments of 10 seconds are 0.52 times as loud as the talk elsewhere, or louder, and at least 0.4 times as loud as the loudest moments of those 10 seconds, that part is heard whether or not anything stands out in it, and the answer says the room was noisy.
- **What was not heard is said.** The answer lists every part of a second or more that the model did not hear, and together with what it heard this covers the whole recording. I tried three times to get the rule right and each time found a new way for it to guess wrong. With the list, a wrong guess is a part that can be seen and played, not a loss nobody knows about.
- **A recording of nothing gives nothing.** When nothing stands out, the model is not started, and the list is the whole recording.
- **What cannot be trusted is marked, not dropped.** A phrase said over and over, a long run of the given names in their given order, or a line it was unsure of, is marked as not heard. So is a line timed after the end of what the model was given; with word timing it keeps its times inside, so that mark is only a safety net.
- **The model's own doubt counts.** Over typing, the model writes lines nobody said, and loudness does not tell a key from a word. A line is marked when the average log probability of what was decoded with it is under -0.85, or that of its own words is under -0.9. The first figure is shared by all the lines decoded together, so it misses a made-up line among good ones. The second needs word timing, which made a visit slower. I chose the pair on real clips of Indian voices saying medicine names and on made-up recordings, to mark at most 2% of real lines. That holds only without a word list: the words are scored without the list, so a medicine name the model knew from it and heard rightly is often marked.
- **Every failure has one of four reasons:** the file cannot be opened, it is too long, the program died or ran past its time, or the listener is not set up on this Mac. Everything else in the app works without it.
- **The same recording gives the same words.** The model is pinned to one version, loaded from the disk only, and its random seed is fixed.

## Measured
`uv run python -m evals.listener_eval --model --clips <folder>` on this Mac, over the five made-up visits, one-word answers in the Mac's voices, noise, taps and keys made in code, and 160 clips of Indian voices saying medicine names, which are not in this repository. The figures are in `evals/results/2026-12-24_listener_7d613a2.json`. The thresholds in `listener/stretches.py` were chosen with other random seeds than the ones reported there. The two limits for an unsure line were chosen on the same clips and recordings they are reported on.

| Case | Result |
|---|---|
| The visits as they are | 3.9% word errors on average; each heard twice gave the same sentences; none of 288 lines marked |
| The visits in the made-up room, with two long silences | 5.8% word errors; no line in the silences |
| Silences of 20 to 300 seconds, or a recorder left running for 30 minutes | All the talk heard, nothing of the silence |
| Noise falling or rising by 8 to 22 dB part of the way through, voices with it | All the speech heard in all 96 cases; 5 of them called noisy |
| Steady noise 10 dB under the voices, to 5 dB over them | All the speech heard; called noisy from 5 dB under |
| The room's noise coming up for 20, 60 or 150 seconds, from 5 dB under the voices to 10 dB over | Called noisy and all the speech there heard in all 120 cases |
| A second voice 6 to 18 dB quieter, over noise 25 to 10 dB under the first | At most 2.8% of the quieter voice left out, in the worst visit |
| A question, one second, a one-word answer, then quiet | None of 2,352 answers lost |
| A minute of talk, then next to digital silence, as WAV and through AAC | The silence left out |
| An empty room: white, pink, brown, ventilation and mains hum, with and without taps | Nothing heard in all 80 cases |
| One voice 12 or 18 dB closer than the rest for 12 to 40 seconds | None of 30 cases called noisy |
| A minute in which nobody speaks, between talk, with a tap every 6 or 3 seconds or a key every second | 10 made-up lines in 12 recordings, 1 of them not marked |
| The same with typing at 4 to 7 keys a second | 62 made-up lines in 12 recordings, 2 of them not marked |
| The talk in those 24 recordings | 6 of 318 lines marked |
| The 160 real clips | 6 of 342 lines marked; none of the 86 lines with a medicine name written right |
| All the cases above | What was heard and what was listed cover the recording |

A visit took 20 to 24 seconds and the largest run held 1.9 GiB. For a two hour recording, reading it and choosing the pieces held under 1 GiB.

## Alternatives considered
- **Import `mlx-whisper` in the app.** Simpler to call, but every install and the CI image would carry torch, the model's memory would stay with a server that runs all day, and a native crash would end it.
- **A speech server that stays up.** It would save the few seconds of loading. A visit is rare, and it would hold memory for nothing the rest of the time.
- **Let Whisper read the file.** It needs ffmpeg, which macOS does not have.
- **One quiet level for the whole recording, by loudness.** I built this first. A room that grew quieter part way hid the speech after it, a quiet room with little talk was taken for a loud one, and one tap in an empty room started the model.

## Consequences
- A new Mac needs `make listener-setup` before visits can be heard. The model is 1.6 GB.
- A part that was given to the model but has nothing written for it is in neither list: not in the sentences and not in what was not heard. The check screen has to show such parts, so they can be played.
- A real line the model was unsure of is marked too. It stays in the answer to be read, but not to be used unchecked. With noise added to the real clips, far more lines are marked than in clean ones.
- A mark is no proof the other way: a line that is not marked can still be misheard.
- A line's end falls a little before its last sound, so whoever plays it goes on for half a second.
- Only steady noise is told from speech. A door, a television or passing traffic counts as something to hear, and the model may write lines for it. Whatever writes the note must not take a line on trust.
- One or a few very quick words with 10 seconds or more of quiet around them can be taken for taps and not heard. They are in the list of what was not heard.
- A fan that starts or stops in an otherwise empty room has its whole loud side heard, and called noisy.
- A fan whose noise is mostly lower than the voices usually comes up without the room being called noisy. All the speech was still heard in those cases.
- Noise that swells and dies away, or comes with passing cars, is not called noisy. Only the marks and the parts with nothing written tell the person then.
- Where the room is called noisy, lines may be written where nobody spoke. The note has to show that the room was noisy.
- Keys and taps in a silence still give lines, nearly all of them marked, and a few are not.
- The margins are not wide. Empty rooms reach 1.29 against the threshold of 1.4. For noise that comes up, clear recordings and the made-up room reach 0.41 and the loud parts start at 0.61, against 0.52. For a loud room, noise 5 dB under the voices and worse reaches 1.86, and the nearest quieter case, noise 10 dB under, starts at 2.57, against 2.1. The narrowest margin is the 0.4 against the loudest moments of the same 10 seconds: loud parts and clear recordings whose voices and noise change together both come close to it, and 5 of the 96 such changes are still called noisy.
- All of this was measured on computer voices with noise made in code. A real room has not been tried.
- A line is what the model writes as one, which may be part of a sentence or several.
- `afconvert` does not open WebM. Phone recorders write M4A, which it does.
