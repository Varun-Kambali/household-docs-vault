"""Who is asking. A phone says whose it is once after it signs in, and the Mac needs no name.

This keeps people in one household from changing each other's papers by accident. It is no lock:
a phone can say it is someone else's, and Activity records that it did (ADR 0041)."""

from contextvars import ContextVar
from dataclasses import dataclass

SAY_WHOSE = "Say whose phone this is first, under Signed-in devices. Nothing was changed."
THE_MAC = "the Mac"


@dataclass(frozen=True)
class Who:
    """`person` is None on the Mac, and on a phone that has not said whose it is."""

    device: str  # its name, as Activity shows it
    person: str | None = None
    name: str | None = None
    mac: bool = False
    device_id: str = ""  # empty on the Mac


MAC = Who(device=THE_MAC, mac=True)

# Set for one request by the sign-in gate. A step Arca takes by itself, in the worker or at night,
# has nobody here, so nobody is named for it.
ASKING: ContextVar[Who | None] = ContextVar("asking", default=None)


def sender() -> dict[str, str | None]:
    """Who is sending this paper, for the item it becomes: the person if the phone has said, and the
    phone itself, which may say so later. Both None for the Mac, and for a file from Drive."""
    who = ASKING.get()
    if who is None or who.mac:
        return {}
    return {"sent_person": who.person, "sent_device": who.device_id or None}
