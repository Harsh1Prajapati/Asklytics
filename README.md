# Asklytics

Ask questions about financial data in plain English. Upload a spreadsheet, a PDF or a picture of a statement,
and get the answer in one sentence, with a chart, a table and the SQL behind it.

**Live app:** [asklytics-hp.netlify.app](https://asklytics-hp.netlify.app) (choose "Try it without an account")

The API runs on a free server that sleeps when nobody uses it. The first login or PDF upload can take about a
minute, and accounts and uploads may be cleared when the server restarts.

## What it does

- **Answers questions** such as "What was the net profit in 2024?", "Compare revenue and expenses" or
  "Which product had the highest sales?"
- **Works out 18 financial ratios**, including margins, ROE, ROCE, current ratio and debt to equity. If a figure
  is missing, it says which one.
- **Reads files:** CSV, Excel and JSON in the browser; PDF, PNG and JPG on the server, with OCR for scans.
- **Shows charts** for trends, categories and comparisons, and exports results as CSV.
- **Estimates next year** with a straight-line trend.
- **Keeps data apart:** each account sees only its own uploads, and spreadsheets never leave the browser.

## How it works

```mermaid
flowchart LR
    U[User] --> WEB[React app]
    WEB -->|CSV, Excel, JSON| ENG[Answer engine in the browser]
    WEB -->|PDF, image| READ[Statement reader and OCR]
    READ --> DB[(Database)]
    WEB -->|Question + JWT| ASK[Question to SQL]
    ASK --> GUARD[SQL checks] --> DB
```

Questions are turned into SQL by fixed rules, so the same question always gives the same query. Only read-only
queries on the financial table are allowed. If an OpenAI key is set, it helps with wording the rules do not know.

## Built with

| Part | Tools |
|---|---|
| Website | React, TypeScript, Vite, Tailwind CSS, Recharts |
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
cd web && npm run typecheck && npm run lint && npm run test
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

## Team

Built by [Harsh Prajapati](https://github.com/Harsh1Prajapati) and [Yooraj Gole](https://github.com/yuvraj20gole).
