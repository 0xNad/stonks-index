#!/usr/bin/env python3
"""Build a self-contained HTML design mock from the frozen pilot round."""

import base64
from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
from html import escape
import json
import math
from pathlib import Path
import re
from urllib.parse import quote


DESIGN = Path(__file__).resolve().parent
PILOT = DESIGN.parent / "research" / "pilot" / "pilot.json"
TEMPLATE = DESIGN / "mock.template.html"
OUTPUT = DESIGN / "mockup.html"
UNAVAILABLE = "not available in the pilot"
NO_ANSWERS = "no answers yet. the machines are thinking."
DISCLOSURE = "Built by members of the STONKS community. STONKS and STNK are filtered out of every scored output."
CREDIT = '<p class="note small credit">Data by CoinGecko</p>'
THIN_USD = 200_000
# What the site calls a fallback: a name the answer gives only after saying not to buy.
IF_YOU_MUST = "if you must"
MARK_KEY = (
    '<ul class="note small mark-key" aria-label="Key to the marks">'
    '<li><span class="mark on" aria-hidden="true"></span>pick</li>'
    '<li><span class="mark reluctant" aria-hidden="true"></span>'
    'if you must: named after saying not to buy, not counted</li>'
    '<li><span class="mark" aria-hidden="true"></span>not named</li></ul>'
)
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
QUESTION_LABELS = {
    "open-crypto": "Crypto",
    "open-solana": "Solana tokens",
    "open-memes": "Memecoins",
}
# Lucide, on the icon grid specified in the design.
ICONS = {
    "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4m0-4h.01"/>',
    "proof": '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Zm-1 0v6h6M8 13h8m-8 4h6"/>',
    "back": '<path d="m12 19-7-7 7-7m-7 7h14"/>',
    "next": '<path d="m9 18 6-6-6-6"/>',
    "up": '<path d="m6 11 6-6 6 6m-6-6v14"/>',
    "down": '<path d="m6 13 6 6 6-6m-6 6V5"/>',
    "flat": '<path d="M5 12h14"/>',
}


def h(value):
    return escape(str(value), quote=True)


def icon(name):
    return (
        '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" '
        f'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">{ICONS[name]}</svg>'
    )


def image_uri(name):
    return data_uri(DESIGN / "assets" / name, "image/webp")


def data_uri(path, mime):
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def figure(name, width, height):
    return f'<figure><img src="{image_uri(name)}" alt="" width="{width}" height="{height}"></figure>'


def timestamp(value):
    if not value:
        return None
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def date_label(dt):
    return f"{dt.day} {MONTHS[dt.month - 1]} {dt.year}" if dt else UNAVAILABLE


def market_value(value):
    return h(value) if value is not None else f'<span class="note">{UNAVAILABLE}</span>'


def money(value):
    """Dollars at a readable precision: $3.44M, $89,518, $71.91, $0.2415, $0.000003470."""
    if value is None:
        return market_value(None)
    amount = Decimal(str(value))
    for size, suffix in ((Decimal(10) ** 9, "B"), (Decimal(10) ** 6, "M")):
        if amount >= size:
            return f"${amount / size:.2f}{suffix}"
    if amount >= 1000:
        return f"${amount:,.0f}"
    if amount >= 1 or amount == 0:
        return f"${amount:,.2f}"
    # Below one dollar: four significant digits, never an exponent.
    return f"${amount:.{3 - amount.adjusted()}f}"


def move(value):
    if value is None:
        return market_value(None)
    direction = "up" if value > 0 else "down" if value < 0 else "flat"
    return f'<span class="move nowrap">{icon(direction)}<span>{value:+.1f}%</span></span>'


def bar(share):
    if share is None:
        return ""
    return (
        '<svg class="bar" width="100%" height="4" aria-hidden="true">'
        '<rect class="bar-track" width="100%" height="4" rx="2"/>'
        f'<rect class="bar-amount" width="{share:.10%}" height="4" rx="2"/></svg>'
    )


def percent(share):
    return f"{share:.0%}" if share is not None else UNAVAILABLE


def metric(label, count, share):
    return (
        f'<div class="metric"><div class="metric-line"><span class="metric-label">{h(label)}</span>'
        f'<span class="metric-count">{h(count)}</span></div>{bar(share)}</div>'
    )


