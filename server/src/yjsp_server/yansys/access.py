"""Who may do what with an analysis.

Anyone on the team uses Yansys. An analysis says what its part is, where it's held and loaded, and how near it is to
breaking, so only people who can see the part in Vault see it: for anyone else it isn't there. Whoever made it changes
it, and so do the people they add to it, the leads of the part's folder in Vault, and admins; everyone else who sees it
can read it, solve it for themselves, and copy it.

What someone may do with a file is Vault's to say, so app.py hands Yansys a way to ask (PartRoles), as no app imports
another.
"""

from collections.abc import Callable, Iterable
from typing import Any

from sqlalchemy.orm import Session

from ..errors import Forbidden, NotFound
from ..models import User
from .models import Analysis

# Someone's role ("admin", "lead", "editor", or "viewer") on each of these Vault files they can see, by the file's id.
PartRoles = Callable[[Session, User, Iterable[int]], dict[int, str]]


def part_of(summary: dict[str, Any] | None) -> dict[str, Any] | None:
    """An analysis's part, from its summary."""
    return (summary or {}).get("part")


class Access:
    """What one person may do, for one request."""

    def __init__(self, db: Session, user: User, part_roles: PartRoles):
        self.db = db
        self.user = user
        self._ask = part_roles
        self._roles: dict[int, str | None] = {}

    def learn(self, files: Iterable[int]) -> None:
        """Ask Vault about these files at once, those it hasn't been asked about yet."""
        new = {file for file in files if file not in self._roles}
        if new:
            found = self._ask(self.db, self.user, new)
            self._roles.update((file, found.get(file)) for file in new)

    def role(self, file: int) -> str | None:
        self.learn([file])
        return self._roles[file]

    def sees_part(self, part: dict[str, Any] | None) -> bool:
        return self.user.is_admin or part is None or self.role(part["file"]) is not None

    def sees(self, found: Analysis) -> bool:
        return self.sees_part(part_of(found.summary))

    def may_share(self, found: Analysis) -> bool:
        """Say who else changes it: whoever made it, leads of its part's folder, and admins."""
        if self.user.is_admin:
            return True
        part = part_of(found.summary)
        return self.sees(found) and (
            found.created_by == self.user.id or (part is not None and self.role(part["file"]) in ("lead", "admin"))
        )

    def may_edit(self, found: Analysis) -> bool:
        return self.may_share(found) or (
            self.sees(found) and any(editor.user_id == self.user.id for editor in found.editors)
        )

    def may_delete(self, found: Analysis) -> bool:
        return self.user.is_admin or (self.sees(found) and found.created_by == self.user.id)

    def others_see_part(self, user: User, found: Analysis) -> bool:
        """Whether someone else can see its part."""
        return Access(self.db, user, self._ask).sees(found)

    def analysis(self, analysis_id: int) -> Analysis:
        """An analysis they can see; one they can't is as good as not there."""
        found = self.db.get(Analysis, analysis_id, populate_existing=True)
        if found is None or not self.sees(found):
            raise NotFound(f"There's no analysis {analysis_id}")
        return found

    def to_edit(self, analysis_id: int) -> Analysis:
        found = self.analysis(analysis_id)
        if not self.may_edit(found):
            maker = found.creator.display_name if found.creator else "whoever made it"
            raise Forbidden(
                f"Only {maker}, the people added to {found.name}, leads of its part's folder in Vault, and admins can "
                "change it: duplicate it to work on your own copy, or ask to be added",
                code="not_an_editor",
            )
        return found

    def to_share(self, analysis_id: int) -> Analysis:
        found = self.analysis(analysis_id)
        if not self.may_share(found):
            maker = found.creator.display_name if found.creator else "whoever made it"
            raise Forbidden(
                f"Only {maker}, leads of its part's folder in Vault, and admins can say who changes {found.name}",
                code="not_yours",
            )
        return found

    def to_delete(self, analysis_id: int) -> Analysis:
        found = self.analysis(analysis_id)
        if not self.may_delete(found):
            raise Forbidden(f"Only whoever made {found.name}, or an admin, can delete or restore it", code="not_yours")
        return found

    def check_part(self, part: dict[str, Any] | None) -> None:
        """A part someone puts an analysis on is one they can see."""
        if not self.sees_part(part):
            raise Forbidden(
                "The analysis's part isn't in Vault, or you can't see it there: pick another, or ask a lead of its "
                "folder for access",
                code="cant_see_part",
            )
