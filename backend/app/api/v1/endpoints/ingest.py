"""Upload a financial statement. The figures found in it are saved for the user who sent it."""

import logging
from collections.abc import Callable

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.models import FinancialFact, User
from app.db.session import get_db
from app.schemas.ingest import ExtractedRow, IngestResponse
from app.services.statement_reader import Statement, read_image, read_pdf

router = APIRouter()
logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 20 * 1024 * 1024


def _read(file: UploadFile, endings: tuple[str, ...], reader: Callable[[bytes], Statement]) -> Statement:
    if not (file.filename or "").lower().endswith(endings):
        raise HTTPException(status_code=400, detail=f"Please choose a file that ends in {' or '.join(endings)}.")
    payload = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(payload) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 20 MB.")
    if not payload:
        raise HTTPException(status_code=400, detail="The file is empty.")
    try:
        statement = reader(payload)
    except Exception as exc:
        logger.exception("[INGEST] Could not open the uploaded file")
        raise HTTPException(status_code=422, detail="This file could not be opened. It may be damaged or locked.") from exc
    if not statement.facts:
        raise HTTPException(
            status_code=422,
            detail="No yearly figures were found. The file needs a table with years and rows such as Revenue or Expenses.",
        )
    return statement


def _save(db: Session, user: User, company: str, filename: str, statement: Statement) -> IngestResponse:
    # Uploading the same file again replaces its old figures.
    db.query(FinancialFact).filter(
        FinancialFact.user_id == user.id, FinancialFact.source_file == filename
    ).delete(synchronize_session=False)
    db.add_all(
        FinancialFact(
            user_id=user.id,
            company=company,
            statement_type=fact.statement_type,
            metric=fact.metric,
            period=str(fact.year),
            value=fact.value,
            unit=statement.currency or "",
            currency=statement.currency or "",
            level="line",
            source_file=filename,
            source_page=fact.page,
            is_valid=True,
            extraction_method=statement.method,
            confidence=0.9 if statement.method == "text" else 0.7,
        )
        for fact in statement.facts
    )
    db.commit()
    return IngestResponse(
        company=company,
        source_file=filename,
        currency=statement.currency,
        method=statement.method,
        rows=[
            ExtractedRow(year=f.year, metric=f.metric, value=f.value, raw=f.label, page=f.page) for f in statement.facts
        ],
    )


# Plain `def`: reading a file is slow work, so it runs in a worker thread and other requests go on.
@router.post("/ingest/pdf", response_model=IngestResponse)
def ingest_pdf(
    company: str = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> IngestResponse:
    statement = _read(file, (".pdf",), read_pdf)
    return _save(db, user, company.strip(), file.filename or "statement.pdf", statement)


@router.post("/ingest/image", response_model=IngestResponse)
def ingest_image(
    company: str = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> IngestResponse:
    statement = _read(file, (".png", ".jpg", ".jpeg"), read_image)
    return _save(db, user, company.strip(), file.filename or "statement.png", statement)