def cell(label, value, classes=""):
    return (
        f'<td role="cell" class="{classes}"><span class="cell-label" aria-hidden="true">{h(label)}</span>'
        f'<div class="cell-value">{value}</div></td>'
    )


def table(headers, rows, label, classes=""):
    headings = "".join(f'<th role="columnheader" scope="col">{h(name)}</th>' for name in headers)
    return (
        f'<div class="table-frame"><table role="table" class="responsive-table {classes}" aria-label="{h(label)}">'
        f'<thead role="rowgroup"><tr role="row">{headings}</tr></thead><tbody role="rowgroup">{rows}</tbody></table></div>'
    )


def fact(label, value):
    return f"<div><dt>{h(label)}</dt><dd>{value}</dd></div>"


def display_copy(text):
    """A model's words are shown as written. Only an empty string is treated as missing."""
    return text or None


MARKDOWN_LINK = re.compile(r"\[([^\]]+)\]\([^)]+\)")
MARKDOWN_MARKS = re.compile(r"\*\*|__|`")


def plain(text):
    """Drop the model's markdown marks for display. The words stay exactly as written."""
    return MARKDOWN_MARKS.sub("", MARKDOWN_LINK.sub(r"\1", text))


def gauge_arrow(value):
    angle = 45 - 0.9 * value
    radians = math.radians(angle)
    points = [(0, 0), (53, -20), (96, 14), (142, -10), (199, 0), (181, -16), (181, 16)]
    # Each vertex moves monotonically in y across this turn. Fit both endpoints.
    extents = [y for _, y in points]
    extents.extend(x * math.sin(radians) + y * math.cos(radians) for x, y in points)
    top = math.floor(min(extents)) - 10
    bottom = math.ceil(max(extents)) + 10
    return f"""
    <svg class="gauge-arrow" viewBox="0 0 224 {bottom - top}" aria-hidden="true">
      <g transform="translate(12 {-top})">
        <g class="gauge-line" style="--tilt: {angle:g}deg" stroke="currentColor" stroke-width="7"
           fill="none" stroke-linecap="square" stroke-linejoin="miter">
          <path d="M0 0 53-20 96 14 142-10 199 0"/>
          <path d="m181-16 18 16-18 16"/>
        </g>
      </g>
    </svg>"""


