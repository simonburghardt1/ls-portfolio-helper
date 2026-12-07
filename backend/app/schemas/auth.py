from pydantic import BaseModel, EmailStr


class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str
    password: str


class LoginRequest(BaseModel):
    email: EmailStr
    password: str
    remember_me: bool = False


class GoogleLinkRequest(BaseModel):
    credential: str


class GoogleLoginRequest(BaseModel):
    credential: str           # the ID token Google's button hands to the browser
    remember_me: bool = True


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserResponse(BaseModel):
    id: int
    email: str
    full_name: str
    is_active: bool
    is_admin: bool = False
    google_linked: bool = False

    model_config = {"from_attributes": True}
