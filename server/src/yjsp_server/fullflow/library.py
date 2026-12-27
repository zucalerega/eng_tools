"""The gases, liquids, and materials a network's parts can be made of: FullFlow's own (its database, ThermoProp's, read
only), and the team's (Properties > User-defined), kept here. Anyone who may use FullFlow adds and changes the team's;
admins delete them.

Each kind has its properties, in SI:
- a gas: its ratio of specific heats (gamma) and molar mass (kg/kmol);
- a liquid: its density (kg/m³) and vapor pressure (Pa), as FullFlow's Custom liquid takes them, and, if it has one,
  its bulk modulus (Pa), for a network whose liquids compress (its density is then at one atmosphere);
- a material: its density (kg/m³), ultimate and yield strengths (Pa), and specific heat (J/kg/K) and conductivity
  (W/m/K), each a constant or rows of temperature (K) and value, as a CSV file gives them.

A network names what it's made of by reference: "liquid:Water", "gas:Helium", "material:Inconel 718" for FullFlow's,
"user:<id>" for the team's.
"""

import functools
from collections.abc import Sequence
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, ValidationError, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import utcnow
from ..errors import ApiError, Conflict, Forbidden, NotFound
from ..models import User
from ..simulation import catalog
from .models import LibraryEntry

Kind = Literal["gas", "liquid", "material"]
KINDS: tuple[str, ...] = ("gas", "liquid", "material")
MOST_ENTRIES = 1000  # of the team's, of every kind
MOST_ROWS = 500  # in a material property's rows
ROOM = 298.15  # K: where the database's materials are shown


# ThermoProp's specific heats that are wrong, and what stands in for them: rows of temperature (K) and J/kg/K, ramped
# between, with the end rows' held beyond them. Used wherever a material's properties are (material_at, database), and
# said where they're read: the database's list, and a run's assumptions.
CORRECTED: dict[str, dict[str, Any]] = {
    # ThermoProp 2.1.2 has 15 J/kg/K at 25 °C (and 1 below it): 60 times too little. NASA's Materials Data Handbook for
    # 7075 (1972, 9.23) gives 0.23 cal/g/°C at 100 °C. Colder, it takes 6061-T6's curve (NIST, 4 to 300 K), as the two
    # alloys are nearly all aluminum; hotter, the handbook's value holds, a little low.
    "Aluminum 7075": {
        "rows": [
            (4.0, 0.292),
            (10.0, 1.573),
            (20.0, 8.854),
            (30.0, 33.45),
            (40.0, 81.96),
            (50.0, 148.8),
            (60.0, 223.6),
            (80.0, 368.7),
            (100.0, 492.2),
            (120.0, 594.1),
            (150.0, 713.0),
            (200.0, 835.2),
            (250.0, 895.0),
            (300.0, 953.9),
            (373.15, 962.3),
        ],
        "said": "NASA's Materials Data Handbook for 7075 (962 J/kg·K at 100 °C, held above it) and, below 300 K, "
        "NIST's curve for aluminum 6061-T6",
    },
    # ThermoProp 2.1.2 has 297 J/kg/K at 25 °C, held at every colder temperature, and stays low to about 600 K. NIST's
    # curve for 304 (4 to 300 K, within 5%), then Argonne's ANL-75-55 (0.1122 + 3.222e-5 T cal/g/K, from 300 K to
    # melting); they meet within NIST's 5%, ramped between 250 and 300 K.
    "Stainless Steel 304": {
        "rows": [
            (4.0, 2.066),
            (10.0, 5.275),
            (20.0, 13.45),
            (30.0, 30.54),
            (40.0, 58.69),
            (50.0, 95.69),
            (60.0, 136.9),
            (80.0, 215.3),
            (100.0, 275.5),
            (120.0, 318.0),
            (150.0, 362.1),
            (200.0, 416.4),
            (250.0, 457.9),
            (300.0, 509.9),
            (1700.0, 698.6),
        ],
        "said": "NIST's curve for 304 (below 250 K) and Argonne's ANL-75-55 (above 300 K)",
    },
}


def corrected_specific_heat(name: str, temperature: float) -> float | None:
    """What stands in for ThermoProp's specific heat of one of its materials (J/kg/K); None: ThermoProp's stands."""
    found = CORRECTED.get(name)
    return None if found is None else _curve_at(found, temperature)


class BadEntry(ApiError):
    status = 422
    code = "invalid_library_entry"


Positive = Annotated[float, Field(gt=0, allow_inf_nan=False)]


class GasProperties(BaseModel):
    gamma: float = Field(gt=1.0, le=2.0, allow_inf_nan=False)
    molar_mass: float = Field(gt=0.0, le=1000.0, allow_inf_nan=False)  # kg/kmol (g/mol)


