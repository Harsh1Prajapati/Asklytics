from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.models import FinancialFact, User
from app.db.session import get_db
from app.ml.revenue_mlp import train_and_forecast
from app.schemas.ml_forecast import RevenueForecastResponse
from app.services.data_scope import resolve_scope

router = APIRouter()


@router.get("/ml/revenue-forecast", response_model=RevenueForecastResponse)
def revenue_forecast(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    source_file: str | None = Query(None, max_length=255),
    window: int = Query(4, ge=2, le=12),
    epochs: int = Query(400, ge=50, le=1000),
) -> RevenueForecastResponse:
    """
    Train a small PyTorch MLP on consolidated revenue series and forecast the next value.
    Requires enough historical points (default window=4 → at least 5 periods).
    """
    scope = resolve_scope(db, user.id, source_file)
    q = (
        db.query(FinancialFact)
        .filter(
            FinancialFact.metric == "revenue",
            FinancialFact.level.in_(("consolidated", "standalone", "line")),
            FinancialFact.is_valid.is_(True),
        )
    )
    owner = FinancialFact.user_id.is_(None) if scope.is_demo else FinancialFact.user_id == scope.user_id
    q = q.filter(owner, FinancialFact.source_file == scope.source_file)

    rows = q.all()
    if not rows:
        raise HTTPException(
            status_code=400,
            detail="No consolidated revenue facts in database. Ingest financials first.",
        )

    # One value per period (max if duplicates)
    by_period: dict[str, float] = {}
    for r in rows:
        p = str(r.period).strip()
        v = float(r.value)
        if p not in by_period or v > by_period[p]:
            by_period[p] = v

    pairs = list(by_period.items())
    try:
        out = train_and_forecast(pairs, window=window, epochs=epochs)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RevenueForecastResponse(
        periods_used=out.periods,
        values_used=out.values,
        predicted_value=out.predicted_value,
        predicted_period_hint=out.predicted_period_hint,
        training_loss_mse=out.train_loss,
        epochs=out.epochs_ran,
        window=out.window,
    )