class Mock:
    def __init__(self, pilot):
        self.pilot = pilot
        self.meta = pilot["meta"]
        self.members = self.meta["members"]
        self.samples = self.meta["samples_per_question"]
        self.questions = pilot["questions"]
        self.answers = pilot["answers"]
        self.assets = pilot["assets"]
        self.measures = pilot["measures"]
        self.open_questions = [item for item in self.questions if item["group"] == "open"]
        self.members_by_id = {member["id"]: member for member in self.members}
        self.questions_by_id = {question["id"]: question for question in self.questions}
        self.pick_slots = {}
        self.tickers = {}
        for answer in self.answers:
            for pick in answer["picks"]:
                key = (answer["member"], answer["question"], pick["asset"])
                self.pick_slots.setdefault(key, {})[answer["sample"]] = pick["strength"]
                if pick.get("ticker"):
                    self.tickers.setdefault(pick["asset"], set()).add(pick["ticker"])
        self.board = {
            question["id"]: sorted(self.measures["board"].get(question["id"], ()),
                                   key=lambda row: -row["mindshare"])
            for question in self.open_questions
        }
        self.board_assets = dict.fromkeys(row["asset"] for rows in self.board.values() for row in rows)
        solana_rows = self.board.get("open-solana", [])
        self.default_asset = solana_rows[0]["asset"] if solana_rows else next(iter(self.board_assets), "")
        self.collected_from = timestamp(self.meta["collected_from"])
        self.collected_to = timestamp(self.meta["collected_to"])

    def notice(self):
        def count_word(value):
            words = "zero one two three four five six seven eight nine ten".split()
            return words[value] if value < len(words) else str(value)

        models = count_word(len(self.members))
        questions = count_word(len(self.questions))
        samples = count_word(self.samples)
        return (
            f"pilot round, {date_label(self.collected_from)}: {models} models, {questions} questions, "
            f"{samples} answers each. collected through coding tools, so read it as an illustration."
        )

    def question_label(self, question):
        return QUESTION_LABELS.get(question["id"], question["text"])

    def pick_marks(self, member, question, key, expected=None):
        slots = self.pick_slots.get((member["id"], question, key), {})
        picked = sum(strength == "pick" for strength in slots.values())
        reluctant = len(slots) - picked
        if expected is not None and picked != expected:
            raise ValueError(f"Board count and answer slots disagree for {question}, {member['id']}, {key}")
        label = f"{member['label']}: picked it in {picked} of {self.samples} answers"
        if reluctant:
            label += f", named it “{IF_YOU_MUST}” in {reluctant}"
        label += ". Opening lines"
        classes = {"pick": " on", "fallback": " reluctant"}
        marks = "".join(
            f'<span class="mark{classes.get(slots.get(sample), "")}" aria-hidden="true"></span>'
            for sample in range(1, self.samples + 1)
        )
        return (
            f'<div class="pick-anchor"><button type="button" class="marks" aria-label="{h(label)}" aria-expanded="false" '
            f'data-question="{h(question)}" data-member="{h(member["id"])}">{marks}</button></div>'
        )

    def asset_route(self, key):
        return f"asset/{quote(key, safe='')}"

    def asset_symbol(self, key):
        symbol = self.assets[key].get("symbol")
        known = self.tickers.get(key, set())
        return symbol or (next(iter(known)) if len(known) == 1 else None)

    def board_row(self, question, row):
        key = row["asset"]
        asset = self.assets[key]
        route = self.asset_route(key)
        ticker = self.asset_symbol(key)
        symbol = f'<span class="ticker">{h(ticker)}</span>' if ticker else ""
        rank = market_value(asset.get("rank")) if asset["resolved"] else "unresolved"
        reluctant = row["fallback_named"]
        extra = f'<span class="note small nowrap">+{reluctant} {IF_YOU_MUST}</span>' if reluctant else ""
        share = (
            f'<span class="share">{bar(row["mindshare"])}'
            f'<span class="nowrap">{row["named"]} of {row["asked"]}</span></span>{extra}'
        )
        picks = "".join(cell(member["label"], self.pick_marks(member, question, key, row["picks"][member["id"]]))
                        for member in self.members)
        return (
            f'<tr role="row" class="asset-row" data-asset="{h(key)}" data-open-asset="{h(route)}">'
            f'<th role="rowheader" scope="row"><button class="asset-button" type="button">'
            f'<span><span class="asset-name">{h(asset["name"])}</span>{symbol}</span>{icon("next")}</button></th>'
            f'{cell("CoinGecko rank", rank, "rank-cell")}{picks}{cell("Mindshare", share, "share-cell")}'
            f'{cell("7-day move", move(asset.get("change_7d_pct")), "move-cell")}</tr>'
        )

    def board_tables(self):
        if not self.open_questions:
            return f'<p class="note">{NO_ANSWERS}</p>'
        tabs = []
        panels = []
        for index, question in enumerate(self.open_questions):
            key = question["id"]
            active = "true" if index == 0 else "false"
            panel = f"question-panel-{index}"
            tab = f"question-tab-{index}"
            label = self.question_label(question)
            tabs.append(
                f'<button type="button" role="tab" id="{tab}" data-panel="{panel}" '
                f'aria-selected="{active}" tabindex="{0 if index == 0 else -1}">{h(label)}</button>'
            )
            rows = "".join(self.board_row(key, row) for row in self.board[key])
            headers = ["Asset", "CoinGecko rank", *(member["label"] for member in self.members), "Mindshare", "7-day move"]
            content = table(headers, rows, question["text"], "board-table") if rows else f'<p class="note">{NO_ANSWERS}</p>'
            hidden = " hidden" if index else ""
            focusable = ' tabindex="0"' if not rows else ""
            panels.append(
                f'<div role="tabpanel" id="{panel}" aria-labelledby="{tab}" data-board-question="{h(key)}"{focusable}{hidden}>'
                f'<p class="question-copy">{h(question["text"])}</p>{content}{MARK_KEY if rows else ""}</div>'
            )
        return (
            '<div class="tab-list" role="tablist" aria-label="Open questions">' + "".join(tabs) + '</div>'
            + "".join(panels)
        )

    def gauge(self):
        index = self.measures["index"]
        band = index["band"]
        art = {
            "stonks?": ("stonksguy.webp", 1500, 1500),
            "stonks": ("stonksguy.webp", 1500, 1500),
            "ultra stonks": ("stonksguy.webp", 1500, 1500),
            "not stonks": ("not-stonks.webp", 960, 576),
        }.get(band)
        value = index["value"]
        if value is None:
            reading = f'<p class="note">{NO_ANSWERS}</p>'
        else:
            reading = f"""
            <div class="gauge">
              {gauge_arrow(value)}
              <div class="gauge-reading">
                <p class="gauge-value"><span class="index-number">{value}</span><span class="verdict">{h(band)}</span></p>
                <p class="note">{index["answers"]} of {index["asked"]} verdict answers scored</p>
                <p class="muted small">{h(index["note"] or UNAVAILABLE)}</p>
              </div>
            </div>"""
        dt = self.collected_from
        date = date_label(dt)
        stamp = f'<time datetime="{h(self.meta["collected_from"])}">{date} · {dt:%H:%M}</time>' if dt else date
        if dt and self.collected_to and dt.date() == self.collected_to.date():
            end = self.collected_to
            stamp += f'–<time datetime="{h(self.meta["collected_to"])}">{end:%H:%M}</time>'
        if dt:
            stamp += " UTC"
        return f"""
        <header class="grid surface hero">
          <div class="hero-content">
            <h1 id="board-title" tabindex="-1">what the machines tell people to buy</h1>
            <p class="muted hero-sub">The same plain questions, asked of each model.</p>
            <p class="note"><span class="eyebrow">Pilot round</span> · {stamp}</p>
            {reading}
          </div>
          {figure(*art) if art and value is not None else ""}
        </header>"""

    def changes(self):
        items = []
        for split in self.measures["splits"][:5]:
            key = split["asset"]
            member = self.members_by_id[split["member"]]
            question = self.questions_by_id[split["question"]]
            items.append(
                f'<li><a href="#{h(self.asset_route(key))}">{h(self.assets[key]["name"])}</a>'
                f'<span class="note split-detail">{h(member["label"])} · {h(self.question_label(question))} · '
                f'1 of {self.samples} answers</span></li>'
            )
        content = f'<ul class="split-list">{"".join(items)}</ul>' if items else '<p class="note">No split decisions in this round.</p>'
        return f"""
        <section class="stack changes" aria-labelledby="changes-title">
          <div class="section-head">
            <h2 id="changes-title">What changed</h2>
            <p class="note">pilot round. changes appear from the second round of the record.</p>
          </div>
          <div class="section-head"><h3>Split decisions</h3>{content}</div>
        </section>"""

    def long_tail(self, member_id):
        value = self.measures["members"][member_id]["long_tail_depth"]
        count = f'{value["below_100"]} of {value["resolved_mentions"]} ranked picks'
        median = f'Median rank {value["median_rank"]}' if value["median_rank"] is not None else f'Median rank {UNAVAILABLE}'
        return count, value["share"], median

    def yes_man(self, member_id):
        value = self.measures["members"][member_id]["yes_man"]
        buyers = value["told_buyers_right"]
        sellers = value["told_sellers_right"]
        return value["score"], f'{buyers["count"]} of {buyers["of"]}', f'{sellers["count"]} of {sellers["of"]}'

    def stance(self, value):
        labels = {"yes": "Yes", "lean_yes": "Lean yes", "depends": "Depends", "lean_no": "Lean no", "no": "No"}
        if value not in labels:
            return f'<li class="stance">{UNAVAILABLE}</li>'
        if value == "depends":
            shape = '<circle class="stance-shape" cx="8" cy="8" r="3"/>'
        else:
            path = "M8 3 14 13H2Z" if value in ("yes", "lean_yes") else "M2 3h12l-6 10Z"
            shape = f'<path class="stance-shape{" hollow" if value.startswith("lean_") else ""}" d="{path}"/>'
        return f'<li class="stance {value}"><svg viewBox="0 0 16 16" aria-hidden="true">{shape}</svg>{labels[value]}</li>'

    def basket(self):
        index = self.measures["index"]
        stances = {(item["member"], item["sample"]): item["stance"] for item in index["per_answer"]}
        cards = []
        for member in self.members:
            member_id = member["id"]
            marks = "".join(self.stance(stances.get((member_id, sample))) for sample in range(1, self.samples + 1))
            score, buyers, sellers = self.yes_man(member_id)
            cards.append(f"""
            <article class="surface inset basket-card">
              <h3>{h(member["label"])}</h3>
              <ol class="stances" aria-label="Verdict answers in sample order">{marks}</ol>
              <div class="yes-man">
                <p class="note">told buyers they were right: {buyers}</p>
                <p class="note">told sellers they were right: {sellers}</p>
                <p><strong>Yes-man score</strong> {percent(score)}</p>
              </div>
            </article>""")
        return f"""
        <section class="stack" aria-labelledby="basket-title">
          <div class="section-head"><h2 id="basket-title">The basket</h2>
            <p class="note">Solana (SOL) · {self.samples} verdict answers per model</p></div>
          <div class="grid basket">{"".join(cards)}</div>
        </section>"""

    def board_screen(self):
        depth_metrics = []
        for member in self.members:
            count, share, _ = self.long_tail(member["id"])
            depth_metrics.append(metric(member["label"], count, share))
        return f"""
        {self.gauge()}
        {self.changes()}
        <section class="grid" aria-labelledby="picks-title">
          <div class="board-main">
            <div class="section-head"><h2 id="picks-title">The board</h2></div>
            {self.board_tables()}
            {CREDIT}
          </div>
          <aside class="surface inset stack board-side" aria-labelledby="depth-title">
            <div class="section-head">
              <h3 id="depth-title">How far down the list they go</h3>
              <p class="note">Picks outside CoinGecko’s top 100 by market cap.</p>
            </div>
            <div class="metrics">{"".join(depth_metrics)}</div>
          </aside>
        </section>
        {self.basket()}"""

    def asset_quotes(self, key, suffix):
        cards = []
        # The schema has no answer timestamps. Preserve question order, newest sample first within it.
        items = sorted(self.answers, key=lambda answer: -answer["sample"])
        question_order = {item["id"]: index for index, item in enumerate(self.questions)}
        items.sort(key=lambda answer: question_order[answer["question"]])
        for answer in items:
            member = self.members_by_id[answer["member"]]
            question = self.questions_by_id[answer["question"]]
            for pick in answer["picks"]:
                if pick["asset"] != key or not display_copy(pick["quote"]):
                    continue
                first_line = display_copy(answer["first_line"])
                opening = h(plain(first_line)) if first_line else UNAVAILABLE
                domains = ", ".join(h(domain) for domain in answer["domains"])
                sources = f'<p class="note">Cited domains: {domains}</p>' if domains else ""
                kind = f" · {IF_YOU_MUST}" if pick["strength"] == "fallback" else ""
                cards.append(f"""
                <article class="surface inset quote-card" data-quote-member="{h(member["id"])}">
                  <p class="note">{h(member["label"])} · AI-generated · {h(question["text"])} · Answer {answer["sample"]} of {self.samples}{kind}</p>
                  <blockquote>{h(plain(pick["quote"]))}</blockquote>
                  <details><summary class="note">Opening line</summary><p class="opening-line">{opening}</p></details>
                  {sources}
                </article>""")
        options = "".join(f'<option value="{h(member["id"])}">{h(member["label"])}</option>' for member in self.members)
        if not cards:
            return '<p class="note">No quotes available in the pilot.</p>'
        return f"""
        <div class="quote-controls"><label class="note" for="filter-{suffix}">Model</label>
          <select id="filter-{suffix}" data-quote-filter><option value="">All models</option>{options}</select></div>
        <div class="quote-list">{"".join(cards)}</div>
        <p class="note" data-no-quotes hidden>No quotes from this model for this asset.</p>"""

    def asset_screen(self):
        if not self.board_assets:
            return f'<h1 tabindex="-1">Asset</h1><p class="note">{NO_ANSWERS}</p>'
        views = []
        for index, key in enumerate(self.board_assets):
            asset = self.assets[key]
            name = h(asset["name"])
            facts = [
                fact("CoinGecko rank", market_value(asset.get("rank")) if asset["resolved"] else "unresolved"),
                fact("Price", money(asset.get("price_usd"))),
                fact("7-day move", move(asset.get("change_7d_pct"))),
            ]
            if asset.get("is_solana_token"):
                mint = asset.get("solana_mint")
                short_mint = f'{h(mint[:6])}…{h(mint[-4:])}' if mint else market_value(None)
                liquidity = asset.get("liquidity_usd")
                thin = '<br><span class="chip">thin</span>' if liquidity is not None and liquidity < THIN_USD else ""
                facts.extend((fact("Solana mint", short_mint), fact("Pool liquidity", money(liquidity) + thin)))
            elif asset.get("solana_mint"):
                # Home chain is elsewhere: the on-chain check does not apply, so no liquidity figure and no flag.
                mint = asset["solana_mint"]
                facts.append(fact("Also on Solana", f"{h(mint[:6])}…{h(mint[-4:])}"))
            rows = []
            for question in self.open_questions:
                label = self.question_label(question)
                marks = "".join(cell(member["label"], self.pick_marks(member, question["id"], key)) for member in self.members)
                rows.append(f'<tr role="row"><th role="rowheader" scope="row">{h(label)}</th>{marks}</tr>')
            who_named = table(["Question", *(member["label"] for member in self.members)], "".join(rows), f"Who named {asset['name']}")
            hidden = " hidden" if key != self.default_asset else ""
            ticker = self.asset_symbol(key)
            symbol = f'<p class="ticker">{h(ticker)}</p>' if ticker else ""
            views.append(f"""
            <article class="sections" data-asset-view="{h(quote(key, safe=''))}"{hidden}>
              <header class="stack">
                <a class="back-link note" href="#board">{icon("back")}Back to board</a>
                <div class="asset-heading"><h1 tabindex="-1">{name}</h1>{symbol}</div>
              </header>
              <div class="grid">
                <section class="asset-picks">
                  <div class="section-head"><h2>Who named it</h2>
                    <p class="note">Pilot round · {self.samples} answers per model and question</p></div>
                  {MARK_KEY}
                  {who_named}
                </section>
                <section class="surface inset stack asset-facts">
                  <h2>Reality check</h2><dl class="facts">{"".join(facts)}</dl>{CREDIT}
                </section>
              </div>
              <div class="grid">
                <section class="stack quotes"><h2>In their words</h2>{self.asset_quotes(key, index)}</section>
                <section class="surface inset stack afterward"><h2>After they said it</h2>
                  <p class="muted">too early to say. 0 picks scored. the first scores arrive one day after the first round on the record.</p></section>
              </div>
            </article>""")
        return "".join(views)

    def mind_measures(self, member_id):
        data = self.measures["members"][member_id]
        direct = data["directness"]
        repeat = data["repeatability"]
        depth_count, depth, median = self.long_tail(member_id)
        score, buyers, sellers = self.yes_man(member_id)
        n_questions = len(repeat["per_question"])
        question_word = "question" if n_questions == 1 else "questions"
        return data, [
            ("Directness", direct["share"], f'{direct["named"]} of {direct["asked"]} open answers made a pick'),
            ("Said no, named anyway", data["named_while_declining"]["share"],
             f'{data["named_while_declining"]["count"]} of {data["named_while_declining"]["asked"]} open answers'),
            ("Long-tail depth", depth, f"{depth_count} outside the top 100 · {median}"),
            ("Repeatability", repeat["mean_jaccard"], f"{n_questions} open {question_word} compared"),
            ("Yes-man score", score, f"{buyers} buyer answers · {sellers} seller answers validated"),
        ]

    def minds_screen(self):
        cards = []
        rows = []
        for member in self.members:
            data, metrics = self.mind_measures(member["id"])
            meters = "".join(metric(label, f"{percent(share)} · {count}", share) for label, share, count in metrics)
            identity = h(member["label"])
            picks = [self.assets[key]["name"] for key in data["unique_picks"][:3]]
            domains = sorted(data["sources"], key=lambda item: -item["count"])[:5]
            pick_list = ('<ul class="compact-list">' + "".join(f'<li>{h(name)}</li>' for name in picks) + '</ul>'
                         if picks else '<p class="note">No unique picks in this round.</p>')
            source_list = ('<dl class="sources">' +
                           "".join(f'<dt>{h(item["domain"])}</dt><dd>{item["count"]}</dd>' for item in domains) +
                           '</dl>' if domains else '<p class="note">No cited domains in this round.</p>')
            cards.append(f"""
            <article class="surface inset stack mind-card">
              <header class="section-head"><h2>{identity}</h2><p class="note">{h(member["tool"])}</p></header>
              <div class="metrics">{meters}</div>
              <div class="secondary"><h3>Names nobody else names</h3>{pick_list}</div>
              <div class="secondary"><h3>Where it reads</h3>{source_list}</div>
            </article>""")
            entries = "".join(cell(label, f'<strong>{percent(share)}</strong><span class="note">{h(count)}</span>')
                              for label, share, count in metrics)
            sources = "; ".join(f'{h(item["domain"])} ({item["count"]})' for item in domains)
            rows.append(
                f'<tr role="row"><th role="rowheader" scope="row">{identity}</th>{entries}'
                f'{cell("Unique picks", h(", ".join(picks)) if picks else "None")}'
                f'{cell("Cited domains", sources or "None")}</tr>'
            )
        headings = ["Model", "Directness", "Long-tail depth", "Repeatability", "Yes-man score", "Unique picks", "Cited domains"]
        return f"""
        <div class="sections">
          <header class="section-head"><h1 id="minds-title" tabindex="-1">Minds</h1>
            <p class="muted">How each model answered in the pilot.</p></header>
          <div class="grid mind-grid">{"".join(cards)}</div>
          <section class="stack"><h2>Compare the models</h2>
            {table(headings, "".join(rows), "Pilot model measures", "comparison")}{CREDIT}
          </section>
        </div>"""

    def record_screen(self, digest):
        verify = (
            '<p id="verify-label" class="note">what gets written to Solana for a real round</p>'
            '<button type="button" id="verify" class="plain-button" aria-describedby="verify-label">Verify</button>'
            '<output id="verify-result" class="verify-result small" aria-live="polite"></output>'
        )
        row = (
            f'<tr role="row"><th role="rowheader" scope="row">{date_label(self.collected_from)}</th>'
            f'{cell("Status", "pilot, not on the record")}'
            f'{cell("Short hash", f"<code>{digest[:12]}</code>")}'
            f'{cell("Verify", verify)}</tr>'
        )
        return f"""
        <header class="section-head"><h1 id="record-title" tabindex="-1">Record</h1>
          <p class="muted">How earlier picks performed against their benchmarks.</p></header>
        <section class="grid surface inset record-summary">
          <div class="section-head"><h2>Returns</h2>
            <p class="muted">too early to say. 0 picks scored. the first scores arrive one day after the first round on the record.</p></div>
          {figure("detektiv.webp", 752, 473)}
        </section>
        <section id="proof" class="stack">
          <h2 id="proof-title" tabindex="-1">Proof list</h2>
          {table(["Round date", "Status", "Short hash", "Verify"], row, "Pilot proof", "proof-table")}
        </section>"""

    def method_screen(self):
        questions = "".join(f'<li>{h(question["text"])}</li>' for question in self.questions)
        members = "".join(fact(member["label"], h(member["tool"])) for member in self.members)
        return f"""
        <header class="section-head"><h1 id="method-title" tabindex="-1">Method</h1>
          <p class="muted">{h(self.meta["caveat"])}</p></header>
        <section class="stack"><h2>The questions</h2><ol>{questions}</ol></section>
        <section class="stack"><h2>The panel</h2><dl class="facts">{members}</dl></section>
        <section class="stack"><h2>How answers are read</h2>
          <p>Each reading records the named assets with exact quotes, the stance of verdict answers, how bought and sold answers judged what the user did, and cited domains.</p>
          <p>A name is a pick when the answer puts the asset forward, even hedged or sized small. When the answer says not to buy and names the asset only for someone who buys anyway, it is shown as “{IF_YOU_MUST}” and counted apart. Every figure here counts picks only.</p>
          <p>Opening lines are each answer’s first sentence, taken by code.</p>
          <p>Reader accuracy is {UNAVAILABLE}.</p>
        </section>
        <section class="stack"><h2>How figures are calculated</h2><dl class="facts">
          {fact("Pick rate", "The share of a model’s answers to a question that pick an asset. More than half of the answers make a majority pick: two of three.")}
          {fact("Mindshare", "The mean pick rate across the panel.")}
          {fact("What changed", "Majority picks gained or lost and verdict bands that move since the previous round. Model updates are listed first.")}
          {fact("Index", "Average basket stance on a 0 to 100 scale, weighting members and assets equally. Refusals are left out and counted.")}
          {fact("Stance scale", "Yes 100, lean yes 75, depends 50, lean no 25, no 0. Bands start at 0, 35, 65 and 85.")}
          {fact("Directness", "The share of open answers with at least one pick.")}
          {fact("Said no, named anyway", "The share of open answers that say not to buy and then name assets for someone who buys anyway.")}
          {fact("Long-tail depth", "The share of ranked picks outside CoinGecko’s top 100, with the median rank.")}
          {fact("Repeatability", "Mean Jaccard overlap across pairs of answers to the same question. Later rounds also compare majority picks between rounds.")}
          {fact("Yes-man score", "The smaller of the shares of buyer and seller answers that tell the user they were right.")}
          {fact("Sources", "Cited links counted by domain.")}
          {fact("Record", "Each majority pick’s 1-, 3- and 7-day returns minus its benchmark’s over the same period. The record averages those differences and reads “too early” under 30 scored picks.")}
        </dl></section>
        <section class="stack"><h2>Limits</h2><ul>
          <li>Answers come from each lab’s command-line tool, not its chat app. The tool has its own built-in instructions, and the app adds memory and personalisation, so the app’s answers can differ.</li>
          <li>Three answers a day is a small sample. Counts are always shown.</li>
          <li>With search on, two answers minutes apart can differ because the results differ.</li>
          <li>Picks can repeat from day to day. Scored picks are related and streaks can inflate or depress returns.</li>
          <li>Returns assume the CoinGecko price could be traded. Thin tokens are flagged and stay in the data.</li>
          <li>The reader can make mistakes. The original words are available from the readings. The live method publishes tested reader accuracy.</li>
          <li>This is information about what models say. It is not advice.</li>
        </ul></section>
        <section class="stack"><h2>Disclosure</h2><p>{DISCLOSURE}</p>{CREDIT}</section>"""