class LiquidProperties(BaseModel):
    density: float = Field(ge=1.0, le=30000.0, allow_inf_nan=False)
    vapor_pressure: float = Field(ge=0.0, le=1e8, allow_inf_nan=False)
    # How stiff it is (Pa): only a network whose liquids compress reads it, and needs it.
    bulk_modulus: float | None = Field(None, ge=1e6, le=1e12, allow_inf_nan=False)
    # How thick it is (Pa·s): only a network with lines of it reads it, for their friction, and needs it.
    viscosity: float | None = Field(None, ge=1e-7, le=1e4, allow_inf_nan=False)


class Curve(BaseModel):
    """A material's property: a constant (value), or rows of temperature (K) and value, as typed or from a CSV file
    (file names it), interpolated between."""

    value: float | None = Field(None, gt=0, allow_inf_nan=False)
    rows: list[tuple[Positive, Positive]] = Field(default_factory=list, max_length=MOST_ROWS)
    file: str = Field("", max_length=200)

    @model_validator(mode="after")
    def _one_of(self) -> "Curve":
        if (self.value is None) == (not self.rows):
            raise ValueError("give a value, or rows of temperature and value")
        temperatures = [row[0] for row in self.rows]
        if any(later <= earlier for earlier, later in zip(temperatures, temperatures[1:], strict=False)):
            raise ValueError("its temperatures have to go up, row by row")
        return self


class MaterialProperties(BaseModel):
    density: float = Field(gt=0.0, le=30000.0, allow_inf_nan=False)
    ultimate_strength: float = Field(ge=0.0, le=1e11, allow_inf_nan=False)
    yield_strength: float = Field(ge=0.0, le=1e11, allow_inf_nan=False)
    specific_heat: Curve
    conductivity: Curve


PROPERTIES: dict[str, type[BaseModel]] = {
    "gas": GasProperties,
    "liquid": LiquidProperties,
    "material": MaterialProperties,
}
_PROPERTY_WORDS = {
    "gamma": "Its gamma",
    "molar_mass": "Its molar mass",
    "density": "Its density",
    "vapor_pressure": "Its vapor pressure",
    "bulk_modulus": "Its bulk modulus",
    "viscosity": "Its viscosity",
    "ultimate_strength": "Its ultimate strength",
    "yield_strength": "Its yield strength",
    "specific_heat": "Its specific heat",
    "conductivity": "Its conductivity",
}


def checked(kind: str, properties: dict[str, Any]) -> dict[str, Any]:
    """An entry's properties as kept, or BadEntry says which is wrong and why."""
    try:
        return PROPERTIES[kind].model_validate(properties).model_dump()
    except ValidationError as error:
        first = error.errors()[0]
        field = str(first["loc"][0]) if first["loc"] else ""
        said = _PROPERTY_WORDS.get(field, "It")
        message = str(first["msg"]).removeprefix("Value error, ")
        raise BadEntry(f"{said}: {message}") from None


# --- FullFlow's own -----------------------------------------------------------------------------------------------


@functools.cache
def database() -> dict[str, list[dict[str, Any]]]:
    """FullFlow's own gases, liquids, and materials, with their properties (a material's at room temperature, None
    where it hasn't one), from ThermoProp. Read once: ThermoProp is imported only here, when it's first asked for."""
    from thermoprop import (  # noqa: PLC0415 (slow: only when it's wanted)
        IdealGas,
        Material,
        PropertyUnavailableError,
        list_materials,
    )

    gases = []
    for name in catalog.GASES:
        gas = IdealGas(name, "mass", pressure=catalog.ATMOSPHERE, temperature=ROOM)
        gases.append({"name": name, "gamma": float(gas.gamma), "molar_mass": float(gas.molar_mass) * 1000.0})
    liquids = [
        {"name": name, "label": label}
        for name, label in zip(catalog.LIQUIDS, catalog.LIQUID_LABELS, strict=True)
        if name != "Custom"
    ]

    def known(material: Any, attribute: str) -> float | None:  # not every material has every property
        try:
            return float(getattr(material, attribute))
        except PropertyUnavailableError:
            return None

    materials = []
    for name in list_materials():
        material = Material(name, temperature=ROOM)
        materials.append(
            {
                "name": name,
                "density": known(material, "density"),
                "ultimate_strength": known(material, "ultimate_strength"),
                "yield_strength": known(material, "yield_strength"),
                "specific_heat": corrected_specific_heat(name, ROOM) or known(material, "specific_heat"),
                "conductivity": known(material, "thermal_conductivity"),
                "corrected": CORRECTED[name]["said"] if name in CORRECTED else None,  # its specific heat, from where
            }
        )
    return {"gases": gases, "liquids": liquids, "materials": materials}


