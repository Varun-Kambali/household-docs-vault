"""How a field's text is compared. Kept apart so the document-type tables and the schemas can
both use it. An amount is rupees, a percent has its sign, and a number is a plain count ("4"
visits, "1,19,185" on an odometer): all three are read the same way and written differently."""

from typing import Literal

FieldKind = Literal[
    "text",
    "name",
    "identifier",
    "aadhaar",
    "gstin",
    "address",
    "date",
    "amount",
    "percent",
    "number",
    "list",
]
NUMERIC: frozenset[FieldKind] = frozenset({"amount", "percent", "number"})
