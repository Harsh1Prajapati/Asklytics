"""
Which rows of `financial_facts` a question may read.

Every user sees only their own uploads. Until they upload something, they see the
built-in demo company. When several files exist, the newest one answers unless the
request names a file, so two companies are never mixed in one result.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from sqlalchemy.orm import Session

from app.db.models import FinancialFact

DEMO_SOURCE = "asklytics_demo_seed"


@dataclass
class DataScope:
    user_id: int | None
    source_file: str
    company: str | None
    currency: str | None

    @property
    def is_demo(self) -> bool:
        return self.user_id is None

    @property
    def params(self) -> dict[str, object]:
        params: dict[str, object] = {"scope_file": self.source_file}
        if self.user_id is not None:
            params["scope_user"] = self.user_id
        return params

    def apply(self, sql: str) -> str:
        """Point every `FROM financial_facts` at this scope only."""
        owner = "user_id IS NULL" if self.user_id is None else "user_id = :scope_user"
        view = (
            "FROM (SELECT period, metric, CAST(value AS NUMERIC) AS value, currency, company, "
            "level, is_valid FROM financial_facts_source "
            f"WHERE {owner} AND source_file = :scope_file) AS financial_facts"
        )
        scoped = re.sub(r"\bfrom\s+financial_facts\b", view, sql, flags=re.IGNORECASE)
        return scoped.replace("financial_facts_source", "financial_facts")


def resolve_scope(db: Session, user_id: int, source_file: str | None = None) -> DataScope:
    own = db.query(FinancialFact).filter(FinancialFact.user_id == user_id)
    newest = None
    if source_file:
        newest = own.filter(FinancialFact.source_file == source_file).order_by(FinancialFact.id.desc()).first()
        if newest is None:
            raise FileNotFoundError(source_file)
    else:
        newest = own.order_by(FinancialFact.id.desc()).first()
    if newest is not None:
        return DataScope(user_id, newest.source_file, newest.company, newest.currency)

    demo = (
        db.query(FinancialFact)
        .filter(FinancialFact.user_id.is_(None), FinancialFact.source_file == DEMO_SOURCE)
        .first()
    )
    return DataScope(None, DEMO_SOURCE, demo.company if demo else None, demo.currency if demo else None)
