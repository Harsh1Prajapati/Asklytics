import pytest

from app.services.statement_reader import Word, _read, find_metric, find_unit, find_year, parse_number


def page(rows, xs=(50, 320, 430, 540), size=11):
    """Lay rows out like a printed table: labels on the left, numbers right-aligned."""
    words = []
    for r, row in enumerate(rows):
        for c, text in enumerate(row):
            if not text:
                continue
            x = xs[c]
            for part in text.split(" "):
                width = len(part) * size * 0.5
                words.append(Word(part, x, x + width, r * 22, r * 22 + size))
                x += width + size * 0.28
    return [(1, words)]


def values(rows, **kw):
    return {(f.metric, f.year): f.value for f in _read(page(rows, **kw), "text").facts}


def test_statement_with_note_numbers_and_units():
    got = values(
        [
            ("Statement of Profit and Loss (Rs. in lakhs)",),
            ("Particulars", "Note", "FY 2023-24", "FY 2022-23"),
            ("Revenue from operations", "21", "5,000", "4,200"),
            ("Other income", "22", "120", "100"),
            ("Total income", "", "5,120", "4,300"),
            ("Total expenses", "", "3,900", "3,400"),
            ("Profit before tax", "", "1,220", "900"),
            ("Profit for the year", "", "(50)", "700"),
            ("Basic EPS", "", "4.5", "3.2"),
        ]
    )
    assert got[("revenue", 2024)] == 5000 * 1e5
    assert got[("other_income", 2023)] == 100 * 1e5
    assert got[("expenses", 2024)] == 3900 * 1e5
    assert got[("pbt", 2024)] == 1220 * 1e5
    assert got[("net_income", 2024)] == -50 * 1e5
    assert got[("eps", 2023)] == 3.2


def test_years_down_the_side():
    got = values([("Year", "Revenue", "Expenses", "Net Profit"), ("2023", "100", "80", "15"), ("2024", "150", "110", "30")])
    assert got[("revenue", 2024)] == 150
    assert got[("expenses", 2023)] == 80
    assert got[("net_income", 2024)] == 30


def test_balance_sheet():
    got = values(
        [
            ("Balance sheet", "March 31, 2024", "", "March 31, 2023"),
            ("Total current assets", "400", "", "350"),
            ("Total assets", "900", "", "800"),
            ("Total equity", "500", "", "450"),
        ]
    )
    assert got == {
        ("current_assets", 2024): 400, ("current_assets", 2023): 350, ("total_assets", 2024): 900,
        ("total_assets", 2023): 800, ("equity", 2024): 500, ("equity", 2023): 450,
    }


@pytest.mark.parametrize(
    ("text", "year"), [("FY24", 2024), ("2023-24", 2024), ("31.03.2024", 2024), ("FY 2021", 2021), ("Note 12", None)]
)
def test_find_year(text, year):
    assert find_year(text) == year


def test_small_pieces():
    assert parse_number("(1,23,456)") == -123456
    assert parse_number("₹ 5.50") == 5.5
    assert parse_number("12 months") is None
    assert find_unit("(₹ in crore)") == 1e7
    assert find_unit("All amounts in INR millions") == 1e6
    assert find_metric("Net profit margin") is None
    assert find_metric("I. Revenue from operations")[1] == "revenue"


def test_quarter_and_year_columns_with_dollar_signs():
    header = ("", "September 28, 2024", "September 30, 2023", "September 28, 2024", "September 30, 2023")
    got = values(
        [("Three Months Ended", "", "", "Twelve Months Ended"), header,
         ("Total net sales", "$ 94,930", "$ 89,498", "$ 391,035", "$ 383,285"),
         ("Net income", "$ 14,736", "$ 22,956", "$ 93,736", "$ 96,995")],
        xs=(50, 300, 430, 560, 690), size=10,
    )
    assert got == {("revenue", 2024): 391035, ("revenue", 2023): 383285, ("net_income", 2024): 93736, ("net_income", 2023): 96995}


def _pdf(lines):
    """A tiny one-page PDF, so the whole upload path is tested without extra files."""
    text = " ".join(f"1 0 0 1 {x} {y} Tm ({t}) Tj" for x, y, t in lines)
    stream = f"BT /F1 11 Tf {text} ET"
    objects = [
        "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
        "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
        f"<</Length {len(stream)}>>stream\n{stream}\nendstream", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    ]
    out, offsets = "%PDF-1.4\n", []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{body}\nendobj\n"
    start = len(out)
    out += "xref\n0 6\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offsets)
    return (out + f"trailer<</Size 6/Root 1 0 R>>\nstartxref\n{start}\n%%EOF").encode()


def test_upload_pdf_and_ask(client, unique_user_payload):
    client.post("/api/v1/auth/register", json=unique_user_payload)
    login = client.post(
        "/api/v1/auth/login",
        json={"email_or_username": unique_user_payload["company_email"], "password": unique_user_payload["password"]},
    ).json()
    auth = {"Authorization": f"Bearer {login['access_token']}"}
    rows = [("Amounts in Rs. crore", "", ""), ("Particulars", "2024", "2023"), ("Revenue", "500", "420"), ("Net profit", "90", "70")]
    pdf = _pdf([(x, 780 - 22 * i, t) for i, row in enumerate(rows) for x, t in zip((50, 320, 430), row, strict=True) if t])

    def upload(name, content):
        return client.post("/api/v1/ingest/pdf", headers=auth, data={"company": "Acme"}, files={"file": (name, content)})

    assert len(upload("acme.pdf", pdf).json()["rows"]) == 4
    assert upload("notes.txt", b"hello").status_code == 400
    assert upload("broken.pdf", b"not a pdf").status_code == 422
    answer = client.post(
        "/api/v1/ask", headers=auth, json={"question": "revenue in 2024", "context": {"source_file": "acme.pdf"}}
    ).json()
    assert answer["answer_text"] == "Revenue in 2024 was ₹5,00,00,00,000."
