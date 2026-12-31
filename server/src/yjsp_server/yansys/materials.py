"""The materials an analysis can be of: the ones Yansys comes with (LIBRARY, which never change), and the team's cards,
which anyone who may use Yansys adds and changes; every version of a card is kept. Only admins delete one, and it's
only hidden, as analyses may name it.

A card's properties, in SI: its Young's modulus (Pa), Poisson's ratio, density (kg/m³), yield and ultimate strengths
(Pa), elongation at break (of its length: 0.12 is 12%), coefficient of thermal expansion (1/K), and conductivity
(W/m/K). What isn't known is null: Yansys says so where it's needed, rather than taking it as zero.
"""

from collections.abc import Sequence
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, Conflict, Forbidden, NotFound
from ..models import User
from .models import MaterialCard, MaterialRevision

MOST_CARDS = 1000


class BadMaterial(ApiError):
    status = 422
    code = "invalid_material"


class Properties(BaseModel):
    model_config = ConfigDict(extra="forbid")

    youngs_modulus: float = Field(gt=0, le=2e12, allow_inf_nan=False)
    poissons_ratio: float = Field(ge=0, lt=0.5, allow_inf_nan=False)  # at 0.5 it can't be squeezed, nor solved
    density: float = Field(gt=0, le=30000, allow_inf_nan=False)
    yield_strength: float | None = Field(None, gt=0, le=1e11, allow_inf_nan=False)
    ultimate_strength: float | None = Field(None, gt=0, le=1e11, allow_inf_nan=False)
    elongation: float | None = Field(None, gt=0, le=10, allow_inf_nan=False)
    thermal_expansion: float | None = Field(None, ge=-1e-3, le=1e-3, allow_inf_nan=False)
    conductivity: float | None = Field(None, gt=0, le=1e4, allow_inf_nan=False)


WORDS = {
    "youngs_modulus": "Young's modulus",
    "poissons_ratio": "Poisson's ratio",
    "density": "The density",
    "yield_strength": "The yield strength",
    "ultimate_strength": "The ultimate strength",
    "elongation": "The elongation at break",
    "thermal_expansion": "The thermal expansion",
    "conductivity": "The conductivity",
}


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
    return kept.model_dump()


# --- the library --------------------------------------------------------------------------------------------------

_TYPICAL = (
    "Typical published values at room temperature, not design minimums. Before flight, check them against the "
    "material's certificate or MMPDS."
)


def _minimums(spec: str) -> str:
    return (
        f"Strengths and elongation: {spec}'s minimums at room temperature. The rest: typical published values. "
        "Before flight, check them against the material's certificate."
    )


# Name, E (GPa), Poisson's ratio, density (kg/m³), yield and ultimate (MPa), elongation (%), expansion (µm/m/K),
# conductivity (W/m/K).
_ROWS: tuple[tuple[str, str, float, float, float, float, float, float, float, float, str], ...] = (
    ("al-6061-t6", "Aluminum 6061-T6", 68.9, 0.33, 2700, 276, 310, 12, 23.6, 167, _TYPICAL),
    ("al-7075-t6", "Aluminum 7075-T6", 71.7, 0.33, 2810, 503, 572, 11, 23.4, 130, _TYPICAL),
    ("al-2024-t3", "Aluminum 2024-T3", 73.1, 0.33, 2780, 345, 483, 18, 23.2, 121, _TYPICAL),
    ("al-5052-h32", "Aluminum 5052-H32", 70.3, 0.33, 2680, 193, 228, 12, 23.8, 138, _TYPICAL),
    ("ss-304", "Stainless steel 304, annealed", 193, 0.29, 8000, 205, 515, 40, 17.3, 16.2, _minimums("ASTM A240")),
    ("ss-316", "Stainless steel 316, annealed", 193, 0.29, 8000, 205, 515, 40, 16.0, 16.3, _minimums("ASTM A240")),
    (
        "ss-17-4-h900",
        "Stainless steel 17-4 PH, H900",
        197,
        0.272,
        7800,
        1170,
        1310,
        10,
        10.8,
        17.8,
        _minimums("ASTM A564"),
    ),
    ("steel-4130-n", "Steel 4130, normalized", 205, 0.29, 7850, 435, 670, 25, 12.2, 42.7, _TYPICAL),
    ("steel-a36", "Steel A36", 200, 0.29, 7850, 250, 400, 20, 11.7, 51.9, _minimums("ASTM A36")),
    ("in-718", "Inconel 718, aged", 200, 0.294, 8190, 1034, 1276, 12, 13.0, 11.4, _minimums("AMS 5663")),
    ("ti-6al-4v", "Titanium 6Al-4V, annealed", 113.8, 0.342, 4430, 880, 950, 14, 8.6, 6.7, _TYPICAL),
    ("cu-c110", "Copper C110, annealed", 115, 0.31, 8940, 69, 220, 45, 17.0, 388, _TYPICAL),
    ("brass-360", "Brass 360, half hard", 97, 0.31, 8490, 310, 385, 25, 20.5, 115, _TYPICAL),
)
LIBRARY: tuple[dict[str, Any], ...] = tuple(
    {
        "key": key,
        "name": name,
        "properties": {
            "youngs_modulus": modulus * 1e9,
            "poissons_ratio": poisson,
            "density": float(density),
            "yield_strength": strength * 1e6,
            "ultimate_strength": ultimate * 1e6,
            "elongation": round(elongation / 100, 4),
            "thermal_expansion": round(expansion * 1e-6, 10),
            "conductivity": float(conductivity),
        },
        "source": source,
    }
    for key, name, modulus, poisson, density, strength, ultimate, elongation, expansion, conductivity, source in _ROWS
)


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


def add(db: Session, user: User, *, name: str, properties: dict[str, Any], source: str) -> MaterialCard:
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
    if not user.is_admin:
        raise Forbidden("Only an admin can delete a material", code="admin_only")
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
