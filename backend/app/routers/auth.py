from fastapi import APIRouter, Depends, HTTPException, status
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.config import settings
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import RegisterRequest, LoginRequest, GoogleLinkRequest, GoogleLoginRequest, TokenResponse, UserResponse
from app.services.auth import hash_password, verify_password, create_access_token, get_current_user

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(body: RegisterRequest, db: Session = Depends(get_db)):
    if db.query(User).filter(User.email == body.email).first():
        raise HTTPException(status_code=400, detail="Email already registered")

    user = User(
        email=body.email,
        full_name=body.full_name,
        hashed_password=hash_password(body.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return TokenResponse(access_token=create_access_token(user.id))


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == body.email).first()
    # Accounts created with Google have no password and can't sign in this way
    if not user or not user.hashed_password or not verify_password(body.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    return TokenResponse(access_token=create_access_token(user.id, remember_me=body.remember_me))


def _verified_google_claims(credential: str) -> dict:
    """The claims of a Google ID token after checking it against Google's keys and our Client ID."""
    if not settings.GOOGLE_CLIENT_ID:
        raise HTTPException(status_code=503, detail="Google sign-in isn't configured.")
    try:
        claims = google_id_token.verify_oauth2_token(credential, google_requests.Request(), settings.GOOGLE_CLIENT_ID)
    except ValueError:
        raise HTTPException(status_code=401, detail="Google sign-in failed.")
    if not claims.get("sub") or not claims.get("email") or not claims.get("email_verified"):
        raise HTTPException(status_code=401, detail="Google sign-in failed: the email isn't verified.")
    return claims


@router.post("/google", response_model=TokenResponse)
def google_login(body: GoogleLoginRequest, db: Session = Depends(get_db)):
    """Sign in (or sign up) with the ID token from Google's button. The account is found by its
    linked Google account first ("Connect Google account"), then by the verified email (so a
    password user with the same address can use either method; that links it). An unknown
    Google account gets a new account without a password."""
    claims = _verified_google_claims(body.credential)
    email = claims["email"].strip()

    user = db.query(User).filter(User.google_sub == claims["sub"]).first()
    if user is None:
        user = db.query(User).filter(func.lower(User.email) == email.lower()).first()
        if user is not None and user.google_sub is None:
            user.google_sub = claims["sub"]
            db.commit()
    if user is None:
        user = User(email=email, full_name=claims.get("name") or email.split("@")[0], hashed_password=None, google_sub=claims["sub"])
        db.add(user)
        db.commit()
        db.refresh(user)
    elif not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    return TokenResponse(access_token=create_access_token(user.id, remember_me=body.remember_me))


@router.post("/google/link", response_model=UserResponse)
def google_link(body: GoogleLinkRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Link a Google account to the signed-in account, so it can sign in with Google even when
    the Google address differs from the account's email."""
    claims = _verified_google_claims(body.credential)
    owner = db.query(User).filter(User.google_sub == claims["sub"]).first()
    if owner is not None and owner.id != current_user.id:
        raise HTTPException(status_code=409, detail="This Google account is already linked to another account.")
    current_user.google_sub = claims["sub"]
    db.commit()
    db.refresh(current_user)
    return current_user


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)):
    return current_user
