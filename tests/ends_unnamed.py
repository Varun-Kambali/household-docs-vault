"""Sixty made-up sentences in which a doctor ends, lowers, raises or replaces a medicine without
naming it. They were written before the words that ask about such a line were chosen, and are not
changed after: what they show is how many ways of saying it no list knows."""

ENDS = """
We will close this tablet now.
You can give this one up.
That tablet has done its work, we can do without it.
From Monday don't bother with it.
I am taking you off it.
Let us get rid of the night one.
You have had enough of it.
Once the strip is over, that is the end of it.
Do not buy it again.
Don't refill it.
Give your stomach a rest from it for a week.
There is no point in going on with it.
It is not doing anything for you, so let it go.
We can remove the evening one.
Keep it aside for now.
Put that one away.
You will not be having it after Sunday.
Nothing at night from today.
Take it only till Friday.
That will be the last strip.
Let's cut it out.
The course is complete, so nothing more of it.
Give a gap of ten days.
I don't want you on it any longer.
Come off it slowly.
It has to be withdrawn.
I would not carry on with it.
Forget about the white tablet.
You are finished with that one.
Let us see how you do without it.
Say goodbye to that one.
""".strip().splitlines()

OTHER_STRENGTHS = """
Take only half of it.
We will bring it down.
Cut the dose.
Break it in two and take one piece.
Make it a smaller one.
Once a day is enough now.
Go down to one at night.
The dose is too much for you, we make it less.
Take it on alternate days from now.
Go up on it a little.
We will double it.
You need a bigger dose now.
Let us try the next strength.
Take two instead of one.
From now one, not two.
We step it down after a week.
The lighter one will do for you.
""".strip().splitlines()

REPLACES = """
I am giving you something better for the pressure.
We will try another tablet for it.
I will put you on a different one.
This new one does the same job.
Use the other company's tablet from now.
Let us go back to the one you had before.
The new strip takes over from tomorrow.
You will get a different medicine in its place.
I am writing a new one for the sugar.
We exchange it for a milder one.
There is a combination tablet, so you take only that.
One tablet will now do the work of these two.
""".strip().splitlines()

SENTENCES = [*ENDS, *OTHER_STRENGTHS, *REPLACES]