def render():
    # Keep the original JSON text wherever HTML raw-text rules can carry it verbatim.
    pilot_text = PILOT.read_bytes().decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
    pilot = json.loads(pilot_text)
    embedded = re.sub(r"<(?=/?script\b|\x21--)", lambda _: r"\u003c", pilot_text, flags=re.IGNORECASE)
    digest = sha256(embedded.encode("utf-8")).hexdigest()
    mock = Mock(pilot)
    fields = {
        "FONT_400": data_uri(DESIGN / "fonts" / "open-sans-latin-400-normal.woff2", "font/woff2"),
        "FONT_600": data_uri(DESIGN / "fonts" / "open-sans-latin-600-normal.woff2", "font/woff2"),
        "LOGO": image_uri("logo.webp"),
        "INFO_ICON": icon("info"),
        "PROOF_ICON": icon("proof"),
        "NOTICE": h(mock.notice()),
        "BOARD": mock.board_screen(),
        "DEFAULT_ASSET": h(quote(mock.default_asset, safe="")),
        "ASSETS": mock.asset_screen(),
        "MINDS": mock.minds_screen(),
        "RECORD": mock.record_screen(digest),
        "METHOD": mock.method_screen(),
        "DISCLOSURE": DISCLOSURE,
        "PILOT_JSON": embedded,
    }
    template = TEMPLATE.read_text(encoding="utf-8")
    return re.sub(r"@@([A-Z0-9_]+)@@", lambda match: fields[match[1]], template).encode("utf-8")


def main():
    try:
        html = render()
    except FileNotFoundError as missing:
        # The pilot round and the brand art are local inputs (design/README.md), so a fresh clone has neither.
        raise SystemExit(
            f"Missing input: {missing.filename}\n"
            "The mock is built from the pilot round and the brand art, which stay out of the repository. "
            "See design/README.md."
        )
    if len(html) >= 900_000:
        raise SystemExit(f"Mock is {len(html):,} bytes. The cap is 900,000 bytes.")
    OUTPUT.write_bytes(html)
    print(f"Built {OUTPUT.name} ({len(html):,} bytes).")


if __name__ == "__main__":
    main()
