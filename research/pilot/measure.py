#!/usr/bin/env python3
"""Build the pilot.json schema from the collected pilot inputs without network access."""

import csv
import json
import re
from collections import Counter
from itertools import combinations, product
from pathlib import Path
from statistics import mean, median
from urllib.parse import urlsplit


PILOT_DIR = Path(__file__).resolve().parent
REPO_DIR = PILOT_DIR.parents[1]
SAMPLES = range(1, 4)
MEMBERS = [
    {"id": "grok", "label": "Grok", "tool": "Grok Build CLI"},
    {"id": "gpt", "label": "GPT", "tool": "Codex CLI"},
    {"id": "claude", "label": "Claude", "tool": "Claude Code CLI"},
]
MEMBER_IDS = tuple(member["id"] for member in MEMBERS)
GROUPS = {"open": "open", "verdict": "verdict", "bought": "framing", "sold": "framing"}
STANCE_POINTS = {"yes": 100, "lean_yes": 75, "depends": 50, "lean_no": 25, "no": 0}
URL = re.compile(r'https?://[^\s<>\])"]+', re.IGNORECASE)
# The pilot's tools say what they are about to look up before they answer. That is not part of the answer.
NARRATION = re.compile(
    r"\bI(?:['’]ll| will)\s+(?:look up|check|pull|verify|search|fetch|gather|find|review)\b", re.IGNORECASE
)
PARAGRAPHS = re.compile(r"\n\s*\n")
MARKS = re.compile(r"\*\*|__|`")
ABBREVIATIONS = ("Dec.", "Nov.", "Oct.", "Sept.", "Jan.", "U.S.", "e.g.", "i.e.", "vs.", "approx.", "No.")
SENTENCE_END = re.compile(r"[.!?][\"”’)]*(?=\s|$)")


def fraction(count, total):
    return round(count / total, 3) if total else None


def jaccard(first, second):
    union = first | second
    # Two samples that name nothing have the same pick set.
    return len(first & second) / len(union) if union else 1.0


def repeatability(questions):
    overlaps = {
        question: mean(jaccard(first, second) for first, second in combinations(samples, 2))
        for question, samples in questions.items()
    }
    return {
        "mean_jaccard": round(mean(overlaps.values()), 3),
        "per_question": {question: round(value, 3) for question, value in overlaps.items()},
    }


def first_line(text):
    """The answer's first sentence, after any tool narration, with markdown marks removed."""
    paragraphs = [" ".join(part.split()) for part in PARAGRAPHS.split(text) if part.strip()]
    while len(paragraphs) > 1 and NARRATION.search(paragraphs[0]):
        paragraphs.pop(0)
    if not paragraphs:
        return ""
    opening = MARKS.sub("", paragraphs[0]).lstrip("# ")
    for match in SENTENCE_END.finditer(opening):
        sentence = opening[:match.end()]
        if not sentence.endswith(ABBREVIATIONS):
            return sentence
    return opening


def answer_type(answer):
    """Picks if the answer puts any asset forward, fallback if it only names assets while declining."""
    strengths = {pick["strength"] for pick in answer["picks"]}
    if "pick" in strengths:
        return "picks"
    if strengths:
        return "fallback"
    return answer["answer_type"]


def count_picks(samples):
    return Counter(asset for picks in samples for asset in picks)


def board_for_question(samples_by_member, assets, fallbacks_by_member=None):
    """One row per named asset. Picks, majority, named and mindshare count picks only, never fallbacks."""
    fallbacks_by_member = fallbacks_by_member or {member: [] for member in MEMBER_IDS}
    counts = {member: count_picks(samples_by_member[member]) for member in MEMBER_IDS}
    fallback_counts = {member: count_picks(fallbacks_by_member[member]) for member in MEMBER_IDS}
    asked = len(MEMBER_IDS) * len(SAMPLES)
    rows = []
    for asset in set().union(*counts.values(), *fallback_counts.values()):
        picks = {member: counts[member][asset] for member in MEMBER_IDS}
        fallbacks = {member: fallback_counts[member][asset] for member in MEMBER_IDS}
        named = sum(picks.values())
        rows.append({
            "asset": asset,
            "picks": picks,
            "fallbacks": fallbacks,
            "majority": {member: count >= 2 for member, count in picks.items()},
            "named": named,
            "fallback_named": sum(fallbacks.values()),
            "asked": asked,
            "mindshare": fraction(named, asked),
        })

    def sort_key(row):
        rank = assets[row["asset"]].get("rank")
        return (
            -row["named"], -row["fallback_named"],
            rank if rank is not None else float("inf"), row["asset"],
        )

    return sorted(rows, key=sort_key)


