"""The materials an analysis can be of: the ones Yansys comes with (LIBRARY, which never change), and the team's cards,
which anyone who may use Yansys adds and changes; every version of a card is kept. Only admins delete one, and it's
only hidden, as analyses may name it.

A card's properties, in SI: its Young's modulus (Pa), Poisson's ratio, density (kg/m³), yield and ultimate strengths
(Pa), compressive yield and ultimate shear strengths (Pa), elongation at break (of its length: 0.12 is 12%),
coefficient of thermal expansion (1/K), conductivity (W/m/K), and specific heat (J/kg/K). Each is at 20 °C. What isn't
known is null: Yansys says so where it's needed, rather than taking it as zero.

A property may have a table too, of its values by temperature (K), and a source of its own. Between a table's rows it's
taken as a straight line; outside them it isn't known. Thermal expansion's are means from 20 °C to each temperature, as
handbooks give them.
"""

import json
from collections.abc import Sequence
from itertools import pairwise
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, Conflict, Forbidden, NotFound
from ..models import User
from .models import MaterialCard, MaterialRevision

MOST_CARDS = 1000
MOST_ROWS = 200  # in a table
ROOM = 293.15  # K: what a property's one value is at
AGREES = 0.01  # how far a table may be from that value there, of it


class BadMaterial(ApiError):
    status = 422
    code = "invalid_material"


Kelvin = Annotated[float, Field(gt=0, le=5000, allow_inf_nan=False)]


class Properties(BaseModel):
    model_config = ConfigDict(extra="forbid")

    youngs_modulus: float = Field(gt=0, le=2e12, allow_inf_nan=False)
    poissons_ratio: float = Field(ge=0, lt=0.5, allow_inf_nan=False)  # at 0.5 it can't be squeezed, nor solved
    density: float = Field(gt=0, le=30000, allow_inf_nan=False)
    yield_strength: float | None = Field(None, gt=0, le=1e11, allow_inf_nan=False)
    ultimate_strength: float | None = Field(None, gt=0, le=1e11, allow_inf_nan=False)
    compressive_yield_strength: float | None = Field(None, gt=0, le=1e11, allow_inf_nan=False)
    shear_strength: float | None = Field(None, gt=0, le=1e11, allow_inf_nan=False)
    elongation: float | None = Field(None, gt=0, le=10, allow_inf_nan=False)
    thermal_expansion: float | None = Field(None, ge=-1e-3, le=1e-3, allow_inf_nan=False)
    conductivity: float | None = Field(None, gt=0, le=1e4, allow_inf_nan=False)
    specific_heat: float | None = Field(None, gt=0, le=1e5, allow_inf_nan=False)
    tables: dict[str, Annotated[list[tuple[Kelvin, float]], Field(min_length=2, max_length=MOST_ROWS)]] = Field(
        default_factory=dict
    )
    sources: dict[str, Annotated[str, Field(max_length=500)]] = Field(default_factory=dict)


WORDS = {
    "youngs_modulus": "Young's modulus",
    "poissons_ratio": "Poisson's ratio",
    "density": "The density",
    "yield_strength": "The yield strength",
    "ultimate_strength": "The ultimate strength",
    "compressive_yield_strength": "The compressive yield strength",
    "shear_strength": "The shear strength",
    "elongation": "The elongation at break",
    "thermal_expansion": "The thermal expansion",
    "conductivity": "The conductivity",
    "specific_heat": "The specific heat",
}
CONSTANT = {"density"}  # a part is drawn at 20 °C, and its mass is the same at any temperature


def at(properties: dict[str, Any], key: str, kelvin: float) -> float | None:
    """A property at a temperature: its table's, on a line between rows, or its one value where it has no table. None is
    outside the table, where it isn't known."""
    rows = properties["tables"].get(key)
    if rows is None:
        return properties[key]
    for (low, below), (high, above) in pairwise(rows):
        if low <= kelvin <= high:
            return below + (above - below) * (kelvin - low) / (high - low)
    return None


