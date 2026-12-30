"""The answers `/ask` gives on the built-in demo company and on a user's own upload."""

import pytest

from app.services.metric_queries import find_metrics, find_operation


@pytest.fixture()
def auth(client, unique_user_payload):
    return _login(client, unique_user_payload)


def _login(client, payload):
    client.post("/api/v1/auth/register", json=payload)
    res = client.post(
        "/api/v1/auth/login",
        json={"email_or_username": payload["username"], "password": payload["password"]},
    )
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def ask(client, auth, question, **context):
    return client.post("/api/v1/ask", json={"question": question, "context": context}, headers=auth)


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("What was the revenue in 2024?", "Revenue in 2024 was $1,510,000."),
        ("Which year had the highest revenue?", "Revenue was highest in 2026, at $2,240,000."),
        ("Which year had the lowest net profit?", "Net profit was lowest in 2023, at $210,000."),
        ("What is the total revenue?", "Total revenue is $6,850,000."),
        ("average expenses", "Average expenses is $1,090,000."),
        ("total revenue for the last 2 years", "Total revenue is $4,100,000."),
        ("bottom line in 2025", "Net profit in 2025 was $390,000."),
        ("show revenue trend", "Revenue went from $1,240,000 in 2023 to $2,240,000 in 2026, up 80.6%."),
        ("revenue growth", "Revenue grew 20.43% in 2026 compared with the year before."),
        ("yoy growth in revenue in 2024", "Revenue grew 21.77% in 2024 compared with the year before."),
        ("net profit margin in 2026", "Net profit margin in 2026 was 22.77%."),
        ("average net profit margin", "Average net profit margin is 20.05%."),
        ("Which year had the highest net margin?", "Net profit margin was highest in 2026, at 22.77%."),
        ("latest revenue", "Revenue in 2026 was $2,240,000."),
        ("what is the roe", "Return on equity cannot be calculated from this file. It needs net profit and shareholders' equity."),
        ("other income", "Other income was not found in this file."),
        ("revenue in 1999", "No data matches this question. Try another year or metric."),
    ],
)
def test_answers_state_the_result(client, auth, question, expected):
    res = ask(client, auth, question)
    assert res.status_code == 200, res.text
    assert res.json()["answer_text"] == expected


def test_comparison_has_both_series(client, auth):
    body = ask(client, auth, "Compare revenue and expenses").json()
    assert [set(r) for r in body["table"]] == [{"period", "revenue", "expenses"}] * 4
    assert body["visualizations"][0]["viz_type"] == "multi_bar"
    assert body["currency"] == "USD"


def test_forecast_continues_the_trend(client, auth):
    body = ask(client, auth, "forecast revenue for next year").json()
    assert body["intent"] == "forecast"
    assert body["table"][-1] == {"period": "2027 (estimate)", "revenue": 2_550_000.0}


@pytest.mark.parametrize("question", ["hello", "what is the weather", "drop table users"])
def test_unknown_questions_get_help_instead_of_a_data_dump(client, auth, question):
    res = ask(client, auth, question)
    assert res.status_code == 400
    assert "revenue" in res.json()["detail"]


def _insert(user_email, source_file, facts):
    from app.db.models import FinancialFact, User
    from app.db.session import SessionLocal

    with SessionLocal() as db:
        user = db.query(User).filter(User.email == user_email).one()
        for period, metric, value in facts:
            db.add(
                FinancialFact(
                    user_id=user.id, company="Acme", statement_type="income_statement", metric=metric,
                    period=period, value=value, unit="INR", level="line", currency="INR",
                    source_file=source_file, source_page=1, is_valid=True,
                )
            )
        db.commit()


def test_uploads_are_private_and_never_mixed(client, unique_user_payload):
    owner = _login(client, unique_user_payload)
    other = _login(
        client, {**unique_user_payload, "username": "someone_else", "company_email": "else@example.com"}
    )
    email = unique_user_payload["company_email"]
    _insert(email, "a.pdf", [("2024", "revenue", 500), ("2024", "net_profit", 45.5)])
    _insert(email, "b.pdf", [("2024", "revenue", 900)])

    answer = lambda auth, q, **c: ask(client, auth, q, **c).json()["answer_text"]  # noqa: E731
    assert answer(owner, "revenue") == "Revenue in 2024 was ₹900."
    assert answer(owner, "revenue", source_file="a.pdf") == "Revenue in 2024 was ₹500."
    assert answer(owner, "net profit", source_file="a.pdf") == "Net profit in 2024 was ₹45.5."
    assert answer(owner, "net margin", source_file="a.pdf") == "Net profit margin in 2024 was 9.10%."
    assert "$" in answer(other, "revenue")
    # Someone else's file, or one the server lost, is reported instead of silently swapped.
    assert ask(client, other, "revenue", source_file="a.pdf").status_code == 404


def test_question_words():
    assert find_metrics("compare sales vs cost of goods sold") == ["revenue", "cogs"]
    assert find_metrics("show other income") == ["other_income"]
    assert find_operation("show the top line") == "value"
    assert find_operation("top 3 years by revenue") == "highest"


def test_profile_and_password(client, auth, unique_user_payload):
    me = client.get("/api/v1/auth/me", headers=auth).json()
    assert me["username"] == unique_user_payload["username"] and me["is_demo"] is False
    assert client.patch("/api/v1/auth/me", json={"full_name": "New Name"}, headers=auth).json()["full_name"] == "New Name"

    change = lambda old, new: client.post(  # noqa: E731
        "/api/v1/auth/change-password", json={"current_password": old, "new_password": new}, headers=auth
    ).status_code
    assert change("wrong-password", "Another1Pass!") == 400
    assert change(unique_user_payload["password"], "Another1Pass!") == 204
    login = lambda pw: client.post(  # noqa: E731
        "/api/v1/auth/login", json={"email_or_username": unique_user_payload["username"], "password": pw}
    ).status_code
    assert login(unique_user_payload["password"]) == 401
    assert login("Another1Pass!") == 200


def test_demo_account_cannot_be_locked(client):
    res = client.post("/api/v1/auth/login", json={"email_or_username": "admin", "password": "admin123"})
    auth = {"Authorization": f"Bearer {res.json()['access_token']}"}
    body = {"current_password": "admin123", "new_password": "Another1Pass!"}
    assert client.post("/api/v1/auth/change-password", json=body, headers=auth).status_code == 403


def test_ask_needs_login(client):
    assert client.post("/api/v1/ask", json={"question": "revenue"}).status_code == 401
