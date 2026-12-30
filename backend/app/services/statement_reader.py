"""
Reads the yearly figures from a financial statement (PDF or picture).

The words on a page, with their positions, come from the PDF text layer or from OCR.
From there both work the same way: join words into lines, find the row that holds the
years, and give every number below it to the nearest year.
"""

from __future__ import annotations

import io
import re
from collections import Counter
from dataclasses import dataclass
from functools import lru_cache

MAX_TEXT_PAGES = 12
MAX_OCR_PAGES = 4


@dataclass
class Word:
    text: str
    x0: float
    x1: float
    top: float
    bottom: float


@dataclass
class Fact:
    metric: str
    year: int
    value: float
    label: str
    page: int
    statement_type: str
    rank: int


@dataclass
class Statement:
    facts: list[Fact]
    currency: str | None
    method: str  # "text" or "ocr"


INCOME, BALANCE = "income_statement", "balance_sheet"

# First match wins, so specific wording comes before general wording. When a statement has
# several rows for one metric, the lowest rank is kept ("revenue from operations" over "total income").
LABELS: list[tuple[str, str, str, int]] = [
    (INCOME, "other_income", r"^other (operating )?income|interest income|dividend income", 0),
    (INCOME, "eps", r"earnings? per (equity )?share|\beps\b|^basic\b", 0),
    (INCOME, "pbt", r"(profit|loss|income|earnings).{0,20}before.{0,30}\btax", 0),
    (INCOME, "ebitda", r"\bebitda\b", 0),
    (INCOME, "gross_profit", r"^gross profit", 0),
    (INCOME, "operating_income", r"operating (profit|income)|income from operations|\bebit\b", 0),
    (INCOME, "net_income", r"^net (profit|income|earnings|loss)|(profit|loss|earnings).{0,15}after tax|\bpat\b", 0),
    (INCOME, "net_income", r"^\(?(profit|loss)\b.{0,20}for the (year|period)", 1),
    (INCOME, "revenue", r"revenues? from operations|^(total )?(net )?(revenues?|sales)$|^net (revenue|sales)|^turnover", 0),
    (INCOME, "revenue", r"^(total )?(gross |operating )?(revenues?|sales)\b", 1),
    (INCOME, "revenue", r"^total income", 2),
    (INCOME, "cogs", r"cost of (goods|sales|revenues?|materials?)|\bcogs\b", 0),
    (INCOME, "interest_expense", r"finance costs?|interest expenses?|borrowing costs?", 0),
    (INCOME, "depreciation", r"depreciation", 0),
    (INCOME, "expenses", r"^total (operating )?(expenses?|expenditure|costs)", 0),
    (INCOME, "expenses", r"^(operating )?(expenses?|expenditure)$", 1),
    (BALANCE, "current_assets", r"^total current assets|^current assets$", 0),
    (BALANCE, "current_liabilities", r"^total current liabilities|^current liabilities$", 0),
    (BALANCE, "total_assets", r"^total assets|^assets$", 0),
    (BALANCE, "equity", r"^total (shareholders'?|stockholders'?|owners'?)?\s*(equity|funds)$|^(shareholders'?|stockholders'?|owners'?) (equity|funds)$|^equity$|^net worth", 0),
    (BALANCE, "inventory", r"^inventor(y|ies)", 0),
    (BALANCE, "receivables", r"^(trade |accounts )?receivables?", 0),
    (BALANCE, "payables", r"^(trade |accounts )?payables?", 0),
    (BALANCE, "total_debt", r"^total (debt|borrowings?)|^(debt|borrowings)$", 0),
]
_NOT_AMOUNTS = re.compile(r"%|\b(ratio|margin|growth|segment|days|change|turnover ratio)\b", re.I)
_PER_SHARE = {"eps"}
_UNITS = {"thousand": 1e3, "lakh": 1e5, "lac": 1e5, "million": 1e6, "crore": 1e7, "billion": 1e9}

