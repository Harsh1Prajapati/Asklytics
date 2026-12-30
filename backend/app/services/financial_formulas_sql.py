"""
Computed financial ratios from `financial_facts` (one row per period after GROUP BY).

Uses metric names you can add during ingest: revenue, cogs, expenses, net_income,
operating_income, ebitda, equity, total_assets, current_assets, current_liabilities,
inventory, receivables, payables, total_debt, interest_expense, shares, share_price.
If a fact is missing, the corresponding formula column is NULL.
"""

import re

# Pivot: one row per period with common metrics as columns.
PIVOT_SUBQUERY = """
SELECT period,
  MAX(CASE WHEN metric = 'revenue' THEN value END) AS revenue,
  MAX(CASE WHEN metric IN ('cogs', 'cost_of_goods_sold') THEN value END) AS cogs,
  MAX(CASE WHEN metric IN ('expenses', 'expense') THEN value END) AS expenses,
  MAX(CASE WHEN metric IN ('net_income', 'net_profit', 'profit') THEN value END) AS net_income,
  MAX(CASE WHEN metric IN ('operating_income', 'operating_profit') THEN value END) AS operating_income,
  MAX(CASE WHEN metric = 'ebitda' THEN value END) AS ebitda,
  MAX(CASE WHEN metric IN ('shareholders_equity', 'total_equity', 'equity') THEN value END) AS equity,
  MAX(CASE WHEN metric IN ('total_assets', 'assets') THEN value END) AS total_assets,
  MAX(CASE WHEN metric = 'current_assets' THEN value END) AS current_assets,
  MAX(CASE WHEN metric = 'current_liabilities' THEN value END) AS current_liabilities,
  MAX(CASE WHEN metric IN ('inventory', 'inventories') THEN value END) AS inventory,
  MAX(CASE WHEN metric IN ('receivables', 'trade_receivables', 'accounts_receivable') THEN value END) AS receivables,
  MAX(CASE WHEN metric IN ('payables', 'trade_payables', 'accounts_payable') THEN value END) AS payables,
  MAX(CASE WHEN metric IN ('total_debt', 'debt') THEN value END) AS total_debt,
  MAX(CASE WHEN metric IN ('interest_expense', 'finance_costs', 'finance_cost') THEN value END) AS interest_expense,
  MAX(CASE WHEN metric IN ('weighted_avg_shares', 'shares_outstanding', 'shares') THEN value END) AS shares,
  MAX(CASE WHEN metric = 'share_price' THEN value END) AS share_price,
  MAX(CASE WHEN metric = 'eps' THEN value END) AS reported_eps,
  MAX(CASE WHEN metric = 'gross_profit' THEN value END) AS reported_gross_profit
FROM financial_facts
WHERE level IN ('consolidated', 'standalone', 'line') AND is_valid = TRUE
GROUP BY period
""".strip()

# Operating figure for margin: operating_income, else (revenue - expenses) when expenses present.
_ENRICHED_CTE = """
enriched AS (
  SELECT p.*,
    CASE
      WHEN operating_income IS NOT NULL THEN operating_income
      WHEN expenses IS NOT NULL AND revenue IS NOT NULL THEN revenue - expenses
      ELSE NULL
    END AS op_for_margin,
    CASE
      WHEN ebitda IS NOT NULL THEN ebitda
      WHEN operating_income IS NOT NULL THEN operating_income
      ELSE NULL
    END AS ebit_for_roce_and_coverage
  FROM p
)
""".strip()

SQL_ALL_FINANCIAL_FORMULAS = f"""
WITH p AS (
{PIVOT_SUBQUERY}
),
{_ENRICHED_CTE}
SELECT
  period,
  ROUND(100.0 * COALESCE(revenue - cogs, reported_gross_profit) / NULLIF(revenue, 0), 2) AS gross_margin_pct,
  ROUND(100.0 * op_for_margin / NULLIF(revenue, 0), 2) AS operating_margin_pct,
  ROUND(100.0 * ebitda / NULLIF(revenue, 0), 2) AS ebitda_margin_pct,
  ROUND(100.0 * net_income / NULLIF(revenue, 0), 2) AS net_profit_margin_pct,
  ROUND(100.0 * net_income / NULLIF(equity, 0), 2) AS roe_pct,
  ROUND(100.0 * net_income / NULLIF(total_assets, 0), 2) AS roa_pct,
  ROUND(100.0 * ebit_for_roce_and_coverage / NULLIF(total_assets - COALESCE(current_liabilities, 0), 0), 2) AS roce_pct,
  ROUND(1.0 * current_assets / NULLIF(current_liabilities, 0), 3) AS current_ratio,
  ROUND(1.0 * (current_assets - COALESCE(inventory, 0)) / NULLIF(current_liabilities, 0), 3) AS quick_ratio,
  ROUND(1.0 * total_debt / NULLIF(equity, 0), 3) AS debt_to_equity,
  ROUND(1.0 * ebit_for_roce_and_coverage / NULLIF(interest_expense, 0), 3) AS interest_coverage,
  ROUND(1.0 * revenue / NULLIF(total_assets, 0), 3) AS asset_turnover,
  ROUND(365.0 * inventory / NULLIF(cogs, 0), 1) AS inventory_days,
  ROUND(365.0 * receivables / NULLIF(revenue, 0), 1) AS receivable_days,
  ROUND(365.0 * payables / NULLIF(cogs, 0), 1) AS payable_days,
  ROUND(COALESCE(reported_eps, 1.0 * net_income / NULLIF(shares, 0)), 4) AS eps,
  ROUND(1.0 * share_price * shares / NULLIF(net_income, 0), 2) AS pe_ratio,
  ROUND(100.0 * (revenue - LAG(revenue) OVER (ORDER BY period))
    / NULLIF(LAG(revenue) OVER (ORDER BY period), 0), 2) AS yoy_revenue_growth_pct,
  ROUND(100.0 * (net_income - LAG(net_income) OVER (ORDER BY period))
    / NULLIF(ABS(LAG(net_income) OVER (ORDER BY period)), 0), 2) AS yoy_net_income_growth_pct
FROM enriched
ORDER BY period
""".strip()


