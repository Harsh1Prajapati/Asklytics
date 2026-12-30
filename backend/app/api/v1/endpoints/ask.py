import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.db.models import User
from app.db.session import engine, get_db
from app.schemas.ask import AskRequest, AskResponse
from app.services.answer_service import build_answer, format_value, label
from app.services.data_scope import resolve_scope
from app.services.insight_engine import InsightEngine
from app.services.llm_service import LLMService
from app.services.metric_queries import find_metrics
from app.services.rag_service import SchemaRAGService
from app.services.sql_executor import SQLExecutor
from app.services.sql_guard import SQLGuard
from app.services.trend_forecast import forecast_next_year, is_forecast_question
from app.services.visualization_recommender import VisualizationRecommender

logger = logging.getLogger(__name__)
router = APIRouter()

llm_service = LLMService()
rag_service = SchemaRAGService()
sql_guard = SQLGuard()
sql_executor = SQLExecutor()
insight_engine = InsightEngine()
viz_recommender = VisualizationRecommender()


@router.post("/ask", response_model=AskResponse)
def ask(
    payload: AskRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> AskResponse:
    """Answer one question from the user's newest (or named) file."""
    source_file = str((payload.context or {}).get("source_file") or "") or None
    try:
        scope = resolve_scope(db, user.id, source_file)
        question = payload.question
        forecasting = is_forecast_question(question) and bool(find_metrics(question))
        if forecasting:
            # The forecast is drawn from the plain yearly values of the metric.
            question = f"show {find_metrics(question)[0].replace('_', ' ')} by year"

        schema_context = rag_service.get_schema_context(engine)
        raw_sql, plan = llm_service.question_to_sql(question, schema_context)
        safe_sql = sql_guard.validate(raw_sql)
        rows = sql_executor.execute(db, scope.apply(safe_sql), scope.params)
        # Hide empty years, unless every year is empty: then the answer says what is missing.
        rows = [r for r in rows if any(v is not None for k, v in r.items() if k != "period")] or rows
        operation = llm_service.operation(question, plan)
        currency = scope.currency
        limitations = ["Showing the built-in demo company. Upload a file to ask about your own data."] if scope.is_demo else []

        answer = build_answer(rows, operation, currency)
        if forecasting and rows:
            metric = find_metrics(question)[0]
            year, value = forecast_next_year(rows, metric)
            rows.append({"period": f"{year} (estimate)", metric: value})
            answer = (
                f"If the trend so far continues, {label(metric).lower()} in {year} would be about "
                f"{format_value(value, metric, currency)}."
            )
            limitations.append("This is a straight-line estimate from past years, not a guarantee.")

        return AskResponse(
            question=payload.question,
            intent="forecast" if forecasting else operation,
            sql=safe_sql,
            execution_method="calculation" if forecasting else "sql",
            answer_text=answer,
            table=rows or None,
            kpis=insight_engine.generate_kpis(rows, operation) or None,
            visualizations=viz_recommender.recommend(rows, operation, question, currency) or None,
            insights=insight_engine.generate_insights(rows, operation, question) or None,
            data_source=f"{scope.company} ({'demo data' if scope.is_demo else scope.source_file})",
            period_coverage=_period_coverage(rows),
            currency=currency,
            confidence=plan.confidence if plan.confidence > 0.55 else 0.9,
            limitations=limitations or None,
            follow_up_suggestions=_follow_ups(question, operation),
            explanation=answer,
            rows=rows,
            visualization_data=rows,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=404, detail="This file is no longer on the server. Please upload it again."
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("[ASK] Query failed")
        raise HTTPException(
            status_code=500, detail="Something went wrong while reading the data. Please try again."
        ) from exc


def _period_coverage(rows: list[dict]) -> str | None:
    periods = sorted({str(r["period"]) for r in rows if r.get("period")})
    if not periods:
        return None
    return periods[0] if len(periods) == 1 else f"{periods[0]} to {periods[-1]}"


def _follow_ups(question: str, operation: str) -> list[str]:
    """Only suggest questions this app can really answer."""
    metrics = find_metrics(question)
    name = label(metrics[0]).lower() if metrics else "revenue"
    options = {
        "growth": f"What is the year over year growth in {name}?",
        "highest": f"Which year had the highest {name}?",
        "average": f"What is the average {name}?",
        "comparison": "Compare revenue and expenses",
    }
    return [text for key, text in options.items() if key != operation][:3]