_NUMBER = re.compile(r"^[(\-–]?\s*(?:₹|\$|€|£|rs\.?|inr|usd)?\s*[(\-–]?\d[\d,]*(?:\.\d+)?\)?$", re.I)
_YEAR = re.compile(r"\b(19[89]\d|20[0-4]\d)(?:\s*[-–/]\s*(\d{4}|\d{2})(?![\d/.-]))?|\bFY\s*'?(\d{2})(?:\s*[-–/]\s*(\d{2}))?\b", re.I)


def parse_number(text: str) -> float | None:
    text = text.strip()
    if not _NUMBER.match(text):
        return None
    digits = float(re.sub(r"[^\d.]", "", re.sub(r"rs\.", "", text, flags=re.I)))
    return -digits if re.match(r"^\D*[(\-–]", text) else digits


def find_year(text: str) -> int | None:
    """The year a column belongs to; "2023-24" and "FY24" are the year they end in."""
    match = _YEAR.search(text)
    if not match:
        return None
    start, end, short, short_end = match.groups()
    if short:
        return 2000 + int(short_end or short)
    if end and len(end) == 2 and int(end) == (int(start) + 1) % 100:
        return int(start) + 1
    if end and len(end) == 4 and int(end) == int(start) + 1:
        return int(end)
    return int(start)


def find_metric(label: str) -> tuple[str, str, int] | None:
    text = re.sub(r"^(\(?[ivx\d]{1,4}[.)]|[a-z][.)])\s+", "", label.lower().replace("’", "'").strip())
    text = re.sub(r"\s+", " ", re.sub(r"[^a-z'%() ]", " ", text)).strip()
    if not text or _NOT_AMOUNTS.search(text):
        return None
    for statement, metric, pattern, rank in LABELS:
        if re.search(pattern, text):
            return statement, metric, rank
    return None


def _lines(words: list[Word]) -> list[list[Word]]:
    lines: list[list[Word]] = []
    for word in sorted(words, key=lambda w: (w.top + w.bottom) / 2):
        middle = (word.top + word.bottom) / 2
        if lines and any(w.top <= middle <= w.bottom for w in lines[-1]):
            lines[-1].append(word)
        else:
            lines.append([word])
    return [_cells(sorted(line, key=lambda w: w.x0)) for line in lines]


def _cells(line: list[Word]) -> list[Word]:
    """Join words separated by a normal space; a wide gap starts a new table cell."""
    cells: list[Word] = []
    for word in line:
        last = cells[-1] if cells else None
        both_numbers = last and parse_number(last.text) is not None and parse_number(word.text) is not None
        if last and not both_numbers and word.x0 - last.x1 < 0.6 * (word.bottom - word.top):
            last.text += f" {word.text}"
            last.x1 = word.x1
        else:
            cells.append(Word(word.text, word.x0, word.x1, word.top, word.bottom))
    return cells


def _split_label(cells: list[Word]) -> list[Word]:
    """ "Revenue 5,000" typed with a single space is a label and a number, not one cell."""
    out: list[Word] = []
    for cell in cells:
        parts = cell.text.split(" ")
        tail: list[str] = []
        while len(parts) > 1 and parse_number(parts[-1]) is not None:
            tail.insert(0, parts.pop())
        if not tail or not re.search(r"[A-Za-z]", " ".join(parts)):
            out.append(cell)
            continue
        width = (cell.x1 - cell.x0) / max(len(cell.text), 1)
        x = cell.x0 + width * len(" ".join(parts))
        out.append(Word(" ".join(parts), cell.x0, x, cell.top, cell.bottom))
        for text in tail:
            out.append(Word(text, x + width, x + width * (len(text) + 1), cell.top, cell.bottom))
            x += width * (len(text) + 1)
    return out


