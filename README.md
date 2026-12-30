# Asklytics

[![CI](https://github.com/Harsh1Prajapati/Asklytics/actions/workflows/ci.yml/badge.svg)](https://github.com/Harsh1Prajapati/Asklytics/actions/workflows/ci.yml)

Ask your spreadsheet a question in plain English or Hinglish. Asklytics turns it into SQL, runs it on a real SQLite
database inside your browser, and answers in one sentence with a chart, a table and the query.

**Live app:** [asklytics-hp.netlify.app](https://asklytics-hp.netlify.app). Open the chat and pick a sample file; no account needed.

## What you can ask

| Kind | Example |
|---|---|
| Totals and filters | "profit from furniture in Delhi in Q2 2025" |
| Rankings | "top 3 products by profit", "best category each quarter" |
| Reasons | "why did sales fall in August 2025?" |
| Change | "Q3 2025 vs Q3 2024 sales", "is online growing faster than store" |
| Patterns | "is there a relationship between discount and profit", "show unusual orders" |
| Estimates | "forecast sales for the next 6 months" |
| Company accounts | "debt to equity in 2021", and 17 other ratios |
| Spelling and Hinglish | "sles in mumbay", "sabse zyada bikri kis region mein hui" |
| Follow-ups | "sales in 2025", then "only online", then "by region" |

Every answer shows how the question was read, what was assumed, and the SQL. The SQL can be edited and run again.

## How good are the answers?

`npm run eval` asks 138 questions whose correct answers are worked out separately, straight from the rows.

| Version | Same 113 questions |
|---|---|
| Earlier keyword engine | 55 right (49%) |
| Current engine | 113 right (100%) |

The current engine also gets the 25 questions added later right. These questions were used while building it, so a
new wording can still fail. When a question cannot be linked to the file, the app says so and does not guess.
CI fails if the score drops below 95%.

## How it works

```mermaid
flowchart LR
    F[CSV, Excel, JSON] --> P[Profile: dates, amounts, categories, spellings]
    P --> DB[(SQLite in the browser)]
    Q[Question] --> U[Understand: columns, values, dates, intent]
    P --> U
    U --> PLAN[Plan] --> SQL --> DB
    DB --> A[Answer, chart, table, SQL]
    X[PDF, image] -->|API with OCR| P
```

- **Profile** finds the date column, amounts, categories and balances, and joins spellings such as "engineering " and "ENGINEERING".
- **Understand** links words to columns and values with synonyms, stemming and typing-mistake distance. No language model is
  used, so the same question always gives the same query, and it costs nothing to run.
- **Analyst** writes the SQL and does the statistics. "Why" questions compare every category between two periods and
  report the one that moved most. Forecasts try several methods and keep the one with the smallest error on recent months.
- CSV, Excel and JSON files never leave the browser. Only PDFs and images go to the API, for text recognition.

The code is in [`web/src/app/engine`](web/src/app/engine), and the test questions are in [`web/src/eval`](web/src/eval).

## Built with

| Part | Tools |
|---|---|
| Website | React, TypeScript, Vite, Tailwind CSS, Recharts |
| Answer engine | TypeScript, SQLite (sql.js, WebAssembly) |
| API | Python, FastAPI, SQLAlchemy, Pydantic |
| Reading files | pdfplumber, RapidOCR, Papa Parse, SheetJS |
| Machine learning | PyTorch (revenue forecast endpoint) |
| Database | SQLite, or PostgreSQL through `DATABASE_URL` |
| Hosting | Netlify and GitHub Pages (website), Render (API) |

## Run it on your computer

You need Python 3.12 and Node.js 20 or newer.

```bash
git clone https://github.com/Harsh1Prajapati/Asklytics.git
cd Asklytics
```

**API** (Windows: use `.venv\Scripts\activate`, and `set PYTHONPATH=backend` before `uvicorn`)

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
cp .env.example .env
PYTHONPATH=backend uvicorn app.main:app --reload --port 8000
```

**Website**, in a second terminal

```bash
cd web
npm ci
cp .env.example .env
npm run dev
```

Open http://localhost:5173. The API documentation is at http://localhost:8000/docs.

On macOS and Linux, `scripts/setup.sh` and `scripts/run_dev.sh` do all of this.

## Settings

| Variable | Use |
|---|---|
| `JWT_SECRET_KEY` | Signs login tokens. Use your own value outside development. |
| `DATABASE_URL` | Database address. SQLite by default. |
| `CORS_ALLOW_ORIGINS` | Websites that may call the API, separated by commas. |
| `OPENAI_API_KEY` | Optional. |
| `VITE_API_BASE` | API address, set when the website is built. |

## Tests

```bash
python -m pytest backend/tests
cd web && npm run typecheck && npm run lint && npm run test && npm run eval
```

## Folders

| Folder | Contents |
|---|---|
| `web/` | Website |
| `backend/` | API and its tests |
| `research/` | Earlier FinBERT and LayoutLM training experiments (not used by the app) |
| `scripts/` | Setup and start scripts |

## Limits

- PDF and image reading looks for yearly figures in a table. Unusual layouts can be missed, so check the figures.
- The forecast is a simple estimate, not financial advice.
- Files are kept in memory, so very large files (hundreds of thousands of rows) can be slow.
- The API runs on a free server that sleeps when nobody uses it. The first login or PDF upload can take about a minute,
  and accounts and uploads may be cleared when the server restarts.

## Team

Built by [Harsh Prajapati](https://github.com/Harsh1Prajapati) and [Yooraj Gole](https://github.com/yuvraj20gole).
