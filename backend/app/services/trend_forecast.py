"""Next-year estimate from a straight line through the yearly values (least squares)."""

from __future__ import annotations

import re
from typing import Any

FORECAST = re.compile(r"\b(forecast|predict|prediction|projected?|projection|estimate|next year|coming year)\b")
MIN_YEARS = 3


def is_forecast_question(question: str) -> bool:
    return bool(FORECAST.search(question.lower()))


def forecast_next_year(rows: list[dict[str, Any]], metric: str) -> tuple[str, float]:
    points = []
    for row in rows:
        year = re.search(r"(?:19|20)\d{2}", str(row.get("period", "")))
        if year and isinstance(row.get(metric), (int, float)):
            points.append((int(year.group(0)), float(row[metric])))
    if len(points) < MIN_YEARS:
        raise ValueError(
            f"A forecast needs at least {MIN_YEARS} years of data for this metric. Found {len(points)}."
        )
    mean_x = sum(x for x, _ in points) / len(points)
    mean_y = sum(y for _, y in points) / len(points)
    spread = sum((x - mean_x) ** 2 for x, _ in points)
    slope = sum((x - mean_x) * (y - mean_y) for x, y in points) / spread if spread else 0.0
    next_year = max(x for x, _ in points) + 1
    return str(next_year), round(mean_y + slope * (next_year - mean_x), 2)