def _year_columns(cells: list[Word]) -> list[tuple[int, Word]]:
    """Years when the row is a header; an ordinary row of figures has none."""
    columns = [(find_year(c.text), c) for c in cells]
    found = [(year, cell) for year, cell in columns if year]
    numbers = [c for year, c in columns if not year and parse_number(c.text) is not None]
    if not found or numbers or (len(found) == 1 and len(found[0][1].text) > 40):
        return []
    # "March 31, 2024 March 31, 2023" may arrive as one cell.
    split: list[tuple[int, Word]] = []
    for year, cell in found:
        matches = list(_YEAR.finditer(cell.text))
        if len(matches) < 2:
            split.append((year, cell))
            continue
        width = (cell.x1 - cell.x0) / len(cell.text)
        for m in matches:
            split.append(
                (find_year(m.group(0)), Word(m.group(0), cell.x0 + width * m.start(), cell.x0 + width * m.end(), cell.top, cell.bottom))
            )
    return split


def read_page(words: list[Word], page: int, scale: float) -> list[Fact]:
    facts: list[Fact] = []
    years: list[tuple[int, Word]] = []
    metrics: list[tuple[tuple[str, str, int], Word]] = []
    pending = ""

    def add(kind: tuple[str, str, int], year: int, number: float, label: str) -> None:
        statement, metric, rank = kind
        value = number if metric in _PER_SHARE else number * scale
        facts.append(Fact(metric, year, value, label, page, statement, rank))

    for cells in _lines(words):
        header = _year_columns(cells)
        first_year = find_year(cells[0].text)
        numbers = [(c, n) for c in _split_label(cells) if (n := parse_number(c.text)) is not None]

        # Years down the side, metrics across the top.
        if metrics and first_year and len(cells[0].text) <= 12 and len(cells) > 1:
            for cell in cells[1:]:
                number = parse_number(cell.text)
                if number is not None:
                    kind, _ = min(metrics, key=lambda m: _distance(m[1], cell))
                    add(kind, first_year, number, cells[0].text)
            continue

        if header:
            years, metrics, pending = header, [], ""
            continue

        if not numbers:
            top = [(kind, c) for c in cells if (kind := find_metric(c.text))]
            if len(top) >= 2:
                metrics = top
            pending = " ".join(c.text for c in cells)
            continue
        if not years:
            continue

        left = min(cell.x0 for _, cell in years)
        parts = [c.text for c in _split_label(cells) if parse_number(c.text) is None and c.x0 < left]
        label = " ".join(parts)
        kind = find_metric(label) if label else None
        # A long label can wrap: its first line has no numbers.
        if kind is None and pending and (not label or label[0].islower()):
            label = f"{pending} {label}".strip()
            kind = find_metric(label)
        pending = ""
        if kind is None:
            continue
        for year, number in _match_years(years, numbers):
            add(kind, year, number, label)
    return facts


def _distance(a: Word, b: Word) -> float:
    return min(abs(a.x1 - b.x1), abs((a.x0 + a.x1) - (b.x0 + b.x1)) / 2)


def _match_years(years: list[tuple[int, Word]], numbers: list[tuple[Word, float]]) -> list[tuple[int, float]]:
    if len(years) == 1:
        return [(years[0][0], numbers[-1][1])]
    # The last numbers belong to the year columns; a note number stands before them.
    if len(numbers) >= len(years):
        return [(year, number) for (year, _), (_, number) in zip(years, numbers[-len(years):], strict=True)]
    return [(min(years, key=lambda y: _distance(y[1], cell))[0], number) for cell, number in numbers]


def _merge(pages: list[list[Fact]]) -> list[Fact]:
    """One value per metric and year. The page with the most figures is the statement itself."""
    best: dict[tuple[str, int], Fact] = {}
    for facts in sorted(pages, key=len, reverse=True):
        on_page: dict[tuple[str, int], Fact] = {}
        for fact in facts:
            key = (fact.metric, fact.year)
            # Later columns for the same year hold the full year or the group total.
            if key not in on_page or fact.rank < on_page[key].rank or fact.label == on_page[key].label:
                on_page[key] = fact
        for key, fact in on_page.items():
            if key not in best or fact.rank < best[key].rank:
                best[key] = fact
    return sorted(best.values(), key=lambda f: (f.year, f.metric))