def _taken_by_database(kind: str, name: str) -> bool:
    key = name.casefold()
    if kind == "gas":
        return any(gas.casefold() == key for gas in catalog.GASES)
    if kind == "liquid":
        return any(
            key in (liquid.casefold(), label.casefold())
            for liquid, label in zip(catalog.LIQUIDS, catalog.LIQUID_LABELS, strict=True)
        )
    return False  # a material's: checked against ThermoProp's only when it's loaded (below)


# --- the team's ---------------------------------------------------------------------------------------------------


def entries(db: Session) -> Sequence[LibraryEntry]:
    """The team's, by kind and then name."""
    return db.scalars(select(LibraryEntry).order_by(LibraryEntry.kind, LibraryEntry.name_key)).all()


def entry(db: Session, entry_id: int) -> LibraryEntry:
    found = db.get(LibraryEntry, entry_id)
    if found is None:
        raise NotFound("That user-defined entry is gone: someone deleted it")
    return found


def _check_name(db: Session, kind: str, name: str, keep: int | None = None) -> None:
    if _taken_by_database(kind, name) or (
        kind == "material" and any(one["name"].casefold() == name.casefold() for one in database()["materials"])
    ):
        raise Conflict(
            f"FullFlow already has a {kind} called {name}: pick it in Properties, or name yours another way",
            code="library_name_taken",
        )
    clash = db.scalars(
        select(LibraryEntry).where(LibraryEntry.kind == kind, LibraryEntry.name_key == name.casefold())
    ).first()
    if clash is not None and clash.id != keep:
        raise Conflict(
            f"There's already a user-defined {kind} called {clash.name}: change that one, or pick another name",
            code="library_name_taken",
        )


def add(db: Session, user: User, kind: str, name: str, properties: dict[str, Any]) -> LibraryEntry:
    if kind not in KINDS:
        raise BadEntry("An entry is a gas, a liquid, or a material")
    kept = checked(kind, properties)
    _check_name(db, kind, name)
    if len(entries(db)) >= MOST_ENTRIES:
        raise BadEntry(f"There are already {MOST_ENTRIES} user-defined entries: delete some first")
    now = utcnow()
    made = LibraryEntry(
        kind=kind,
        name=name,
        name_key=name.casefold(),
        properties=kept,
        created_at=now,
        updated_at=now,
        creator=user,
        editor=user,
    )
    db.add(made)
    db.commit()
    return made


def change(db: Session, user: User, entry_id: int, name: str | None, properties: dict[str, Any] | None) -> LibraryEntry:
    found = entry(db, entry_id)
    if name is not None and name != found.name:
        _check_name(db, found.kind, name, keep=found.id)
        found.name, found.name_key = name, name.casefold()
    if properties is not None:
        found.properties = checked(found.kind, properties)
    found.updated_at = utcnow()
    found.editor = user
    db.commit()
    return found


def remove(db: Session, user: User, entry_id: int) -> None:
    """An entry, gone for good (admins'): networks that named it show it as missing, to pick another."""
    if not user.is_admin:
        raise Forbidden("Only admins delete user-defined entries", code="library_admins_delete")
    db.delete(entry(db, entry_id))
    db.commit()


# --- what a node is made of, as a run needs it --------------------------------------------------------------------


def liquid_density(fluid: str, pressure: float, temperature: float) -> float:
    """One of FullFlow's liquids' density (kg/m³) at a pressure (Pa) and temperature (K), from ThermoProp."""
    from thermoprop import Fluid, Propellant  # noqa: PLC0415 (slow: only when it's wanted)

    propellants = {"RP1": "RP-1"}  # as the script names them (simulation/script.py)
    if fluid in propellants:
        return float(Propellant(propellants[fluid], pressure=pressure, temperature=temperature).density)
    return float(Fluid(fluid, pressure=pressure, temperature=temperature).density)


def gas_density(gas: str, real: bool, pressure: float, temperature: float) -> float:
    """One of FullFlow's gases' density (kg/m³), real or ideal, at a pressure (Pa) and temperature (K)."""
    from thermoprop import Fluid, IdealGas  # noqa: PLC0415 (slow: only when it's wanted)

    if real:
        return float(Fluid(gas, pressure=pressure, temperature=temperature).density)
    return float(IdealGas(gas, "mass", pressure=pressure, temperature=temperature).density)