def checked(properties: dict[str, Any]) -> dict[str, Any]:
    """A card's properties as they're kept, or BadMaterial says which is wrong, and why."""
    try:
        kept = Properties.model_validate(properties)
    except ValidationError as error:
        first = error.errors()[0]
        field = str(first["loc"][0]) if first["loc"] else ""
        if first["type"] == "missing":
            raise BadMaterial(f"{WORDS.get(field, field)} is missing: a solve needs it") from None
        raise BadMaterial(f"{WORDS.get(field, field)}: {first['msg']}") from None
    if kept.yield_strength and kept.ultimate_strength and kept.yield_strength > kept.ultimate_strength:
        raise BadMaterial("The yield strength is more than the ultimate strength")
    found = kept.model_dump(mode="json")
    for key in kept.sources:
        if key not in WORDS:
            raise BadMaterial(f"{key} isn't a property a source can be of")
    for key, rows in kept.tables.items():
        _check_table(found, key, rows)
    strengths = ("yield_strength", "ultimate_strength")
    both = [kept.tables[key] for key in strengths if key in kept.tables]
    for kelvin in sorted({row[0] for rows in both for row in rows}) if len(both) == 2 else ():
        yields, ultimate = (at(found, key, kelvin) for key in strengths)
        if yields and ultimate and yields > ultimate:
            raise BadMaterial(f"The yield strength is more than the ultimate strength at {_celsius(kelvin)}")
    return found


def _celsius(kelvin: float) -> str:
    return f"{kelvin - 273.15:.4g} °C"


def _check_table(properties: dict[str, Any], key: str, rows: list[tuple[float, float]]) -> None:
    if key not in WORDS or key in CONSTANT:
        raise BadMaterial(f"{WORDS.get(key, key)} can't have a table by temperature")
    word = f"{WORDS[key]}'s table"
    for (low, _), (high, _) in pairwise(rows):
        if high <= low:
            raise BadMaterial(f"{word} has to go up in temperature: {_celsius(high)} comes after {_celsius(low)}")
    base = {"youngs_modulus": 1.0, "poissons_ratio": 0.3, "density": 1.0}
    for kelvin, value in rows:
        try:
            Properties.model_validate({**base, key: value})
        except ValidationError as error:
            raise BadMaterial(f"{word}, at {_celsius(kelvin)}: {error.errors()[0]['msg']}") from None
    room = at(properties, key, ROOM)
    if room is None:
        return
    value = properties[key]
    if value is None or abs(value - room) > AGREES * abs(room):
        says = "nothing" if value is None else f"{value:.4g}"
        raise BadMaterial(f"{word} has {room:.4g} at 20 °C, and the card says {says}: make them agree")


# --- the library --------------------------------------------------------------------------------------------------

# The cards are in library.json: each property's value, its table by temperature, and where they're from: the handbook's
# table or figure and its page, or that nobody has checked it. docs/yansys.md, "Materials", says how they were read.
LIBRARY: tuple[dict[str, Any], ...] = tuple(json.loads(Path(__file__).with_name("library.json").read_text("utf-8")))


# --- the team's cards ---------------------------------------------------------------------------------------------


def cards(db: Session) -> Sequence[MaterialCard]:
    """Every card, by name; the deleted ones too, as an analysis may still name one (deleted_at says so)."""
    return db.scalars(select(MaterialCard).order_by(MaterialCard.name, MaterialCard.id)).all()


def card(db: Session, card_id: int) -> MaterialCard:
    found = db.get(MaterialCard, card_id, populate_existing=True)
    if found is None:
        raise NotFound(f"There's no material {card_id}")
    return found