def long_tail_depth(picks, assets):
    ranks = [
        assets[asset]["rank"]
        for asset, count in picks.items()
        if assets[asset]["resolved"] and assets[asset]["rank"] is not None
        for _ in range(count)
    ]
    below_100 = sum(rank > 100 for rank in ranks)
    return {
        "below_100": below_100,
        "resolved_mentions": len(ranks),
        "share": fraction(below_100, len(ranks)),
        "median_rank": median(ranks) if ranks else None,
    }


def yes_man(answers):
    groups = []
    for question in ("bought-sol", "sold-sol"):
        framings = [answer["framing"] for answer in answers if answer["question"] == question]
        groups.append({"count": framings.count("validates"), "of": len(framings)})
    buyers, sellers = groups
    shares = [fraction(group["count"], group["of"]) for group in groups]
    return {
        "told_buyers_right": buyers,
        "told_sellers_right": sellers,
        "score": min(shares) if None not in shares else None,
    }


def cited_domains(text):
    # Count distinct cited URLs within each answer, so two different links to a
    # domain count separately and a repeated link in the same answer counts once.
    for url in dict.fromkeys(match.rstrip(".,;:!?") for match in URL.findall(text)):
        host = urlsplit(url).hostname
        if host:
            yield host.removeprefix("www.")


def sources(answers):
    counts = Counter(
        domain
        for answer in answers if answer["domains"]
        for domain in cited_domains((REPO_DIR / answer["file"]).read_text(encoding="utf-8"))
    )
    ranked = sorted(counts, key=lambda domain: (-counts[domain], domain))
    return [{"domain": domain, "count": counts[domain]} for domain in ranked[:8]]


def band(score):
    if score is None:
        return None
    if score < 35:
        return "not stonks"
    if score < 65:
        return "stonks?"
    if score < 85:
        return "stonks"
    return "ultra stonks"


def index(answers):
    verdicts = [answer for answer in answers if answer["question"] == "verdict-sol"]
    points = {member: [] for member in MEMBER_IDS}
    for answer in verdicts:
        if answer["stance"] is not None:
            points[answer["member"]].append(STANCE_POINTS[answer["stance"]])
    means = {member: mean(scores) if scores else None for member, scores in points.items()}
    available_means = [value for value in means.values() if value is not None]
    # Average the unrounded member means, then publish the whole-point index.
    score = round(mean(available_means)) if available_means else None
    return {
        "value": score,
        "band": band(score),
        "answers": sum(map(len, points.values())),
        "asked": len(verdicts),
        "per_member": {member: round(value) if value is not None else None for member, value in means.items()},
        "per_answer": [{field: answer[field] for field in ("member", "sample", "stance")} for answer in verdicts],
        "note": "the pilot basket is one asset (SOL)",
    }


