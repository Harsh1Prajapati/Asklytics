#!/usr/bin/env bash
# Starts the API on port 8000 and the website on port 5173.
set -e
cd "$(dirname "$0")/.."
PYTHONPATH=backend .venv/bin/uvicorn app.main:app --reload --port 8000 &
trap 'kill $!' EXIT
cd web && VITE_API_BASE=http://localhost:8000 npm run dev
