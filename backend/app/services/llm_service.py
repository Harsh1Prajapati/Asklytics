"""
Ask/SQL service routing.

SEARCH TAGS:
- @flow:ask_endpoint            → API handler that calls into this service
- @sql:template_financial_facts → `template_sql_financial_facts`
- @sql:template_formula_router  → `_template_formula_questions`
- @sql:period_range_filter      → `_maybe_filter_formula_period` + `period_year_filter_sql`
- @guard:sql_safety             → any guards that reject non-allowed tables (see `sql_guard.py`)

Important: despite the module name, `/ask` is designed to be *deterministic* for
common financial questions when `financial_facts` is present. These templates
avoid hallucinated tables/columns and keep behavior stable in production.
"""

import re

from app.core.config import get_settings
from app.services.metric_queries import SHOW_ALL, VALID_FACTS, build_metric_sql, find_operation, wrap_formula_sql
from app.services.query_planner import QueryPlan, QueryPlanner
from app.services.financial_formulas_sql import (
    SQL_ALL_FINANCIAL_FORMULAS,
    SQL_ASSET_TURNOVER,
    SQL_CURRENT_RATIO,
    SQL_DEBT_TO_EQUITY,
    SQL_EBITDA_MARGIN,
    SQL_EPS,
    SQL_GROSS_MARGIN,
    SQL_GROSS_PROFIT,
    SQL_INTEREST_COVERAGE,
    SQL_INVENTORY_DAYS,
    SQL_NET_PROFIT_MARGIN,
    SQL_OPERATING_MARGIN,
    SQL_PAYABLE_DAYS,
    SQL_PE_RATIO,
    SQL_QUICK_RATIO,
    SQL_RECEIVABLE_DAYS,
    SQL_ROA,
    SQL_ROCE,
    SQL_ROE,
    apply_period_filter_to_formula_sql,
    period_year_filter_sql,
)


def _maybe_filter_formula_period(q: str, sql: str) -> str:
    pred = period_year_filter_sql(q.lower())
    if pred:
        sql = apply_period_filter_to_formula_sql(sql, pred)
    return wrap_formula_sql(sql, q)