def boiling_densities(fluid: str, temperature: float) -> tuple[float, float]:
    """A liquid's density and its vapor's (kg/m³) where it boils, at a temperature (K). ValueError: it doesn't there."""
    from ..simulation.twophase import fluid_named  # noqa: PLC0415 (slow: only when it's wanted)

    pure = fluid_named(fluid)
    if not pure.freezes <= temperature < pure.critical_temperature:
        raise ValueError(f"{fluid} has no boiling point at {temperature:g} K")
    _, liquid, vapor = pure.saturated(temperature)
    return liquid[0], vapor[0]


def boiling_pressure(fluid: str, temperature: float) -> float | None:
    """The pressure (Pa) a fluid boils at, at a temperature (K); None: it doesn't there."""
    from ..simulation.twophase import fluid_named  # noqa: PLC0415 (slow: only when it's wanted)

    pure = fluid_named(fluid)
    return pure.saturated(temperature)[0] if pure.freezes <= temperature < pure.critical_temperature else None


def boiling_temperature(fluid: str, pressure: float) -> float | None:
    """The temperature (K) a fluid boils at, at a pressure (Pa); None: it doesn't, above its critical pressure."""
    from ..simulation.twophase import fluid_named  # noqa: PLC0415 (slow: only when it's wanted)

    return fluid_named(fluid).boils_at(pressure)


class NoProperty(Exception):
    """A material without a property a run needs: the message says which, and of what."""


def _curve_at(curve: dict[str, Any], temperature: float) -> float:
    """A user-defined material's property at a temperature: its constant, or its rows ramped between (the first row's
    below them, the last's above)."""
    if curve.get("value") is not None:
        return float(curve["value"])
    rows = [(float(row[0]), float(row[1])) for row in curve.get("rows", [])]
    if temperature <= rows[0][0]:
        return rows[0][1]
    for (t0, v0), (t1, v1) in zip(rows, rows[1:], strict=False):
        if temperature <= t1:
            return v0 + (v1 - v0) * (temperature - t0) / (t1 - t0)
    return rows[-1][1]


def material_at(ref: str, team: dict[str, dict[str, Any]], temperature: float) -> dict[str, Any]:
    """A material's name, and its density (kg/m³), specific heat (J/kg/K), and conductivity (W/m/K) at a temperature
    (K): FullFlow's from ThermoProp, the team's from what was typed. KeyError: it's gone; NoProperty: it hasn't one."""
    kind, _, what = ref.partition(":")
    if kind == "user":
        entry = team[ref]
        if entry["kind"] != "material":
            raise KeyError(ref)
        found = entry["properties"]
        return {
            "name": entry["name"],
            "density": float(found["density"]),
            "specific_heat": _curve_at(found["specific_heat"], temperature),
            "conductivity": _curve_at(found["conductivity"], temperature),
        }
    if kind != "material" or not any(one["name"] == what for one in database()["materials"]):
        raise KeyError(ref)
    from thermoprop import Material, PropertyUnavailableError  # noqa: PLC0415 (slow: only when it's wanted)

    material = Material(what, temperature=temperature)
    found: dict[str, Any] = {"name": what}
    for key, attribute in (
        ("density", "density"),
        ("specific_heat", "specific_heat"),
        ("conductivity", "thermal_conductivity"),
    ):
        if key == "specific_heat" and (instead := corrected_specific_heat(what, temperature)) is not None:
            found[key] = instead
            continue
        try:
            found[key] = float(getattr(material, attribute))
        except (PropertyUnavailableError, ValueError) as error:
            raise NoProperty(f"{what} has no {_PROPERTY_WORDS[key][4:]} at {temperature:g} K ({error})") from None
    return found


# Where a material's specific heat is read for a wall that's chilled down (K): closest where a metal's falls fastest.
CHILLED = (
    20,
    30,
    40,
    50,
    60,
    70,
    80,
    90,
    100,
    120,
    140,
    160,
    180,
    200,
    230,
    260,
    293.15,
    350,
    400,
    500,
    700,
    900,
    1200,
)


def specific_heats(ref: str, team: dict[str, dict[str, Any]]) -> list[tuple[float, float]] | None:
    """A material's specific heat (J/kg/K) at each of CHILLED (K), where it has one (None: it's the same at all of them)."""
    found = []
    for temperature in CHILLED:
        try:
            found.append((float(temperature), material_at(ref, team, float(temperature))["specific_heat"]))
        except NoProperty:
            continue
    return found if len({value for _, value in found}) > 1 else None


def team_entries(db: Session) -> dict[str, dict[str, Any]]:
    """The team's entries as a run reads them, by reference ("user:<id>"): each one's kind, name, and properties."""
    return {f"user:{one.id}": {"kind": one.kind, "name": one.name, "properties": one.properties} for one in entries(db)}
