"""
Deterministic question -> SQL for plain metrics (revenue, expenses, net profit, ...).

Ratios live in `financial_formulas_sql.py`. This module covers everything a user asks
about the reported lines themselves: values, a single year, trends, highest/lowest,
totals, averages, growth and side-by-side comparisons.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

VALID_FACTS = "level IN ('consolidated', 'standalone', 'line') AND is_valid = TRUE"

# key -> (stored metric names in order of preference, words users type)
METRICS: dict[str, tuple[tuple[str, ...], str]] = {
    "other_income": (("other_income",), r"other income"),
    "gross_profit": (("gross_profit",), r"gross profit"),
    "operating_income": (
        ("operating_income", "operating_profit"),
        r"operating (?:income|profit)|\bebit\b",
    ),
    "ebitda": (("ebitda",), r"\bebitda\b"),
    "profit_before_tax": (("pbt",), r"profit before tax|\bpbt\b"),
    "net_income": (
        ("net_income", "net_profit", "profit"),
        r"net income|net profit|net earnings?|profit after tax|bottom line|\bpat\b|\bprofits?\b|\bearnings\b",
    ),
    "interest_expense": (
        ("interest_expense", "finance_costs", "finance_cost"),
        r"interest expenses?|finance costs?|interest costs?",
    ),
    "depreciation": (("depreciation",), r"depreciation|amorti[sz]ation"),
    "cogs": (("cogs", "cost_of_goods_sold"), r"\bcogs\b|cost of goods(?: sold)?|cost of sales"),
    "expenses": (
        ("expenses", "expense", "cogs"),
        r"\bexpen[sc]es?\b|\bexoenses?\b|\bspend(?:ing)?\b|\bcosts?\b|\bexpenditure\b",
    ),
    "revenue": (("revenue",), r"\brevenues?\b|\bsales\b|\bturnover\b|top line"),
    "total_assets": (("total_assets", "assets"), r"total assets|\bassets\b"),
    "equity": (
        ("shareholders_equity", "total_equity", "equity"),
        r"shareholders'? equity|total equity|\bequity\b",
    ),
    "total_debt": (("total_debt", "debt"), r"total debt|\bdebt\b|\bborrowings?\b"),
}

HIGHEST = re.compile(r"\b(highest|maximum|max|peak|best|most|top|largest|biggest)\b")
LOWEST = re.compile(r"\b(lowest|minimum|min|worst|least|bottom|smallest)\b")
AVERAGE = re.compile(r"\b(average|avg|mean)\b")
TOTAL = re.compile(r"\b(total|sum|combined|aggregate|overall|add up)\b")
GROWTH = re.compile(r"\b(growth|grow|grew|grown|yoy|y-o-y|year over year|year-over-year|year on year|increase|decrease|change)\b")
SHOW_ALL = re.compile(r"\b(all|everything|entire|full|available|uploaded|my|raw)\b.*\b(data|facts|records|metrics|rows)\b")


@dataclass
class MetricQuery:
    sql: str
    metrics: list[str]
    operation: str


def find_metrics(question: str) -> list[str]:
    """Metrics named in the question, longest phrases first so 'other income' is not 'income'."""
    rest = question.lower()
    # "top line" / "bottom line" are metric names, so read them before highest/lowest words.
    found: list[tuple[int, str]] = []
    for key, (_, pattern) in METRICS.items():
        match = re.search(pattern, rest)
        if match:
            found.append((match.start(), key))
            rest = re.sub(pattern, lambda m: " " * len(m.group(0)), rest)
    return [key for _, key in sorted(found)]


def find_operation(question: str) -> str:
    q = re.sub(r"\b(top|bottom) line\b", " ", question.lower())
    if AVERAGE.search(q):
        return "average"
    if HIGHEST.search(q):
        return "highest"
    if LOWEST.search(q):
        return "lowest"
    if GROWTH.search(q):
        return "growth"
    if TOTAL.search(re.sub(r"\btotal (assets|equity|debt)\b", " ", q)):
        return "total"
    if re.search(r"\btrend|over time|over the years|progression\b", q):
        return "trend"
    if re.search(r"\b(compare|comparison|versus|vs)\b", q):
        return "comparison"
    return "value"


def _column(key: str) -> str:
    """One value per period: the first stored name that exists wins."""
    names = METRICS[key][0]
    picks = [f"MAX(CASE WHEN metric = '{name}' THEN value END)" for name in names]
    value = picks[0] if len(picks) == 1 else f"COALESCE({', '.join(picks)})"
    return f"{value} AS {key}"


def build_metric_sql(question: str, period_filter: str | None) -> MetricQuery | None:
    metrics = find_metrics(question)
    if not metrics:
        return None
    metrics = metrics[:4]
    operation = find_operation(question)
    where = VALID_FACTS + (f" AND {period_filter}" if period_filter else "")
    columns = ", ".join(_column(m) for m in metrics)
    series = f"SELECT period, {columns} FROM financial_facts WHERE {where} GROUP BY period"
    first = metrics[0]

    if operation in ("highest", "lowest"):
        order = "DESC" if operation == "highest" else "ASC"
        top = re.search(r"\b(?:top|bottom|highest|lowest)\s+(\d{1,2})\b", question.lower())
        limit = max(1, int(top.group(1))) if top else 1
        sql = (
            f"SELECT * FROM ({series}) AS s WHERE {first} IS NOT NULL "
            f"ORDER BY {first} {order} LIMIT {limit}"
        )
    elif operation in ("average", "total"):
        func = "AVG" if operation == "average" else "SUM"
        aggregates = ", ".join(f"ROUND({func}({m}), 2) AS {operation}_{m}" for m in metrics)
        sql = f"SELECT {aggregates} FROM ({series}) AS s"
    elif operation == "growth":
        # Growth needs the year before, so work it out first and filter afterwards.
        all_periods = (
            f"SELECT period, {columns} FROM financial_facts WHERE {VALID_FACTS} GROUP BY period"
        )
        growth = ", ".join(
            f"{m}, ROUND(100.0 * ({m} - LAG({m}) OVER (ORDER BY period)) "
            f"/ NULLIF(ABS(LAG({m}) OVER (ORDER BY period)), 0), 2) AS {m}_growth_pct"
            for m in metrics
        )
        sql = f"SELECT * FROM (SELECT period, {growth} FROM ({all_periods}) AS s) AS g"
        if period_filter:
            sql += f" WHERE {period_filter}"
        sql += " ORDER BY period"
    else:
        sql = f"{series} ORDER BY period"
    return MetricQuery(sql=sql, metrics=metrics, operation=operation)


def wrap_formula_sql(sql: str, question: str) -> str:
    """Apply 'highest', 'lowest' or 'average' to a one-column ratio query."""
    operation = find_operation(question)
    if operation not in ("highest", "lowest", "average"):
        return sql
    start = sql.rfind("SELECT period, ROUND(")
    body = sql[start:]
    names = re.findall(r"\bAS (\w+)", body)
    if start == -1 or len(names) != 1 or not body.endswith("ORDER BY period"):
        return sql
    name = names[0]
    ctes, inner = sql[:start], body.removesuffix("ORDER BY period").rstrip()
    if operation == "average":
        return f"{ctes}SELECT ROUND(AVG({name}), 2) AS average_{name} FROM ({inner}) AS x"
    order = "DESC" if operation == "highest" else "ASC"
    return f"{ctes}SELECT * FROM ({inner}) AS x WHERE {name} IS NOT NULL ORDER BY {name} {order} LIMIT 1"