def _with_pivot_prefix() -> str:
    return f"WITH p AS (\n{PIVOT_SUBQUERY}\n),\n{_ENRICHED_CTE}\n"


SQL_GROSS_PROFIT = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(COALESCE(revenue - cogs, reported_gross_profit), 2) AS gross_profit FROM enriched ORDER BY period"
)

SQL_GROSS_MARGIN = (
    _with_pivot_prefix()
    + "SELECT period, "
    "ROUND(100.0 * COALESCE(revenue - cogs, reported_gross_profit) / NULLIF(revenue, 0), 2) AS gross_margin_pct "
    "FROM enriched ORDER BY period"
)

SQL_OPERATING_MARGIN = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(100.0 * op_for_margin / NULLIF(revenue, 0), 2) AS operating_margin_pct "
    "FROM enriched ORDER BY period"
)

SQL_EBITDA_MARGIN = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(100.0 * ebitda / NULLIF(revenue, 0), 2) AS ebitda_margin_pct "
    "FROM enriched ORDER BY period"
)

SQL_NET_PROFIT_MARGIN = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(100.0 * net_income / NULLIF(revenue, 0), 2) AS net_profit_margin_pct "
    "FROM enriched ORDER BY period"
)

SQL_YOY_GROWTH = (
    _with_pivot_prefix()
    + "SELECT period, revenue, net_income, "
    "ROUND(100.0 * (revenue - LAG(revenue) OVER (ORDER BY period)) "
    "/ NULLIF(LAG(revenue) OVER (ORDER BY period), 0), 2) AS yoy_revenue_growth_pct, "
    "ROUND(100.0 * (net_income - LAG(net_income) OVER (ORDER BY period)) "
    "/ NULLIF(ABS(LAG(net_income) OVER (ORDER BY period)), 0), 2) AS yoy_net_income_growth_pct "
    "FROM enriched ORDER BY period"
)

SQL_ROE = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(100.0 * net_income / NULLIF(equity, 0), 2) AS roe_pct "
    "FROM enriched ORDER BY period"
)

SQL_ROA = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(100.0 * net_income / NULLIF(total_assets, 0), 2) AS roa_pct "
    "FROM enriched ORDER BY period"
)

SQL_ROCE = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(100.0 * ebit_for_roce_and_coverage "
    "/ NULLIF(total_assets - COALESCE(current_liabilities, 0), 0), 2) AS roce_pct "
    "FROM enriched ORDER BY period"
)

SQL_CURRENT_RATIO = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(1.0 * current_assets / NULLIF(current_liabilities, 0), 3) AS current_ratio "
    "FROM enriched ORDER BY period"
)

SQL_QUICK_RATIO = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(1.0 * (current_assets - COALESCE(inventory, 0)) "
    "/ NULLIF(current_liabilities, 0), 3) AS quick_ratio "
    "FROM enriched ORDER BY period"
)

SQL_DEBT_TO_EQUITY = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(1.0 * total_debt / NULLIF(equity, 0), 3) AS debt_to_equity "
    "FROM enriched ORDER BY period"
)

SQL_INTEREST_COVERAGE = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(1.0 * ebit_for_roce_and_coverage / NULLIF(interest_expense, 0), 3) "
    "AS interest_coverage FROM enriched ORDER BY period"
)

SQL_ASSET_TURNOVER = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(1.0 * revenue / NULLIF(total_assets, 0), 3) AS asset_turnover "
    "FROM enriched ORDER BY period"
)

SQL_INVENTORY_DAYS = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(365.0 * inventory / NULLIF(cogs, 0), 1) AS inventory_days "
    "FROM enriched ORDER BY period"
)

SQL_RECEIVABLE_DAYS = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(365.0 * receivables / NULLIF(revenue, 0), 1) AS receivable_days "
    "FROM enriched ORDER BY period"
)

SQL_PAYABLE_DAYS = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(365.0 * payables / NULLIF(cogs, 0), 1) AS payable_days "
    "FROM enriched ORDER BY period"
)

SQL_EPS = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(COALESCE(reported_eps, 1.0 * net_income / NULLIF(shares, 0)), 4) AS eps FROM enriched ORDER BY period"
)