def _template_formula_questions(q: str) -> str | None:
    """P&L / ratio questions backed by financial_formulas_sql (pivot over financial_facts)."""
    if any(
        p in q
        for p in (
            "all ratio",
            "all formulas",
            "every ratio",
            "financial ratios",
            "all financial metrics",
            "ratio dashboard",
            "key metrics",
            "kpi dashboard",
            "full metrics",
            "complete metrics",
            "all metrics",
        )
    ):
        return _maybe_filter_formula_period(q, SQL_ALL_FINANCIAL_FORMULAS)

    _fin_ctx = re.search(
        r"\b(financial|accounting|ratio|statement|balance|sheet|p&l|pnl|metric|kpi|company|fiscal|fy|earnings)\b",
        q,
    )
    if "gross profit" in q and "margin" not in q:
        return _maybe_filter_formula_period(q, SQL_GROSS_PROFIT)
    if (
        "gross margin" in q
        or ("gross" in q and "margin" in q)
        or re.search(r"\b(g\.?\s*p\.?|gp)\s+margin\b", q)
        or re.search(r"gross\s+profit\s+margin", q)
    ):
        return _maybe_filter_formula_period(q, SQL_GROSS_MARGIN)
    if (
        "operating margin" in q
        or re.search(r"operating profit margin", q)
        or re.search(r"\bop margin\b", q)
    ):
        return _maybe_filter_formula_period(q, SQL_OPERATING_MARGIN)
    if "ebitda margin" in q or ("ebitda" in q and "margin" in q):
        return _maybe_filter_formula_period(q, SQL_EBITDA_MARGIN)
    if (
        re.search(r"net profit margin|net margin", q)
        or (
            re.search(r"\bnpm\b", q)
            and _fin_ctx
            and re.search(r"\b(margin|profit|net|ratio|pct|percent)\b", q)
        )
    ):
        return _maybe_filter_formula_period(q, SQL_NET_PROFIT_MARGIN)

    if (
        re.search(r"\broe\b", q)
        or "return on equity" in q
        or "return on shareholders" in q
        or "return on shareholder's equity" in q
        or "return on shareholders' equity" in q
    ):
        return _maybe_filter_formula_period(q, SQL_ROE)
    if re.search(r"\broa\b", q) or re.search(r"return on assets?", q):
        return _maybe_filter_formula_period(q, SQL_ROA)
    if (
        re.search(r"\broce\b", q)
        or "return on capital employed" in q
        or re.search(r"return on capital\b", q)
    ):
        return _maybe_filter_formula_period(q, SQL_ROCE)

    if (
        re.search(r"current ratio", q)
        or "current liquidity" in q
        or re.search(r"working capital ratio", q)
        or (
            re.search(r"\bwc\s+ratio\b", q)
            and re.search(r"\b(working|capital|liquidity|current)\b", q)
        )
        or (
            re.search(r"liquidity ratio", q)
            and not re.search(r"\b(market|stock|crypto|token|fx|forex|volume|trading)\b", q)
            and (
                _fin_ctx
                or re.search(r"\b(current|asset|balance|sheet|covenant)\b", q)
            )
        )
    ):
        return _maybe_filter_formula_period(q, SQL_CURRENT_RATIO)
    if (
        "quick ratio" in q
        or "acid test" in q
        or re.search(r"acid[-\s]?test ratio", q)
        or (re.search(r"liquidity test", q) and re.search(r"\b(quick|acid|ratio)\b", q))
    ):
        return _maybe_filter_formula_period(q, SQL_QUICK_RATIO)
    if (
        "debt to equity" in q
        or "debt/equity" in q
        or "debt-equity" in q
        or "debt equity" in q
        or re.search(r"\bd\s*/\s*e\b", q)
        or ("gearing" in q and re.search(r"debt|borrow|leverage|equity", q))
        or (
            re.search(r"leverage ratio", q)
            and re.search(r"\b(debt|borrow|loan|gearing|equity|covenant|balance sheet)\b", q)
        )
    ):
        return _maybe_filter_formula_period(q, SQL_DEBT_TO_EQUITY)
    if (
        re.search(r"interest cover(?:age)?", q)
        or "times interest earned" in q
        or re.search(r"\btie\s+ratio\b", q)
        or (
            re.search(r"\btie\b", q)
            and re.search(r"\b(interest|ebitda|ebit|coverage|coupon|borrow|debt|loan|bond)\b", q)
        )
    ):
        return _maybe_filter_formula_period(q, SQL_INTEREST_COVERAGE)
    if re.search(r"asset turnover", q) or re.search(r"asset turns?\b", q) or "sales to total assets" in q:
        return _maybe_filter_formula_period(q, SQL_ASSET_TURNOVER)
    if re.search(r"inventory days", q) or re.search(r"days['\s]?inventory", q) or re.search(r"\bdio\b", q):
        return _maybe_filter_formula_period(q, SQL_INVENTORY_DAYS)
    if (
        "receivable days" in q
        or "days sales outstanding" in q
        or re.search(r"\bdso\b", q)
        or re.search(r"accounts? receivable days", q)
        or re.search(r"\bar days\b", q)
        or ("collection period" in q and re.search(r"receivable|\bar\b|dso|sales", q))
    ):
        return _maybe_filter_formula_period(q, SQL_RECEIVABLE_DAYS)
    if (
        "payable days" in q
        or "days payable" in q
        or re.search(r"\bdpo\b", q)
        or re.search(r"accounts? payable days", q)
        or ("payment period" in q and re.search(r"payable|supplier|dpo", q))
    ):
        return _maybe_filter_formula_period(q, SQL_PAYABLE_DAYS)

    if re.search(r"earnings? per share", q) or re.search(r"\beps\b", q):
        return _maybe_filter_formula_period(q, SQL_EPS)
    if (
        re.search(r"p\s*/\s*e\b", q)
        or re.search(r"p[\s\-]*e ratio", q)
        or "p/e" in q
        or "pe ratio" in q
        or "price to earnings" in q
        or "price/earnings" in q
        or re.search(r"price earnings ratio", q)
    ):
        return _maybe_filter_formula_period(q, SQL_PE_RATIO)
    if "margin" in q or "profitability" in q:
        return _maybe_filter_formula_period(q, SQL_NET_PROFIT_MARGIN)

    return None


def template_sql_financial_facts(question: str, schema_context: str) -> str | None:
    """
    Deterministic SQL for questions over financial_facts: ratios first, then plain metrics.
    No LLM, so there are no invented tables and no made-up numbers.
    """
    if "financial_facts(" not in schema_context.lower():
        return None

    q = question.lower()
    formula_sql = _template_formula_questions(q)
    if formula_sql is not None:
        return formula_sql

    metric_query = build_metric_sql(q, period_year_filter_sql(q))
    return metric_query.sql if metric_query else None


class UnclearQuestion(ValueError):
    """The question does not name a metric this app can look up."""


class LLMService:
    """Hybrid query service: AI (optional) reads the wording, deterministic SQL gets the numbers."""

    def __init__(self) -> None:
        self.settings = get_settings()
        self.query_planner = QueryPlanner()

    def question_to_sql(self, question: str, schema_context: str) -> tuple[str, QueryPlan]:
        # Questions the templates already understand never need the AI model.
        plan = self.query_planner.plan_locally(question)
        templated = template_sql_financial_facts(question, schema_context)
        if templated:
            return templated, plan

        plan = self.query_planner.plan(question)
        if plan.needs_clarification:
            raise UnclearQuestion(plan.clarification_question or "Which financial metric do you mean?")

        templated = template_sql_financial_facts(plan.normalized_question, schema_context)
        if templated:
            return templated, plan

        if SHOW_ALL.search(question.lower()):
            return (
                "SELECT period, metric, value, currency, company "
                f"FROM financial_facts WHERE {VALID_FACTS} "
                "ORDER BY period, metric LIMIT 100",
                plan,
            )
        raise UnclearQuestion(
            "I could not match that to a financial metric. Try asking about revenue, expenses, "
            "net profit, margins, growth or ratios such as ROE and current ratio."
        )

    @staticmethod
    def operation(question: str, plan: QueryPlan) -> str:
        found = find_operation(question)
        return found if found != "value" else find_operation(plan.normalized_question)
