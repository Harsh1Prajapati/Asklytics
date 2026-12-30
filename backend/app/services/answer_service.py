"""Turns query rows into a plain sentence that states the actual answer."""

from __future__ import annotations

import re
from typing import Any

SYMBOLS = {"INR": "₹", "USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥"}

# What each ratio needs, so an empty result can say what is missing.
NEEDS = {
    "gross_profit": "revenue and cost of goods sold (COGS)",
    "gross_margin_pct": "revenue and cost of goods sold (COGS)",
    "operating_margin_pct": "revenue and operating income or expenses",
    "ebitda_margin_pct": "revenue and EBITDA",
    "net_profit_margin_pct": "revenue and net profit",
    "roe_pct": "net profit and shareholders' equity",
    "roa_pct": "net profit and total assets",
    "roce_pct": "operating income, total assets and current liabilities",
    "current_ratio": "current assets and current liabilities",
    "quick_ratio": "current assets, inventory and current liabilities",
    "debt_to_equity": "total debt and shareholders' equity",
    "interest_coverage": "operating income and interest expense",
    "asset_turnover": "revenue and total assets",
    "inventory_days": "inventory and COGS",
    "receivable_days": "receivables and revenue",
    "payable_days": "payables and COGS",
    "eps": "net profit and number of shares",
    "pe_ratio": "share price, number of shares and net profit",
}

NAMES = {
    "net_income": "Net profit",
    "cogs": "Cost of goods sold",
    "ebitda": "EBITDA",
    "eps": "EPS",
    "pe_ratio": "P/E ratio",
    "roe_pct": "Return on equity",
    "roa_pct": "Return on assets",
    "roce_pct": "Return on capital employed",
}


def is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def label(column: str) -> str:
    for prefix in ("average_", "total_"):
        if column.startswith(prefix) and column[len(prefix):] in {"assets", "equity", "debt"}:
            break
        if column.startswith(prefix):
            inner = label(column[len(prefix):])
            return f"{prefix[:-1].title()} {inner if inner.isupper() or inner.startswith('P/E') else inner[0].lower() + inner[1:]}"
    if column in NAMES:
        return NAMES[column]
    return column.removesuffix("_pct").replace("_", " ").capitalize()


def _group(value: float, currency: str | None) -> str:
    """1,234,567 or, for rupees, 12,34,567."""
    text = f"{abs(value):,.2f}".rstrip("0").rstrip(".")
    if currency != "INR":
        return text
    whole, dot, cents = text.replace(",", "").partition(".")
    head, tail = whole[:-3], whole[-3:]
    pairs = re.sub(r"(?<=\d)(?=(\d\d)+$)", ",", head)
    return (f"{pairs}," if head else "") + tail + dot + cents


def format_value(value: float, column: str, currency: str | None) -> str:
    if column.endswith("_pct"):
        return f"{value:,.2f}%"
    if column.endswith("_days"):
        return f"{value:,.1f} days"
    if column.endswith("_ratio") or column.removeprefix("average_") in ("debt_to_equity", "interest_coverage", "asset_turnover"):
        return f"{value:,.2f}"
    symbol = SYMBOLS.get(currency or "", f"{currency} " if currency else "")
    amount = _group(value, currency)
    return f"{'-' if value < 0 else ''}{symbol}{amount}"


def missing_message(columns: list[str]) -> str:
    column = columns[0] if columns else ""
    base = column.removeprefix("average_")
    needs = NEEDS.get(base)
    if needs:
        return f"{label(base)} cannot be calculated from this file. It needs {needs}."
    return f"{label(column)} was not found in this file." if column else "No data matches this question."


def build_answer(rows: list[dict[str, Any]], operation: str, currency: str | None) -> str:
    if not rows:
        return "No data matches this question. Try another year or metric."
    columns = [c for c in rows[0] if c not in ("period", "metric", "currency", "company")]
    filled = [c for c in columns if any(is_number(r.get(c)) for r in rows)]
    if not filled:
        return missing_message(columns)

    show = lambda row, col: format_value(row[col], col, currency)  # noqa: E731

    if "period" not in rows[0]:
        return " ".join(
            f"{label(c)} is {show(rows[0], c)}." for c in filled if is_number(rows[0].get(c))
        )
    if "metric" in rows[0]:
        return f"Here are the {len(rows)} values found in this data."

    if operation in ("highest", "lowest"):
        main = filled[0]
        if len(rows) == 1:
            return f"{label(main)} was {operation} in {rows[0]['period']}, at {show(rows[0], main)}."
        listed = ", ".join(f"{r['period']} ({show(r, main)})" for r in rows if is_number(r.get(main)))
        return f"The {operation} {label(main).lower()} periods are {listed}."

    if operation == "growth":
        parts = []
        for col in (c for c in filled if c.endswith("_growth_pct")):
            points = [r for r in rows if is_number(r.get(col))]
            last = points[-1]
            verb = "grew" if last[col] >= 0 else "fell"
            name = label(col.removesuffix("_growth_pct").removeprefix("yoy_"))
            parts.append(f"{name} {verb} {abs(last[col]):,.2f}% in {last['period']} compared with the year before.")
        if parts:
            return " ".join(parts)

    parts = []
    for col in filled[:4]:
        points = [r for r in rows if is_number(r.get(col))]
        first, last = points[0], points[-1]
        if len(points) == 1:
            parts.append(f"{label(col)} in {last['period']} was {show(last, col)}.")
        elif col.endswith("_pct") or first[col] <= 0:
            parts.append(f"{label(col)} went from {show(first, col)} in {first['period']} to {show(last, col)} in {last['period']}.")
        else:
            change = 100 * (last[col] - first[col]) / first[col]
            move = "unchanged" if abs(change) < 0.05 else f"{'up' if change > 0 else 'down'} {abs(change):,.1f}%"
            parts.append(
                f"{label(col)} went from {show(first, col)} in {first['period']} to {show(last, col)} in {last['period']}, {move}."
            )
    return " ".join(parts)
