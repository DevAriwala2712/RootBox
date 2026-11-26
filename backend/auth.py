import hmac

import jwt
from fastapi import HTTPException


def unauthorized():
    return HTTPException(401, "A valid access token is required.", headers={"WWW-Authenticate": "Bearer"})


class StaticToken:
    """Single-user development authentication for a loopback API."""

    def __init__(self, token, owner="local:developer"):
        if len(token) < 32:
            raise ValueError("Use at least 32 characters for ROOTBOX_DEV_TOKEN.")
        self.token = token
        self.owner = owner

    def __call__(self, token):
        if not hmac.compare_digest(self.token.encode(), token.encode()):
            raise unauthorized()
        return self.owner


class CognitoToken:
    def __init__(self, issuer, client_id):
        self.issuer = issuer.rstrip("/")
        self.client_id = client_id
        self.keys = jwt.PyJWKClient(self.issuer + "/.well-known/jwks.json", timeout=5)

    def __call__(self, token):
        try:
            key = self.keys.get_signing_key_from_jwt(token).key
            claims = jwt.decode(
                token, key, algorithms=["RS256"], issuer=self.issuer,
                options={"verify_aud": False, "require": ["exp", "iss", "sub", "client_id", "token_use"]},
            )
        except jwt.PyJWTError as exc:
            raise unauthorized() from exc
        if claims["token_use"] != "access" or claims["client_id"] != self.client_id:
            raise unauthorized()
        return f"{self.issuer}:{claims['sub']}"
