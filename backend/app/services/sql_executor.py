from collections.abc import Sequence
from decimal import Decimal
import re
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import get_settings


class SQLExecutor:
    def execute(self, db: Session, sql: str, params: dict[str, Any] | None = None) -> list[dict]:
        settings = get_settings()
        # Avoid appending a second LIMIT for queries that already specify one.
        if re.search(r"\blimit\s+\d+\s*$", sql, flags=re.IGNORECASE):
            limited_sql = sql
        else:
            limited_sql = f"{sql} LIMIT {settings.query_max_rows}"
        result = db.execute(text(limited_sql), params or {})
        rows: Sequence = result.mappings().all()
        # PostgreSQL returns Decimal for NUMERIC; the rest of the app works with float.
        return [
            {k: float(v) if isinstance(v, Decimal) else v for k, v in r.items()} for r in rows
        ]
