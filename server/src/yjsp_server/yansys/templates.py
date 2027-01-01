"""The slide template analysis reviews are made on: one for the team, which admins set. The web app makes it of a .pptx or a
.potx, taking out that file's slides and who wrote them (web/src/yansys/slides/template.ts), and makes each review's
slides itself; here it's kept, and checked to be what it says it is. It's never opened further than that."""

import io
import zipfile

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, Forbidden, NotFound
from ..models import User
from .models import SlideTemplate

MAX_BYTES = 20 << 20
NEEDED = {"[Content_Types].xml", "ppt/presentation.xml"}


class BadTemplate(ApiError):
    status = 422
    code = "invalid_template"


def current(db: Session) -> SlideTemplate | None:
    return db.scalar(select(SlideTemplate).order_by(SlideTemplate.id.desc()).limit(1))


def needed(db: Session) -> SlideTemplate:
    found = current(db)
    if found is None:
        raise NotFound("There's no slide template: an admin can set one, in an analysis's Make slides")
    return found


def _check(data: bytes) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as file:
            names = set(file.namelist())
    except (zipfile.BadZipFile, ValueError):
        names = set()
    if not names >= NEEDED:
        raise BadTemplate("That isn't a PowerPoint file: pick a .pptx, or a .potx")
    # The web app takes these out. A file that still has them has a review someone gave in it, or a macro.
    if any(name.startswith("ppt/slides/") or name.endswith("vbaProject.bin") for name in names):
        raise BadTemplate(
            "A slide template can't have slides or macros in it: set it from the web app, which removes them"
        )


def put(db: Session, user: User, name: str, data: bytes) -> SlideTemplate:
    """Set the team's template (admins), over the one there was."""
    _admin(user)
    _check(data)
    db.execute(delete(SlideTemplate))
    found = SlideTemplate(name=name, data=data, size=len(data), updated_at=utcnow(), editor=user)
    db.add(found)
    db.commit()
    return found


def remove(db: Session, user: User) -> None:
    """Go back to the plain slides (admins)."""
    _admin(user)
    db.execute(delete(SlideTemplate))
    db.commit()


def _admin(user: User) -> None:
    if not user.is_admin:
        raise Forbidden("Only an admin can change the slide template", code="admin_only")
