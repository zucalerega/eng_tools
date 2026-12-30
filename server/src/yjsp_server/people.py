"""Accounts as admins and their owners change them: inviting, approving, and disabling people, admin rights, the
whitelist and the emails on it, and your own name; the site's settings (the whitelist, and the oldest Vault client that
can change the vault); and who has been on when, how many each day, how hard the server is working, and how full its
disk is.

Vault's index carries people's names and what they may see, so a change here makes every Vault client sync everything
again (vault.people_changed), and it goes in Vault's activity log (vault.log), the site's only one.
"""

import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import auth, clients, disk, load, usage
from .config import Settings
from .errors import ApiError, Conflict, Forbidden, NotFound
from .models import SiteSettings, Token, User, UserStatus, WhitelistEmail
from .vault import vault

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def init(db: Session) -> None:
    """Create the site_settings row if it isn't there yet."""
    if db.get(SiteSettings, 1) is None:
        db.add(SiteSettings(id=1, whitelist=False))
        db.commit()


def _require_admin(user: User) -> None:
    if not user.is_admin:
        raise Forbidden("Only admins can do that", code="admin_only")


def list_users(db: Session, user: User) -> list[User]:
    """Admins see every account; everyone else sees active members (to grant access, say)."""
    stmt = select(User).order_by(User.name, User.email)
    if not user.is_admin:
        stmt = stmt.where(User.status == UserStatus.ACTIVE)
    return list(db.scalars(stmt))


def last_active(db: Session, viewer: User) -> dict[int, datetime]:
    """
    When each account last used the site, by user id: its last sign-in, or the last use of any of its sessions and
    clients (the web app, the add-in, the CLI). Only admins see when people were on; anyone else gets nothing.
    """
    if not viewer.is_admin:
        return {}
    found: dict[int, datetime] = {}
    uses = db.execute(select(Token.user_id, func.max(Token.last_used_at)).group_by(Token.user_id)).all()
    logins = db.execute(select(User.id, User.last_login_at)).all()
    for user_id, at in [*uses, *logins]:
        if at is not None and (user_id not in found or at > found[user_id]):
            found[user_id] = at
    return found


def last_sign_in(viewer: User, user: User) -> datetime | None:
    """When the account last signed in: admins see everyone's, as with when they were last on; others, their own."""
    return user.last_login_at if viewer.is_admin or viewer.id == user.id else None


def time_on_site(viewer: User, user: User) -> int | None:
    """How long the account has had the web app open, in seconds (auth.authenticate counts it). Only for admins."""
    return user.site_seconds if viewer.is_admin else None


def time_in_solidworks(viewer: User, user: User) -> int | None:
    """How long the account has worked in SolidWorks with the add-in, in seconds (auth.authenticate counts it). Only for
    admins."""
    return user.solidworks_seconds if viewer.is_admin else None


def invite_user(db: Session, admin: User, email: str, name: str = "") -> User:
    """Pre-approve an email: the account is active from its first sign-in."""
    _require_admin(admin)
    email = email.strip().lower()
    if not _EMAIL.match(email):
        raise ApiError(f"{email!r} isn't an email address", code="bad_email")
    vault.begin_write(db)
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise Conflict(f"{email} already has an account", code="exists")
    user = User(email=email, name=name.strip(), status=UserStatus.INVITED)
    db.add(user)
    vault.log(db, admin, "invite_user", email=email)
    db.commit()
    return user


def update_user(
    db: Session,
    admin: User,
    user_id: int,
    *,
    status: UserStatus | None = None,
    is_admin: bool | None = None,
    is_analyst: bool | None = None,
    name: str | None = None,
) -> User:
    """Approve or disable an account, make or unmake an admin or a FullFlow analyst (yourself too), fix a name."""
    _require_admin(admin)
    seq = vault.begin_write(db)
    user = db.get(User, user_id)
    if user is None:
        raise NotFound(f"User {user_id} not found")
    if user.id == admin.id and (status not in (None, UserStatus.ACTIVE) or is_admin is False):
        raise ApiError("You can't disable yourself or drop your own admin rights", code="self_lockout")
    changes: dict[str, Any] = {}
    if status is not None and status != user.status:
        if status not in (UserStatus.ACTIVE, UserStatus.DISABLED):
            raise ApiError("An account can be set active or disabled", code="bad_status")
        user.status = status
        changes["status"] = status.value
    if is_admin is not None and is_admin != user.is_admin:
        user.is_admin = is_admin
        changes["is_admin"] = is_admin
    if is_analyst is not None and is_analyst != user.is_analyst:
        user.is_analyst = is_analyst
        changes["is_analyst"] = is_analyst
    if name is not None and name.strip() != user.name:
        user.name = name.strip()
        changes["name"] = user.name
    if changes:
        vault.people_changed(db, seq)
        vault.log(db, admin, "update_user", email=user.email, **changes)
    db.commit()
    return user


def rename_self(db: Session, user: User, name: str) -> User:
    """Change your own name: how everyone sees you. (An admin fixes anyone's with update_user; signing in again keeps
    it, auth.sign_in.)"""
    name = name.strip()
    if not name:
        raise ApiError("A name can't be empty", code="bad_name")
    if len(name) > 200:
        raise ApiError("A name can be at most 200 characters", code="bad_name")
    seq = vault.begin_write(db)
    me = db.get_one(User, user.id)
    if name != me.name:
        me.name = name
        vault.people_changed(db, seq)  # names come with the vault's index
        vault.log(db, me, "update_user", email=me.email, name=name)
    db.commit()
    return me