SQL_PE_RATIO = (
    _with_pivot_prefix()
    + "SELECT period, ROUND(1.0 * share_price * shares / NULLIF(net_income, 0), 2) AS pe_ratio "
    "FROM enriched ORDER BY period"
)


def period_year_filter_sql(question_lower: str) -> str | None:
    """
    Build a SQLite predicate for financial periods.

    Supported examples:
      - between 2020 and 2022
      - 2020-2022
      - from 2020 to 2022
      - last 2 years
      - last 5 years
      - latest 3 years
      - past 2 years
      - previous 5 years

    For relative ranges, the filter uses the latest N available years
    in financial_facts instead of assuming the current calendar year.
    """
    q = (question_lower or "").lower()

    # ------------------------------------------------------------
    # 1) Explicit year ranges
    # ------------------------------------------------------------
    m = re.search(r"between\s+(\d{4})\s+and\s+(\d{4})", q)

    if not m:
        m = re.search(r"\b(\d{4})\s*[-–—]\s*(\d{4})\b", q)

    if not m:
        m = re.search(
            r"from\s+(\d{4})\s+(?:to|through|until)\s+(\d{4})",
            q,
        )

    if m:
        lo, hi = sorted((int(m.group(1)), int(m.group(2))))

        parts = [
            f"CAST(period AS TEXT) LIKE '%{year}%'"
            for year in range(lo, hi + 1)
        ]

        return "(" + " OR ".join(parts) + ")"

    # ------------------------------------------------------------
    # 2) Relative ranges: last/latest/past/previous N years
    # ------------------------------------------------------------
    m = re.search(
        r"\b(?:last|latest|past|previous)\s+(\d+)\s+years?\b",
        q,
    )

    if m:
        n = int(m.group(1))

        if n <= 0:
            return None

        # Prevent unnecessarily large/generated SQL.
        n = min(n, 100)

        return f"""
        CAST(substr('0000' || CAST(period AS TEXT), length(CAST(period AS TEXT)) + 1, 4) AS INTEGER) IN (
            SELECT DISTINCT
                CAST(substr('0000' || CAST(period AS TEXT), length(CAST(period AS TEXT)) + 1, 4) AS INTEGER)
            FROM financial_facts
            WHERE level IN ('consolidated', 'standalone', 'line')
              AND is_valid = TRUE
            ORDER BY CAST(substr('0000' || CAST(period AS TEXT), length(CAST(period AS TEXT)) + 1, 4) AS INTEGER) DESC
            LIMIT {n}
        )
        """.strip()

    # ------------------------------------------------------------
    # 3) Open ranges, the latest year, and years named one by one
    # ------------------------------------------------------------
    year = "CAST(substr('0000' || CAST(period AS TEXT), length(CAST(period AS TEXT)) + 1, 4) AS INTEGER)"
    m = re.search(r"\b(since|after|before)\s+(?:fy\s*)?((?:19|20)\d{2})\b", q)
    if m:
        op = {"since": ">=", "after": ">", "before": "<"}[m.group(1)]
        return f"{year} {op} {m.group(2)}"

    if re.search(r"\b(latest|most recent|current|last)\s+(?:financial\s+|fiscal\s+)?(year|period)\b", q) or re.search(
        r"\blatest\b", q
    ):
        count = 2 if re.search(r"\bprevious|prior|compare|vs|versus\b", q) else 1
        return period_year_filter_sql(f"last {count} years")

    years = sorted({int(y) for y in re.findall(r"(?:\b|fy\s*)((?:19|20)\d{2})\b", q)})
    if years:
        return "(" + " OR ".join(f"CAST(period AS TEXT) LIKE '%{y}%'" for y in years) + ")"

    return None


def apply_period_filter_to_formula_sql(sql: str, predicate: str) -> str:
    """
    Add a period predicate to the final `FROM enriched` clause.

    Supports:
      FROM enriched ORDER BY period
      FROM enriched WHERE revenue IS NOT NULL
      FROM enriched) AS x WHERE roe_pct IS NOT NULL
    """
    marker = "FROM enriched"
    idx = sql.upper().rfind(marker.upper())

    if idx == -1:
        return sql

    tail_start = idx + len(marker)
    tail = sql[tail_start:]
    upper_tail = tail.upper()

    # Find the first SQL boundary after FROM enriched.
    boundary_positions = []

    for token in (" WHERE ", " ORDER BY ", ") AS ", ")", ";"):
        pos = upper_tail.find(token)
        if pos != -1:
            boundary_positions.append(pos)

    boundary = min(boundary_positions) if boundary_positions else len(tail)

    between = tail[:boundary]
    remainder = tail[boundary:]

    # Existing WHERE directly follows FROM enriched.
    if remainder.upper().startswith(" WHERE "):
        return (
            sql[:tail_start]
            + between
            + " WHERE (" + predicate + ") AND "
            + remainder[7:].lstrip()
        )

    # No WHERE directly after FROM enriched.
    return (
        sql[:tail_start]
        + between
        + " WHERE (" + predicate + ") "
        + remainder
    )