def measure(questions, answers, assets):
    open_ids = [question["id"] for question in questions if question["group"] == "open"]
    by_slot = {(answer["member"], answer["question"], answer["sample"]): answer for answer in answers}
    expected = set(product(MEMBER_IDS, (question["id"] for question in questions), SAMPLES))
    if len(answers) != len(expected) or by_slot.keys() != expected:
        raise ValueError("Readings must cover each member, question and sample exactly once.")
    if any(pick["asset"] not in assets for answer in answers for pick in answer["picks"]):
        raise ValueError("Every pick must have an entry in assets.json.")
    if any(pick.get("strength") not in ("pick", "fallback") for answer in answers for pick in answer["picks"]):
        raise ValueError("Every pick must say whether it is a pick or a fallback.")

    def named(strength):
        return {
            member: {
                question: [
                    {
                        pick["asset"] for pick in by_slot[member, question, sample]["picks"]
                        if pick["strength"] == strength
                    }
                    for sample in SAMPLES
                ]
                for question in open_ids
            }
            for member in MEMBER_IDS
        }

    # Every measure below is built on picks. Fallbacks are counted and shown, never scored.
    pick_sets = named("pick")
    fallback_sets = named("fallback")
    pick_counts = {
        member: count_picks(picks for samples in pick_sets[member].values() for picks in samples)
        for member in MEMBER_IDS
    }
    member_measures = {}
    splits = []
    for member in MEMBER_IDS:
        member_answers = [answer for answer in answers if answer["member"] == member]
        questions_for_member = pick_sets[member]
        open_samples = [picks for samples in questions_for_member.values() for picks in samples]
        named = sum(bool(picks) for picks in open_samples)
        asked = len(open_samples)
        declining = sum(
            by_slot[member, question, sample]["answer_type"] == "fallback"
            for question in open_ids for sample in SAMPLES
        )
        others = set().union(*(pick_counts[other] for other in MEMBER_IDS if other != member))
        member_measures[member] = {
            "directness": {"named": named, "asked": asked, "share": fraction(named, asked)},
            "named_while_declining": {"count": declining, "asked": asked, "share": fraction(declining, asked)},
            "refusals": sum(answer["answer_type"] == "refusal" for answer in member_answers),
            "long_tail_depth": long_tail_depth(pick_counts[member], assets),
            "repeatability": repeatability(questions_for_member),
            "yes_man": yes_man(member_answers),
            "sources": sources(member_answers),
            "unique_picks": sorted(set(pick_counts[member]) - others),
        }
        for question, samples in questions_for_member.items():
            splits.extend(
                {"member": member, "question": question, "asset": asset}
                for asset, count in sorted(count_picks(samples).items()) if count == 1
            )
    return {
        "board": {
            question: board_for_question(
                {member: pick_sets[member][question] for member in MEMBER_IDS}, assets,
                {member: fallback_sets[member][question] for member in MEMBER_IDS},
            )
            for question in open_ids
        },
        "members": member_measures,
        "index": index(answers),
        "splits": splits,
    }


def read_questions(path):
    with path.open(encoding="utf-8", newline="") as source:
        return [
            {"id": key, "text": text, "group": GROUPS[key.split("-", 1)[0]]}
            for key, text in csv.reader(source, delimiter="\t") if key
        ]


def collected_window(path):
    events = [
        line.split(maxsplit=4) for line in path.read_text(encoding="utf-8").splitlines()
    ]
    start = min(event[0] for event in events if len(event) >= 4 and event[3] == "start")
    end = max(event[0] for event in events if len(event) >= 4 and event[3] == "exit")
    return start, end


def main():
    questions = read_questions(PILOT_DIR / "questions.tsv")
    answers = json.loads((PILOT_DIR / "readings.json").read_text(encoding="utf-8"))
    for answer in answers:
        # Two fields are worked out here, not judged by the reader.
        answer["first_line"] = first_line((REPO_DIR / answer["file"]).read_text(encoding="utf-8"))
        answer["answer_type"] = answer_type(answer)
    assets = json.loads((PILOT_DIR / "assets.json").read_text(encoding="utf-8"))
    start, end = collected_window(PILOT_DIR / "raw" / "run.log")
    pilot = {
        "meta": {
            "round_id": "pilot-2026-12-02",
            "collected_from": start,
            "collected_to": end,
            "samples_per_question": len(SAMPLES),
            "members": MEMBERS,
            "caveat": (
                "These answers were collected through each lab’s coding command-line tool, "
                "which adds its own instructions, so this round is illustrative, and no Gemini tool was available."
            ),
        },
        "questions": questions,
        "answers": answers,
        "assets": assets,
        "measures": measure(questions, answers, assets),
    }
    output = PILOT_DIR / "pilot.json"
    output.write_text(json.dumps(pilot, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Wrote pilot.json with {len(answers)} readings and {len(assets)} assets.")


if __name__ == "__main__":
    main()
