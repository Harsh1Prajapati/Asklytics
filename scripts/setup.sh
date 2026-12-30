#!/usr/bin/env bash
# Installs everything needed to run Asklytics on your computer.
set -e
cd "$(dirname "$0")/.."
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
[ -f .env ] || cp .env.example .env
(cd web && npm ci)
