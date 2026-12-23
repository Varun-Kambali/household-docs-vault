# 0011. Visits are transcribed on the Mac, and no medicine is saved on the transcript's word alone
Date: 2026-11-13 · Status: accepted, amended 2026-12-23 (the model is now Whisper large-v3-turbo, and a list of known medicines no longer settles a name; see the end)

## Context
In M5 the app turns a recorded doctor's visit, always in English, into a checkup note, so medicine names and doses have to be right. The M1 spike rendered five synthetic visits (a BP follow-up, a diabetes review, a child's fever, a post-surgery check and an eye check, with 22 medicines, 20 of them with a dose) using the Mac's Indian English voices and light room noise, and ran two local models three times each. The rule set before the run was the lowest word error rate among models that find every medicine in at least 4 of 5 visits at a real-time factor under 0.5. Method and numbers: `docs/spikes/transcription.md`; results: `spikes/transcription/results/2026-11-12_*_4e9ae6b_r*.json`.

| Model | Word error rate | Medicines found, name and dose | Visits with every medicine | Real-time factor | Peak memory |
|---|---|---|---|---|---|
| Parakeet TDT 0.6B v2 (parakeet-mlx) | 4.18% | 16 of 22 | 0 of 5 | 0.017 to 0.018 | 961 to 1,025 MiB |
| Whisper large-v3-turbo (mlx-whisper) | 3.71% | 14 of 22 | 0 of 5 | 0.032 to 0.036 | 1,818 to 1,857 MiB |

Neither model met the rule. Both are far faster than needed, and both misspell medicine names even when they hear the dose ("atovastatin" for atorvastatin, in both).

## Decision
Parakeet TDT 0.6B v2 transcribes visits, and no medicine reaches a saved note on the transcript's word alone. Each medicine name in the draft note is matched against that visit's prescription, when one is filed, and against a list of known medicine names. A name that matches neither is shown to me to confirm or correct before the note is saved. The target is no wrong medicine saved without my OK.

The spike does not settle which model is better: Whisper has the lower word error rate and Parakeet finds more medicines. I chose Parakeet because the medicines matter more than the other words in a checkup note, it uses about half the memory, and in the earlier runs that were replaced after a dataset fix (results at commit 85795a4) Whisper repeated phrases and varied from run to run, while Parakeet did not.

## Alternatives considered
- **Whisper large-v3-turbo.** Lower word error rate, but two fewer medicines, and the replaced runs showed it looping.
- **I confirm every medicine by hand.** The safest, but a step on every visit even when the prescription agrees.
- **Save the note as heard, with medicines marked unchecked.** The fastest, but a note could be read before anyone checks it.
- **Steer the model with a medicine vocabulary** (Whisper's initial prompt). Not tried; Parakeet takes no prompt.

## Consequences
- M5 needs an openly licensed list of medicine names, generic and Indian brand names, and a matcher that is measured on this visit set before it is relied on.
- The check leans on the visit's prescription being filed. When there is none, more names come to me.
- The voices are text to speech, cleaner and more regular than a real clinic, and there are only five visits on one machine. A real recording made for the purpose is the check that matters.
- The visit audio is not in the repo, because Apple's licence for its voices does not cover public sharing; `make visits` recreates it on a Mac.

## Amended 2026-12-23
Before building the feature I tested again: five models instead of two, 160 short clips of real Indian speakers as well as the five made-up visits, word lists, and a room with echo, noise and long silences. Method and numbers: `docs/spikes/transcription.md`, "Second test".

- **Whisper large-v3-turbo writes the transcript,** not Parakeet. Without a list it wrote 159 of the 209 medicine names in the clips correctly or close enough to match, against 147 and 144 for the two Parakeet versions, 150 for Qwen3-ASR and 136 for Granite Speech. It was the only model with lists that never wrote a listed name nobody had said. Qwen3-ASR makes fewer mistakes on the computer voices (1.4% of words against 4.1%), and on names the gap between the two is too small to be sure of. It also recited its list now and then: 11 names nobody said with a list of 12, and 196 with a list of 200. In a medical note that is the worse fault. Whisper also needs half the time and less than half the memory.
- **The Mac leaves out the silences, and Whisper hears each stretch on its own.** In long pauses Whisper on its normal settings repeated itself without end: 929 extra words over five visits, among them a medicine instruction written twice. With the pauses left out and no memory of the stretch before, 25 were left, and an empty room gave no words at all.
- **Only a prescription or a person settles a medicine.** I had planned to accept a name that is on a list of known medicines too. Such a list says that a medicine exists, not that the doctor said it.
- **Two listens, kept apart.** The transcript that is compared with the prescription is made without a list. A list taken from the prescription would pull the transcript towards it and hide the difference the check is there to find. A second listen, over the few seconds around a doubtful name and with the person's own medicines as its list, only offers a spelling. With the right name on a list of 12, Whisper got 193 of 209 instead of 159.

What this does not show: how a real consulting room sounds through a phone. The room was made in code and the visits are computer voices. A made-up visit acted by two people and recorded on a phone is the check before the feature is called done.