def site_settings(db: Session, user: User) -> SiteSettings:
    """What admins decide for everyone: whether new people need an invite or approval to join (the whitelist), and the
    oldest Vault client that can change the vault."""
    _require_admin(user)
    return db.get_one(SiteSettings, 1)


def site_usage(db: Session, admin: User, *, days: int, timezone: str) -> usage.Usage:
    """How many people used the site each of the last days, and how long they had the web app open and worked in
    SolidWorks (admins)."""
    _require_admin(admin)
    return usage.daily(db, days, timezone)


def server_load(db: Session, admin: User, *, hours: int) -> load.Load:
    """How hard the server has worked these last hours: its CPU and memory, minute by minute (admins)."""
    _require_admin(admin)
    return load.recent(db, hours)


def disk_usage(db: Session, admin: User, settings: Settings, piper: disk.Stored | None = None) -> disk.DiskUsage:
    """How full the server's disk is, and how much of it Vault's files, Yorg's, Piper's, and the database take, measured
    now (admins: Admin > People)."""
    _require_admin(admin)
    return disk.measure(db, settings, piper)


def storage(db: Session, settings: Settings, piper: disk.Stored | None = None) -> disk.DiskUsage:
    """How full the server's disk is, and how much of it each app takes, for the site's home page: anyone signed in sees
    it (their route's ActiveUser), at most a minute old. What the database itself takes, and the backups, stay
    admins'."""
    return disk.recent(db, settings, piper)


def update_site_settings(
    db: Session,
    admin: User,
    *,
    whitelist: bool | None = None,
    min_client_version: str | None = None,
    offered: str | None = None,
) -> SiteSettings:
    """Turn the whitelist on or off, or set the oldest Vault client that can change the vault.

    Accounts that already exist keep their status either way. Off, anyone with one of the school's accounts joins at
    once (auth._sign_in), and anyone still waiting for approval from before would join by signing in again, so they're
    approved now.

    min_client_version is a version like "0.5.4", no newer than the installer offered now (offered, its version), or ""
    to take changes from any client again; None leaves it as it is (clients.oldest_allowed).
    """
    _require_admin(admin)
    oldest = None if min_client_version is None else clients.oldest_allowed(min_client_version, offered)
    seq = vault.begin_write(db)
    site = db.get_one(SiteSettings, 1)
    if min_client_version is not None and oldest != site.min_client_version:
        site.min_client_version = oldest
        vault.log(db, admin, "update_settings", min_client_version=oldest)
    if whitelist is not None and whitelist != site.whitelist:
        site.whitelist = whitelist
        vault.log(db, admin, "update_settings", whitelist=whitelist)
        waiting = [] if whitelist else list(db.scalars(select(User).where(User.status == UserStatus.PENDING)))
        for user in waiting:
            user.status = UserStatus.ACTIVE
            vault.log(db, admin, "update_user", email=user.email, status=user.status.value)
        if waiting:
            vault.people_changed(db, seq)
    db.commit()
    return site


def whitelist(db: Session, admin: User) -> list[tuple[WhitelistEmail, User | None]]:
    """The emails on the whitelist, in order, each with its account if it has one: the one that signed in as it, or
    else the one under that email, an invite say (admins)."""
    _require_admin(admin)
    users = list(db.scalars(select(User)))
    by_id, by_email = {u.id: u for u in users}, {u.email: u for u in users}
    entries = db.scalars(select(WhitelistEmail).order_by(WhitelistEmail.email))
    return [(e, by_id.get(e.user_id) if e.user_id else by_email.get(e.email)) for e in entries]


@dataclass
class WhitelistAdded:
    added: list[str]
    already: list[str]  # on the whitelist before
    # Left off: only the school's addresses make accounts. Named from when the school was always Georgia Tech; the
    # name's the API's.
    not_georgia_tech: list[str]


def add_to_whitelist(db: Session, settings: Settings, admin: User, emails: list[str]) -> WhitelistAdded:
    """Put emails on the whitelist (admins): one typed in, or a team roster's.

    Only the school's addresses go on (YJSP_SCHOOL_DOMAINS), since only its accounts make accounts (auth._sign_in): any
    other is left off and said so, rather than refusing the rest of a roster with it. Someone with another address can
    be invited instead.
    """
    _require_admin(admin)
    wanted: dict[str, None] = {}  # in the order given, once each
    other: dict[str, None] = {}
    for typed in emails:
        email = typed.strip().lower()
        if not _EMAIL.match(email):
            raise ApiError(f"{typed.strip()!r} isn't an email address", code="bad_email")
        (wanted if auth.school_address(settings, email) else other)[email] = None
    vault.begin_write(db)
    there = set(db.scalars(select(WhitelistEmail.email)))
    added = [email for email in wanted if email not in there]
    db.add_all(WhitelistEmail(email=email) for email in added)
    if added:
        vault.log(db, admin, "add_to_whitelist", emails=added)
    db.commit()
    return WhitelistAdded(added=added, already=[e for e in wanted if e in there], not_georgia_tech=list(other))


def remove_from_whitelist(db: Session, admin: User, entry_id: int) -> None:
    """Take an email off the whitelist (admins). An account it made stays as it is: disable it to keep them out."""
    _require_admin(admin)
    vault.begin_write(db)
    entry = db.get(WhitelistEmail, entry_id)
    if entry is None:
        raise NotFound(
            "That email isn't on the whitelist: someone may have just taken it off. Reload the page to see the list",
            code="not_on_whitelist",
        )
    db.delete(entry)
    vault.log(db, admin, "remove_from_whitelist", email=entry.email)
    db.commit()
