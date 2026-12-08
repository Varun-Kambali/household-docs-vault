"""Sets the household password of the phone scenario tests' synthetic vault. Dev only; src never
imports it.

`vault password` asks for the password on the terminal, which a test run does not have, so this
runs the same command with the prompt answered from the environment. The settings (database
path and the rest) come from the VAULT_* variables, as for the app, so it can only touch the
vault that web/playwright.config.ts points them at. The password is the value of
E2E_HOUSEHOLD_PASSWORD, a synthetic one the tests also use; it is never printed.
"""

from __future__ import annotations

import getpass
import os
import sys

from household_vault import cli


def main() -> None:
    password = os.environ.get("E2E_HOUSEHOLD_PASSWORD")
    if not password:
        sys.exit("E2E_HOUSEHOLD_PASSWORD is not set.")
    # Both prompts ("New household password" and "Again") get the same answer.
    getpass.getpass = lambda prompt="": password  # type: ignore[assignment]
    cli.main(["password"])


if __name__ == "__main__":
    main()