def find_unit(text: str) -> float | None:
    match = re.search(r"(?:\bin|₹|\brs\.?|\binr|\$|\busd)\s*(?:(?:rs\.?|₹|inr|\$|usd|indian rupees)\s*)?(?:in\s*)?(thousand|lakh|lac|million|crore|billion)s?\b", text, re.I)
    if not match:
        match = re.search(r"\((?:[^()]{0,20}\s)?(thousand|lakh|lac|million|crore|billion)s?\)", text, re.I)
    return _UNITS[match.group(1).lower()] if match else None


def find_currency(text: str) -> str | None:
    if re.search(r"₹|\brs\b|\binr\b|rupee|\blakhs?\b|\bcrores?\b", text, re.I):
        return "INR"
    for code, pattern in (("EUR", r"€|\beur\b"), ("GBP", r"£|\bgbp\b"), ("USD", r"\$|\busd\b|dollar")):
        if re.search(pattern, text, re.I):
            return code
    return None


def _read(pages: list[tuple[int, list[Word]]], method: str) -> Statement:
    texts = {number: " ".join(w.text for w in words) for number, words in pages}
    units = Counter(unit for text in texts.values() if (unit := find_unit(text)))
    usual = units.most_common(1)[0][0] if units else 1.0
    facts = [read_page(words, number, find_unit(texts[number]) or usual) for number, words in pages]
    return Statement(_merge(facts), find_currency(" ".join(texts.values())), method)


@lru_cache(maxsize=1)
def _ocr():
    # Loaded on first use to keep the server light.
    from rapidocr_onnxruntime import RapidOCR
    from rapidocr_onnxruntime.ch_ppocr_det.utils import DetPreProcess

    engine = RapidOCR(use_cls=False, rec_batch_num=1, intra_op_num_threads=1, inter_op_num_threads=1, max_side_len=2200)
    # Look for text on a smaller copy of the page: the full size needs more memory than a free
    # server has. The words themselves are still read at full size.
    detector = engine.text_det
    detector.get_preprocess = lambda _: DetPreProcess(1200, "max", detector.mean, detector.std)
    return engine


def _image_words(image) -> list[Word]:
    import numpy as np

    image = image.convert("RGB")
    image.thumbnail((2200, 2200))
    result, _ = _ocr()(np.array(image))
    return [
        Word(text, min(p[0] for p in box), max(p[0] for p in box), min(p[1] for p in box), max(p[1] for p in box))
        for box, text, confidence in result or []
        if float(confidence) >= 0.5
    ]


def read_image(payload: bytes) -> Statement:
    from PIL import Image, ImageOps

    # Phone photos store their rotation separately.
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(payload)))
    return _read([(1, _image_words(image))], "ocr")


def _page_score(text: str) -> int:
    """How much a page looks like a statement: different metrics, but only when it names a year."""
    if not _YEAR.search(text):
        return 0
    return len({kind[1] for line in text.splitlines() if (kind := find_metric(re.split(r"\s\(?[₹$\d]", line)[0]))})


def read_pdf(payload: bytes) -> Statement:
    import pypdfium2 as pdfium

    document = pdfium.PdfDocument(payload)
    try:
        texts = [page.get_textpage().get_text_range() for page in document]
        if sum(len(t.strip()) for t in texts) < 40 * max(1, len(texts)) and len("".join(texts).strip()) < 400:
            pages = [
                (i + 1, _image_words(document[i].render(scale=2).to_pil()))
                for i in range(min(len(document), MAX_OCR_PAGES))
            ]
            return _read(pages, "ocr")
    finally:
        document.close()

    ranked = sorted(range(len(texts)), key=lambda i: _page_score(texts[i]), reverse=True)
    chosen = sorted(i for i in ranked[:MAX_TEXT_PAGES] if _page_score(texts[i]) > 0)
    import pdfplumber

    pages = []
    with pdfplumber.open(io.BytesIO(payload)) as pdf:
        for i in chosen:
            words = pdf.pages[i].extract_words(x_tolerance=1.5, keep_blank_chars=False)
            pages.append((i + 1, [Word(w["text"], w["x0"], w["x1"], w["top"], w["bottom"]) for w in words]))
    return _read(pages, "text")
