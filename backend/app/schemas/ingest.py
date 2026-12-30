from typing import Literal

from pydantic import BaseModel


class ExtractedRow(BaseModel):
    year: int
    metric: str
    value: float
    raw: str
    page: int


class IngestResponse(BaseModel):
    company: str
    source_file: str
    currency: str | None
    method: Literal["text", "ocr"]
    rows: list[ExtractedRow]
