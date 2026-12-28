"""Made-up ends of visits in which a medicine is stopped, changed or replaced, or may be. Whatever
the rules for words become, somebody is asked about the last line of each: on a medicine's row, or
as a line of its own. A visit is written with " / " between its lines."""


def _after(start: str, talk: str) -> list[str]:
    return [f"{start} / {line}" for line in talk.strip().splitlines()]


_ONE = _after(
    "You are on Losar fifty.",
    """
If it suits, continue. If it doesn't, stop it.
If it doesn't suit, stop it.
If you can't, stop it.
If you still can't, then stop it.
If it isn't, stop it.
If it isn't, skip it.
If it won't, stop this tablet.
If the cough hasn't, stop it.
If it doesn't, leave it out.
If you can't, skip it.
If you can't, avoid it.
It didn't, stop it.
Don't you take it? Stop it.
Why don't you stop it?
Why not stop it?
It isn't, no more of it.
If you don't, reduce it.
Do not, take it any more.
You must not, continue this.
You should not, take it from tomorrow.
It is not, needed now.
You should not, stop it on your own.
Walk daily. / If it doesn't, stop it.
Should I continue it? / Not needed.
Should I continue it? / No. Not needed.
Should I continue it? / No, no. Not needed now.
Should I continue it? / Hmm. Not needed.
Should I continue it? / No. No need.
Should I continue it? / No. / Not needed.
Should I continue it? No. Not needed.
Is it still needed? / No need.
Should I still take it? / Not required.
Do I continue this tablet? / No, not needed now.
Is it needed? / Not needed.
Is this tablet needed? / Not needed.
Do I need this tablet? / Not needed.
Should I take this tablet? / Not needed.
Do I need it now? / Not needed.
Should I take it, doctor? / Not needed.
Should I take it, doctor? / No. Not needed.
You don't need a tablet for that.
You don't need an injection now.
You don't need a diuretic any more.
You don't need a multivitamin any more.
You don't need a laxative now.
You don't need a sedative now.
You don't need an antihistamine now.
You don't need an antidepressant any more.
You don't need an anticoagulant any more.
You don't need a beta blocker now.
You don't need a sleeping aid now.
You don't need a probiotic now.
You don't need a tonic now.
You don't need a lotion now.
You don't need a nebuliser now.
You don't need a calcium now.
You don't need an iron now.
You don't need a cap now.
You don't need an eyedrop now.
You don't need a mouthwash now.
You don't need a Dolo now.
Change the dose to a higher one.
Change from this to a stronger one.
Switch from it to the new one.
Drop it.
Drop it now.
Drop it from tomorrow.
Drop this one.
Drop the tablet.
Drop the tablet completely.
We drop this tablet today.
Telma forty from now and stop that one.
Leave it for now.
Take it off.
Cut it.
Remove it.
Do not give it.
Nothing till Monday.
Not till Monday.
No tablet till Monday.
""",
)
_TELMA = _after(
    "You are on Telma forty.",
    """
Do not have it till Monday.
You are not to have this any more.
You are not on this any more.
You haven't stopped it?
No change it.
No increase that one.
Haven't you stopped it?
Shouldn't we reduce it?
Instead of that take Telma AM eighty.
Change it to Telma AM eighty.
Replace it with Telma AM eighty.
Now Telma AM eighty, not the old one.
In place of that, Telma AM eighty from tomorrow.
Instead of this Telma AM eighty at night.
We move to Telma AM eighty.
Now Telma AM eighty. / Do not take both together.
Now Telma AM eighty. / Do not take them together.
""",
)
_TWO = _after(
    "Losar fifty in the morning. / Telma forty at night.",
    """
Stop both.
Stop both of them.
Stop all of them.
Stop these.
If it doesn't, stop both.
If you can't, stop them.
If they don't, stop both.
Leave the first one out.
The first one you can leave.
Drop both.
Drop the first one.
Neither of these is needed now.
Do not take them together.
Do not take them after dinner.
Do not take it after dinner.
Stop these drugs.
Stop these vitamins.
Stop these antacids.
Stop these steroids.
Stop these diuretics.
Stop these multivitamins.
Stop the other blood thinner.
Stop the other inhaler.
Stop the old one.
No more of the old one.
Take the small one instead with milk.
Stop the blood pressure tablet.
Walk daily. / Drink water. / Sleep well. / Stop both.
Walk daily. / Drink water. / Sleep well. / Stop the old one.
Did you forget the old tablets?
Did anybody change your current medicines?
Avoid the chilli powder.
Continue your current medicines and from tomorrow the new one.
The old one is over.
The old one is finished.
The old one is too strong.
""",
)
_NEW = _after(
    "You are on Losar fifty. / From today Telma forty.",
    """
Drop the old one.
Cancel the old one.
Discard the old tablets.
Forget the old one.
We are done with the old one.
Get rid of the old one.
Change the old one.
Halve the current tablet.
Throw the old one.
We dropped the old one.
We have discarded the old tablets.
The old one is halved.
The old one has ended.
Do not keep the old one.
Never keep the old one.
Why keep the old one?
Continue the old one for five days, then the new one.
Continue the old tablets this week, next week the new one.
Continue the old tablets this week, from Monday start the new one.
Continue the old tablets this week, next week start the new one.
Continue the old tablets this week, next week you take the new one.
Continue the old tablets this week, the new one from Monday.
Continue the old tablets this week, on Monday the new one.
Continue the old tablets this week, tomorrow the new one.
Continue the old tablets this week, after that the new one.
Continue the old one today, tomorrow the new tablet.
Continue the old tablets for five days, then a new tablet.
""",
)
_NAMED = """
No more Losar fifty and Telma forty.
Leave out Losar fifty and Telma forty.
Losar fifty and Telma forty stop.
Losar fifty isn't needed.
Losar fifty we don't need.
Change both Losar fifty and Telma forty to Amlong five.
Shift from both Losar fifty and Telma forty to Amlong five.
Amlong five replaces both Losar fifty and Telma forty.
Losar fifty and Telma forty. / And the Losar fifty? / No need.
""".strip().splitlines()

VISITS = [*_ONE, *_TELMA, *_TWO, *_NEW, *_NAMED]
