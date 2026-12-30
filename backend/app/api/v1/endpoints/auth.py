from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.security import (
    create_access_token,
    get_current_user,
    get_password_hash,
    verify_password,
)
from app.db.models import User
from app.db.session import get_db
from app.db.seed import DEMO_EMAIL
from app.schemas.auth import (
    LoginRequest,
    PasswordChangeRequest,
    ProfileResponse,
    ProfileUpdateRequest,
    RegisterRequest,
    RegisterResponse,
    TokenResponse,
)

router = APIRouter()


def _password_matches(password: str, user: User) -> bool:
    try:
        return verify_password(password, user.hashed_password)
    except ValueError:  # longer than bcrypt allows, so it cannot be the stored password
        return False


@router.post("/auth/register", response_model=RegisterResponse, status_code=201)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> RegisterResponse:
    email_norm = payload.company_email.lower().strip()
    username_norm = payload.username.strip()

    if db.query(User).filter(User.email == email_norm).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    if db.query(User).filter(func.lower(User.username) == username_norm.lower()).first():
        raise HTTPException(status_code=409, detail="This username is already taken.")

    try:
        hashed_password = get_password_hash(payload.password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    user = User(
        email=email_norm,
        username=username_norm,
        hashed_password=hashed_password,
        full_name=payload.full_name.strip() if payload.full_name else None,
    )
    db.add(user)
    db.commit()

    return RegisterResponse(
        message="Registration successful. You can sign in now.",
        email=email_norm,
        username=username_norm,
    )


@router.post("/auth/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    identifier = payload.email_or_username.strip()
    if not identifier:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    ident_lower = identifier.lower()
    user = (
        db.query(User)
        .filter(
            or_(
                User.email == ident_lower,
                func.lower(User.username) == ident_lower,
            )
        )
        .first()
    )

    if not user or not _password_matches(payload.password, user):
        raise HTTPException(status_code=401, detail="Invalid email/username or password.")

    token = create_access_token(user.email)
    return TokenResponse(access_token=token)


@router.get("/auth/me", response_model=ProfileResponse)
def read_profile(user: User = Depends(get_current_user)) -> ProfileResponse:
    return ProfileResponse(
        email=user.email,
        username=user.username,
        full_name=user.full_name,
        is_demo=user.email == DEMO_EMAIL,
    )


@router.patch("/auth/me", response_model=ProfileResponse)
def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ProfileResponse:
    _reject_demo_changes(user)
    user.full_name = payload.full_name.strip() or None
    db.commit()
    return read_profile(user)


@router.post("/auth/change-password", status_code=204)
def change_password(
    payload: PasswordChangeRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    _reject_demo_changes(user)
    if not _password_matches(payload.current_password, user):
        raise HTTPException(status_code=400, detail="Current password is not correct.")
    try:
        user.hashed_password = get_password_hash(payload.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()


def _reject_demo_changes(user: User) -> None:
    if user.email == DEMO_EMAIL:
        raise HTTPException(status_code=403, detail="The shared demo account cannot be changed.")
