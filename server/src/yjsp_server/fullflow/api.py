"""FullFlow's API (/api/fullflow), for admins while the app is built: for now, only what the app's frame shows, the
version of the FullFlow package the server has."""

from importlib import metadata
from typing import Annotated

from fastapi import APIRouter, Depends

from ..api.deps import ActiveUser
from ..errors import Forbidden
from ..models import User

router = APIRouter(prefix="/api/fullflow", tags=["fullflow"])


def admin_user(user: ActiveUser) -> User:
    if not user.is_admin:
        raise Forbidden("FullFlow is for admins, while it's being built", code="fullflow_admins_only")
    return user


AdminUser = Annotated[User, Depends(admin_user)]


@router.get("/about")
def get_about(user: AdminUser) -> dict[str, str]:
    """The FullFlow package the server simulates with: its version, read without importing it (only a run's own
    process imports FullFlow)."""
    return {"fullflow": metadata.version("fullflow")}