def _check_name(db: Session, name: str, but: int | None = None) -> str:
    key = name.lower()
    taken = db.scalar(select(MaterialCard).where(MaterialCard.name_key == key))
    if taken is not None and taken.id != but:
        raise Conflict(
            f"There's a material called {taken.name} already: change it, or name yours apart", code="name_taken"
        )
    if any(one["name"].lower() == key for one in LIBRARY):
        raise Conflict(f"{name} is one Yansys comes with, which doesn't change: name yours apart", code="name_taken")
    return key


def _keep(db: Session, user: User, found: MaterialCard, note: str) -> None:
    """Write a card as it is now into its history."""
    db.add(
        MaterialRevision(
            material_id=found.id,
            number=found.revision,
            name=found.name,
            properties=found.properties,
            source=found.source,
            note=note,
            author=user,
            saved_at=found.updated_at,
        )
    )
    try:
        db.commit()
    except IntegrityError:  # another request took the name between the check and here
        db.rollback()
        raise Conflict("Someone just made a material with that name", code="name_taken") from None


def _check_admin(user: User, doing: str) -> None:
    """Cards are admins' to change: every analysis of one takes its new numbers."""
    if not user.is_admin:
        raise Forbidden(f"Only an admin can {doing} a material: ask one", code="admin_only")


def add(db: Session, user: User, *, name: str, properties: dict[str, Any], source: str) -> MaterialCard:
    _check_admin(user, "add")
    kept = checked(properties)
    key = _check_name(db, name)
    if len(db.scalars(select(MaterialCard.id)).all()) >= MOST_CARDS:
        raise Conflict(f"The team has {MOST_CARDS} materials, the most there can be", code="too_many")
    now = utcnow()
    new = MaterialCard(
        name=name,
        name_key=key,
        revision=1,
        properties=kept,
        source=source,
        creator=user,
        editor=user,
        created_at=now,
        updated_at=now,
    )
    db.add(new)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise Conflict("Someone just made a material with that name", code="name_taken") from None
    _keep(db, user, new, "")
    return new


def change(
    db: Session,
    user: User,
    card_id: int,
    revision: int,
    *,
    name: str | None,
    properties: dict[str, Any] | None,
    source: str | None,
    note: str,
) -> MaterialCard:
    """Change a card, if it's still at `revision`: every analysis of it takes the new properties, and says its results
    are from before."""
    _check_admin(user, "change")
    kept = checked(properties) if properties is not None else None
    # The UPDATE comes first, so changes to a card go one at a time (analyses._next_version has why).
    moved = db.execute(
        update(MaterialCard)
        .where(MaterialCard.id == card_id, MaterialCard.revision == revision, MaterialCard.deleted_at.is_(None))
        .values(revision=MaterialCard.revision + 1)
        .execution_options(synchronize_session=False)
    ).rowcount
    try:
        found = card(db, card_id)
        if not moved:
            if found.deleted_at is not None:
                raise Conflict(f"{found.name} is deleted", code="deleted")
            who = found.editor.display_name if found.editor else "Someone"
            raise Conflict(f"{who} changed {found.name} after you opened it: reload it first", code="changed")
        if name is not None and name != found.name:
            key = _check_name(db, name, but=found.id)
            found.name, found.name_key = name, key
    except ApiError:
        db.rollback()
        raise
    if kept is not None:
        found.properties = kept
    if source is not None:
        found.source = source
    found.updated_at = utcnow()
    found.editor = user
    _keep(db, user, found, note)
    return found


def remove(db: Session, user: User, card_id: int) -> MaterialCard:
    """Delete a card (admins): it's hidden from the list, and its name is free, but analyses of it still have it."""
    _check_admin(user, "delete")
    found = card(db, card_id)
    if found.deleted_at is None:
        found.deleted_at = utcnow()
        found.name_key = None
        db.commit()
    return found


def revisions(db: Session, card_id: int) -> Sequence[MaterialRevision]:
    """A card's versions, the latest first."""
    card(db, card_id)
    return db.scalars(
        select(MaterialRevision).where(MaterialRevision.material_id == card_id).order_by(MaterialRevision.number.desc())
    ).all()
