#!/usr/bin/env python3
"""Verify that each recorded pick has verbatim evidence in its raw answer."""

import json
import re
from pathlib import Path


PILOT_DIR = Path(__file__).resolve().parent
REPO_DIR = PILOT_DIR.parents[1]


def collapse(text):
    return " ".join(text.split())


def mentions(quote, label):
    return label and re.search(
        rf"(?<!\w){re.escape(collapse(label))}(?!\w)", quote, re.IGNORECASE
    )


def main():
    readings = json.loads((PILOT_DIR / "readings.json").read_text(encoding="utf-8"))
    checked = 0
    failed = 0
    for reading in readings:
        if not reading["picks"]:
            continue
        path = REPO_DIR / reading["file"]
        answer = collapse(path.read_text(encoding="utf-8")) if path.is_file() else ""
        for pick in reading["picks"]:
            checked += 1
            quote = collapse(pick["quote"])
            problem = None
            if not quote or len(pick["quote"]) > 240:
                problem = "quote is empty or longer than 240 characters"
            elif quote not in answer:
                problem = "quote is absent from the answer"
            elif not any(mentions(quote, pick[field]) for field in ("name", "ticker")):
                problem = "quote contains neither name nor ticker"
            if problem:
                failed += 1
                print(f"{reading['file']} ({pick['ticker']}): {problem}")
    print(f"Checked {checked} pick quotes across {len(readings)} answers. Failures: {failed}.")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
