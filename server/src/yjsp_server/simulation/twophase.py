"""What a network's run needs where its fluids can be liquid, vapor, or both at once (Properties > Models, Two-phase
flow): custom FullFlow components, for any pure fluid ThermoProp has, with its properties from CoolProp, as ThermoProp's
are (and equal to them).

A node's unknowns are its fluid's density and temperature, not its pressure and temperature: those two say how much of
it is vapor, where a boiling fluid's pressure and temperature say nothing, and CoolProp's equations take them as they
are, with nothing to search for. A fluid is in equilibrium wherever it's held: its liquid and vapor at one temperature
and one pressure, moving as one.

- Held: what a boundary holds, at its pressure and temperature.
- Stored, and Kept: what a node inside the network holds, and the balance of its mass and energy.
- Drawn: what leaves a tank by its bottom (its liquid, while it has any) or its top (its vapor).
- Restriction: a valve, an orifice, or an injector, of a CdA. Its flow is the most an isentropic expansion from what's
  before it can carry down to the pressure past it (homogeneous equilibrium), which is a liquid's √(2ρΔP) where nothing
  boils, a real gas's flow where all of it is one, and chokes by itself; or Dyer's, which gives a boiling liquid part of
  the flow it would have if it had no time to boil.
- Passage: a line, with its fluid's inertia, friction, and speeding up as it boils.
- WallBoiling: the heat transfer coefficient of a wall a boiling fluid flows past, through every regime of a chilldown.

This file is part of yorg_models (library.py): it imports nothing of the server's.
"""

import contextlib
import functools
import math
from collections.abc import Iterator
from typing import Any

import CoolProp.CoolProp as CP
import numpy as np
from fullflow import Component, State, Transient
from scipy.optimize import minimize_scalar

from .components import tube_friction, tube_reynolds

__all__ = [
    "Carried",
    "Drawn",
    "Freezing",
    "Held",
    "Kept",
    "Passage",
    "Pinned",
    "Restriction",
    "Stepping",
    "Stored",
    "WallBoiling",
    "boiling_at",
    "brisk",
    "fluid_named",
    "fluid_property",
    "heat_capacity",
]

EASE = 500.0  # Pa: within this pressure drop of none, a restriction's flow turns linear (library.eased)
UNIT = 0.01  # a node's unknown density is counted in this share of its critical density from where it starts, so that
# the solver's steps to find a slope stay on one side of where it boils: a liquid is that stiff
LEAST = 0.01  # a tank with less than this share of its volume of what it's asked for (liquid or vapor) gives a mix
CLOSE = 0.98  # of its critical pressure: the most a tank's liquid's surface is read at (Layered)
GONE = 0.002  # a tank with less than this share of its volume of liquid, or of gas over it, has run out of it (Emptied)
GRAVITY = 9.80665
OVERSPEED = 50.0  # how hard a line resists flow past its choked flow, in dynamic heads for each multiple of it over
TRICKLE = 1e-6  # kg/s: what holds a node nothing flows through at its temperature, in a steady solution
COLDEST = 1.002  # a run stops this near (as a share) above the temperature its fluid freezes at
LAMINAR = 3.66  # the Nusselt number of laminar flow in a tube
DRYING = 0.8  # past this quality a wall dries out: what boils it goes over to what vapor alone would, at 1

Side = tuple[float, float, float, float]  # a saturated liquid's or vapor's density, enthalpy, energy, and entropy


class Pure:
    """A pure fluid, by its density and temperature: CoolProp's equations of state, and what follows from them."""

    def __init__(self, name: str):
        self.name = name
        self._state = CP.AbstractState("HEOS", name)
        self.critical_temperature = float(self._state.T_critical())
        self.critical_pressure = float(self._state.p_critical())
        self.critical_density = float(self._state.rhomass_critical())
        self.freezes = float(self._state.Ttriple())
        self.molar_mass = float(self._state.molar_mass())  # kg/mol
        self.at = functools.lru_cache(maxsize=8192)(self._at)
        self.saturated = functools.lru_cache(maxsize=8192)(self._saturated)
        self.choked = functools.lru_cache(maxsize=2048)(self._choked)
        self.leaves_range = functools.lru_cache(maxsize=2048)(self._leaves_range)
        self.softness = functools.lru_cache(maxsize=2048)(self._softness)
        self.sides = functools.lru_cache(maxsize=2048)(self._sides)

    # --- states ----------------------------------------------------------------------------------------------------

    def _saturated(self, temperature: float) -> tuple[float, Side, Side]:
        """Where it boils at a temperature (below its critical one): the pressure, and its liquid and vapor there."""
        state = self._state
        state.update(CP.QT_INPUTS, 0.0, temperature)
        pressure = state.p()
        liquid = (state.rhomass(), state.hmass(), state.umass(), state.smass())
        state.update(CP.QT_INPUTS, 1.0, temperature)
        return pressure, liquid, (state.rhomass(), state.hmass(), state.umass(), state.smass())

    def _at(self, density: float, temperature: float) -> tuple[float, float, float, float, float]:
        """Its pressure, enthalpy, internal energy, entropy, and quality (the share of its mass that's vapor: 0 for all
        liquid, 1 for all gas, and for anything above its critical temperature). ValueError where it would freeze, for
        the solver to try nearer."""
        if not (density > 0.0 and temperature >= self.freezes):
            raise ValueError(f"{self.name} has no fluid state at {density:g} kg/m³ and {temperature:g} K")
        quality = 1.0
        if temperature < self.critical_temperature:
            pressure, liquid, vapor = self.saturated(temperature)
            if vapor[0] < density < liquid[0]:
                x = (1.0 / density - 1.0 / liquid[0]) / (1.0 / vapor[0] - 1.0 / liquid[0])
                enthalpy, energy, entropy = (liquid[i] + x * (vapor[i] - liquid[i]) for i in (1, 2, 3))
                return pressure, enthalpy, energy, entropy, x
            quality = 0.0 if density >= liquid[0] else 1.0
        state = self._state
        state.update(CP.DmassT_INPUTS, density, temperature)
        return state.p(), state.hmass(), state.umass(), state.smass(), quality

    def _softness(self, temperature: float) -> tuple[float, float]:
        """How its liquid's density changes where it boils at a temperature: with its pressure (1/Pa), and with its
        temperature (1/K)."""
        self._state.update(CP.DmassT_INPUTS, self.saturated(temperature)[1][0] * (1.0 + 1e-6), temperature)
        return self._state.isothermal_compressibility(), self._state.isobaric_expansion_coefficient()

    def density_at(self, pressure: float, temperature: float, liquid: bool = False) -> float:
        """Its density at a pressure and a temperature; right where it boils, its liquid's or its vapor's."""
        if temperature < self.critical_temperature:
            boils, below, above = self.saturated(max(temperature, self.freezes))
            if abs(pressure - boils) <= 1e-6 * boils:
                return below[0] if liquid else above[0]
        self._state.update(CP.PT_INPUTS, pressure, temperature)
        return float(self._state.rhomass())

    def boils_at(self, pressure: float) -> float | None:
        """The temperature it boils at, at a pressure (None: above its critical pressure, it doesn't)."""
        if pressure >= self.critical_pressure * (1.0 - 1e-9):
            return None
        self._state.update(CP.PQ_INPUTS, pressure, 0.0)
        return float(self._state.T())

    # --- expanding without heat ----------------------------------------------------------------------------------------

    def _expanded(self, density: float, entropy: float, start: float, near: float | None = None) -> float:
        """The temperature, at or below start (and near one, where that's known), where it has an entropy at a density (as cold as it gets before it
        freezes, if that's not cold enough). Entropy rises with temperature at a density, boiling or not."""
        low, high = self.freezes, start
        over = self.at(density, high)[3] - entropy
        if over <= 0.0:
            return high
        enough = 1e-12 * max(abs(entropy), 1.0)
        before, was = high, over
        here = near if near is not None and low < near < high else max(low, high * (1.0 - 1e-3))
        for _ in range(80):
            over = self.at(density, here)[3] - entropy
            if over > 0.0:
                high = min(high, here)
            else:
                low = max(low, here)
            if abs(over) <= enough or high - low <= 1e-13 * high:
                break
            slope = over - was
            guess = here - over * (here - before) / slope if slope else 0.5 * (low + high)
            if not low < guess < high:
                guess = 0.5 * (low + high)
            before, was, here = here, over, guess
        return here

    def _leaves_range(self, entropy: float, start: float) -> tuple[float, float, float, float]:
        """Where an expansion at an entropy, from a density, gets as cold as it freezes: its density, pressure, and
        enthalpy there, and how its pressure goes on falling with its density (the exponent n of a power of it)."""
        cold = self.freezes * (1.0 + 1e-9)
        low, high = math.log(start) - 25.0, math.log(start)
        for _ in range(60):
            middle = 0.5 * (low + high)
            low, high = (middle, high) if self.at(math.exp(middle), cold)[3] > entropy else (low, middle)
        density = math.exp(0.5 * (low + high))
        pressure, enthalpy, _, _, _ = self.at(density, cold)
        denser = density * 1.01
        warmer = self._expanded(denser, entropy, cold * 1.05)
        slope = math.log(self.at(denser, warmer)[0] / pressure) / math.log(1.01)
        return density, pressure, enthalpy, min(max(slope, 1.01), 3.0)

    def _isentrope(
        self, density: float, entropy: float, start: float, from_density: float, near: float | None = None
    ) -> tuple[float, float, float | None]:
        """The pressure, enthalpy, and temperature (None: colder than it has) where a state (its temperature, start, and density) has expanded to a density at its
        entropy. Colder than it freezes, it goes on as it was going: carbon dioxide vented to the atmosphere snows, and
        its flow chokes all the same."""
        cold = self.freezes * (1.0 + 1e-9)
        if self.at(density, cold)[3] > entropy:
            edge, pressure, enthalpy, n = self.leaves_range(entropy, from_density)
            if density < edge:
                ratio = density / edge
                worked = n / (n - 1.0) * pressure / edge * (1.0 - ratio ** (n - 1.0))
                return pressure * ratio**n, enthalpy - worked, None
        there = self._expanded(density, entropy, start, near)
        found = self.at(density, there)
        return found[0], found[1], there

    def _starts_boiling(self, entropy: float, start: float) -> float | None:
        """The temperature, below start, where a liquid expanding at an entropy starts to boil (None: it doesn't)."""
        low, high = self.freezes, min(start, self.critical_temperature * (1.0 - 1e-9))

        def over(temperature: float) -> float:
            return self.saturated(temperature)[1][3] - entropy

        before, here = low, high
        was, now = over(low), over(high)
        if now < 0.0 or was > 0.0:
            return None
        for _ in range(100):
            guess = here - now * (here - before) / (now - was) if now != was else 0.5 * (low + high)
            if not low < guess < high:
                guess = 0.5 * (low + high)
            before, was, here, now = here, now, guess, over(guess)
            if now > 0.0:
                high = here
            else:
                low = here
            if abs(now) <= 1e-13 * abs(entropy) or high - low <= 1e-14 * high:
                break
        return here

    def _choked(self, density: float, temperature: float) -> tuple[float, float, float]:
        """The most flow (kg/s·m²) an isentropic expansion from a state can carry, and the pressure and density where it
        carries it. A liquid's is often right where it starts to boil: past there its density falls faster than it
        speeds up."""
        _, enthalpy, _, entropy, quality = self.at(density, temperature)

        warm = temperature  # each place's, to look for the next one's from

        def flux(log_density: float) -> tuple[float, float, float]:
            nonlocal warm
            here = math.exp(log_density)
            found = self._isentrope(here, entropy, temperature, density, warm)
            warm = found[2] or warm
            return here * math.sqrt(max(2.0 * (enthalpy - found[1]), 0.0)), found[0], here

        high = math.log(density)
        corner = None
        if quality <= 0.0 or temperature >= self.critical_temperature:
            boils = self._starts_boiling(entropy, temperature)
            if boils is not None:
                pressure, liquid, _ = self.saturated(boils)
                if liquid[0] <= density:
                    speed = math.sqrt(max(2.0 * (enthalpy - liquid[1]), 0.0))
                    corner = (liquid[0] * speed, pressure, liquid[0])
                    high = math.log(liquid[0])
                    if flux(high - 1e-4)[0] < corner[0]:
                        return corner  # already faster there than its mix's sound: past it, it only carries less
        found = minimize_scalar(
            lambda here: -flux(here)[0], bounds=(high - 6.0, high), method="bounded", options={"xatol": 1e-6}
        )
        best = flux(float(found.x))
        return corner if corner is not None and corner[0] >= best[0] else best

    def flux(self, density: float, temperature: float, downstream: float, model: str = "equilibrium") -> float:
        """The flow (kg/s·m²) through a restriction with no losses, from a state to a lower pressure. "equilibrium":
        what an isentropic expansion that boils as it goes carries, choked where that's the most it can. "dyer":
        Dyer's mix of that with the flow of a liquid that hasn't time to boil, √(2ρΔP), by how long it takes to bubble
        beside how long it takes to pass (κ = √(ΔP/(Pv − P2))); it goes over to the first as what comes in is more vapor,
        and close to its critical point, where a liquid and its vapor are one."""
        pressure, enthalpy, _, entropy, quality = self.at(density, temperature)
        drop = pressure - downstream
        if drop <= 0.0:
            return 0.0
        most, choked_at, thinnest = self.choked(density, temperature)
        if downstream <= choked_at:
            carried = most
        else:
            low, high = math.log(thinnest), math.log(density)
            before, was, here, now = low, choked_at - downstream, high, drop
            found = 0.0
            for tries in range(80):
                guess = here - now * (here - before) / (now - was) if now != was else 0.5 * (low + high)
                if not low < guess < high or tries % 6 == 5:
                    guess = 0.5 * (low + high)
                before, was, here = here, now, guess
                past = math.exp(guess)
                state = self._isentrope(past, entropy, temperature, density)
                now, found = state[0] - downstream, state[1]
                if now > 0.0:
                    high = here
                else:
                    low = here
                if abs(now) <= 1e-9 * drop or high - low <= 1e-15 * abs(high):
                    break
            past = math.exp(here)
            if drop < 0.01 * pressure and (quality <= 0.0 or quality >= 1.0):  # by its density: enthalpies this close
                carried = past * math.sqrt(drop * (1.0 / density + 1.0 / past))  # take each other's digits away
            else:
                carried = past * math.sqrt(max(2.0 * (enthalpy - found), 0.0))
        if model != "dyer" or temperature >= self.critical_temperature:
            return carried
        boils, liquid, vapor = self.saturated(temperature)
        share = (1.0 - quality) * min(1.0, (1.0 - vapor[0] / liquid[0]) / 0.3)
        if boils > downstream:
            ratio = math.sqrt(drop / (boils - downstream))
            share *= ratio / (1.0 + ratio)
        return carried + share * (math.sqrt(2.0 * density * drop) - carried)

    # --- what heat transfer reads ----------------------------------------------------------------------------------

    def transport(self, density: float, temperature: float, liquid: bool) -> tuple[float, float]:
        """Its viscosity (Pa·s) and conductivity (W/m·K), all liquid or all gas."""
        if self.name == "NitrousOxide":  # which CoolProp has neither of
            return _nitrous(temperature, liquid)
        self._state.update(CP.DmassT_INPUTS, density, temperature)
        return self._state.viscosity(), self._state.conductivity()

    def _sides(self, temperature: float) -> dict[str, float]:
        """What boiling reads of its liquid and its vapor (l and v) at the temperature it boils at."""
        pressure, liquid, vapor = self.saturated(temperature)
        found = {"p": pressure, "rho_l": liquid[0], "rho_v": vapor[0], "latent": vapor[1] - liquid[1]}
        for side, quality, density in (("l", 0.0, liquid[0]), ("v", 1.0, vapor[0])):
            self._state.update(CP.QT_INPUTS, quality, temperature)
            found[f"cp_{side}"] = self._state.cpmass()
            if side == "l":
                found["sigma"] = self._state.surface_tension()
            single = density * (1.0 + 1e-7 if side == "l" else 1.0 - 1e-7)
            found[f"mu_{side}"], found[f"k_{side}"] = self.transport(single, temperature, side == "l")
        return found

    def sound(self, density: float, temperature: float) -> float:
        """How fast a pressure wave travels in it, all liquid or all gas, m/s."""
        self._state.update(CP.DmassT_INPUTS, density, temperature)
        return self._state.speed_sound()

    def cp(self, density: float, temperature: float) -> float:
        self._state.update(CP.DmassT_INPUTS, density, temperature)
        return self._state.cpmass()


def _nitrous(temperature: float, liquid: bool) -> tuple[float, float]:
    """Nitrous oxide's viscosity and conductivity along its boiling line, from ESDU 91022's fits, as CoolProp has none.
    They're taken at a temperature alone: pressure moves a liquid's by a few percent."""
    reduced = min(max(temperature, 182.33), 309.0) / 309.57
    if liquid:
        theta = (309.57 - 5.24) / (reduced * 309.57 - 5.24) - 1.0
        viscosity = 0.0293423e-3 * math.exp(1.6089 * theta ** (1 / 3) + 2.0439 * theta ** (4 / 3))
        left = 1.0 - reduced
        conductivity = 72.35e-3 * (1.0 + 1.5 * left ** (1 / 3) - 3.5 * left ** (2 / 3) + 4.5 * left)
        return viscosity, conductivity
    theta = 1.0 / reduced - 1.0
    viscosity = 1e-6 * math.exp(3.3281 - 1.18237 * theta ** (1 / 3) - 0.055155 * theta ** (4 / 3))
    left = 1.0 - min(reduced, 0.97)
    conductivity = 1e-3 * math.exp(
        -7.08870 - 0.276962 * left ** (-2 / 3) + 2.88672 * left ** (-1 / 3) + 16.6116 * left ** (1 / 3)
        - 11.8221 * left ** (2 / 3)
    )  # fmt: skip
    if temperature > 309.0:  # a gas well above it: as a dilute gas's grow with temperature
        growth = (temperature / 309.0) ** 0.8
        return viscosity * growth, conductivity * growth
    return viscosity, conductivity


@functools.lru_cache(maxsize=16)
def fluid_named(name: str) -> Pure:
    return Pure(name)


def fluid_property(name: str, density: np.ndarray, temperature: np.ndarray, what: str) -> np.ndarray:
    """A property of what nodes held, worked out after a run from their densities and temperatures: "vapor_pressure"
    (NaN above the critical temperature), "void" (the share of the volume that's vapor), "liquid_density" and
    "vapor_density" (each phase's, where it boils), or "viscosity" (boiling, its liquid's and vapor's by quality, as
    McAdams mixes them)."""
    fluid = fluid_named(name)

    def one(rho: float, t: float) -> float:
        if what == "viscosity":
            return _mixed(fluid, rho, t)[1]
        quality = fluid.at(rho, t)[4]
        if t >= fluid.critical_temperature:
            return {"void": 1.0, "vapor_density": rho}.get(what, math.nan)
        pressure, liquid, vapor = fluid.saturated(t)
        if what == "vapor_pressure":
            return pressure
        if what == "void":
            return quality * rho / vapor[0] if 0.0 < quality < 1.0 else quality
        if what == "liquid_density":
            return max(rho, liquid[0]) if quality < 1.0 else math.nan
        return min(rho, vapor[0]) if quality > 0.0 else math.nan

    found = np.full(len(density), np.nan)
    for index, (rho, t) in enumerate(zip(density, temperature, strict=True)):
        if math.isfinite(rho) and math.isfinite(t):
            try:
                found[index] = one(float(rho), float(t))
            except ValueError:  # out of the fluid's range
                continue
    return found


def _mixed(fluid: Pure, density: float, temperature: float) -> tuple[float, float, float]:
    """The specific heat, viscosity, and conductivity of a node's fluid: boiling, its liquid's and vapor's by quality."""
    quality = fluid.at(density, temperature)[4]
    if 0.0 < quality < 1.0:
        of = fluid.sides(temperature)
        return (
            quality * of["cp_v"] + (1.0 - quality) * of["cp_l"],
            1.0 / (quality / of["mu_v"] + (1.0 - quality) / of["mu_l"]),
            quality * of["k_v"] + (1.0 - quality) * of["k_l"],
        )
    viscosity, conductivity = fluid.transport(density, temperature, quality <= 0.0)
    return fluid.cp(density, temperature), viscosity, conductivity


class _OfFluid(Component):
    """A component of a fluid (_fluid), which FullFlow, keeping where a run was to go back to, leaves alone: it's CoolProp,
    and what's been read of it so far."""

    _checkpoint_static = frozenset({"_fluid"})


# --- what nodes hold ---------------------------------------------------------------------------------------------------


class Held(_OfFluid):
    """What a boundary holds: a fluid at a pressure and a temperature, each constant or over time. liquid: which it is
    right where it boils, where pressure and temperature don't say. always: which it is, whatever its pressure (a tank's
    liquid under an ullage it isn't mixed with, or that ullage's gas): past where it boils, as it is there."""

    def __init__(
        self,
        name,
        network,
        fluid,
        pressure,
        temperature,
        liquid=False,
        always=False,
        density=None,
        enthalpy=None,
        quality=None,
    ):
        self._fluid, self._liquid, self._always = fluid_named(fluid), bool(liquid), bool(always)
        self.setup()

    @property
    def called(self) -> str:
        return self._fluid.name

    def evaluate_states(self):
        pressure, temperature = self.pressure.value, self.temperature.value
        if self._always and temperature < self._fluid.critical_temperature:
            boils = self._fluid.saturated(temperature)[0]
            pressure = max(pressure, boils) if self._liquid else min(pressure, boils)
        self.density.value = density = self._fluid.density_at(pressure, temperature, self._liquid)
        _, self.enthalpy.value, _, _, self.quality.value = self._fluid.at(density, temperature)


def boiling_at(fluid: str, pressure: State) -> State:
    """The temperature a fluid boils at, K, at a pressure: a tank's of its own liquid and vapor, whose pressure is what
    was measured (its critical temperature, past its critical pressure)."""
    pure = fluid_named(fluid)

    def value() -> float:
        found = pure.boils_at(pressure.value)
        return pure.critical_temperature if found is None else found

    return State(value()).derive_from(value)


class Stored(_OfFluid):
    """What a node inside the network holds: a volume of a fluid, by its density and temperature (Kept solves for
    them, the density as unknown: how far it is from where it starts, in UNIT of the critical one). It starts at a
    pressure and a temperature; or, with some of its volume liquid and the rest vapor (liquid_share), at its boiling
    pressure at that temperature."""

    def __init__(
        self,
        name,
        network,
        fluid,
        volume,
        starts_at,
        temperature,
        liquid_share=None,
        liquid=False,
        unknown=None,
        density=None,
        pressure=None,
        enthalpy=None,
        quality=None,
        mass=None,
        energy=None,
    ):
        self._fluid, self._liquid, self._share = fluid_named(fluid), bool(liquid), liquid_share
        self._unit = UNIT * self._fluid.critical_density
        self.setup()
        self.start(float(starts_at), float(self.temperature.value))

    def start(self, pressure: float, temperature: float, stays: bool = False) -> None:
        """Start it at a pressure and a temperature (its unknown counted from there). stays: a liquid's first guess, for a
        steady solution: liquid at least at its boiling pressure."""
        fluid = self._fluid
        if stays and self._liquid and temperature < fluid.critical_temperature:
            pressure = max(pressure, fluid.saturated(temperature)[0] * 1.001)
        if self._share is not None and temperature < fluid.critical_temperature:
            _, liquid, vapor = fluid.saturated(temperature)
            self._from = self._share * liquid[0] + (1.0 - self._share) * vapor[0]
        else:
            self._from = fluid.density_at(pressure, temperature, self._liquid)
        self.unknown.value, self.temperature.value = 0.0, temperature
        self.evaluate_states()

    def rebase(self) -> None:
        """Count its unknown from where it is now."""
        self._from, self.unknown.value = float(self.density.value), 0.0

    @property
    def pure(self) -> Pure:
        return self._fluid

    def evaluate_states(self):
        self.density.value = density = self._from + self._unit * self.unknown.value
        self.pressure.value, self.enthalpy.value, energy, _, self.quality.value = self._fluid.at(
            density, self.temperature.value
        )
        self.mass.value = mass = density * self.volume.value
        self.energy.value = mass * energy


class Kept(Component):
    """The balance of what a node holds (stored): its mass, and its energy. lines: each one's flow, 1.0 if it flows in
    or -1.0 if it flows out, the enthalpy at its other end, and the enthalpy it draws from here; heat: what heat comes
    in, W. In a steady solution (settling) with next to nothing flowing, any temperature would do: it's where it
    starts, as if a trickle of it flowed in."""

    def __init__(self, name, network, stored, lines, heat=0.0, steady=False):
        self._stored, self._lines = stored, lines
        self._toward = float(stored.temperature.value) if steady else None
        self._heats = True
        self.setup()

    def settling(self, toward: float | None, heats: bool = True) -> None:
        """Hold it steady, from a temperature (toward; None: let it change over time); and whether heat comes in."""
        self._toward, self._heats = toward, heats

    @property
    def settles_from(self) -> float | None:
        """The temperature it's held steady from (settling), if it is."""
        return self._toward

    @property
    def holds(self) -> Stored:
        return self._stored

    @property
    def flows(self) -> list:
        return [flow for flow, _, _, _ in self._lines]

    def evaluate_states(self):
        gained, energy = 0.0, self.heat.value if self._heats else 0.0
        for flow, sign, there, here in self._lines:
            into = sign * flow.value
            if into != 0.0:
                gained += into
                energy += into * (there if into > 0.0 else here).value
        if self._toward is not None:
            energy += TRICKLE * 1000.0 * (self._toward - self._stored.temperature.value)  # at 1 kJ/kg·K
        self.mass_rate, self.energy_rate = gained, energy

    @property
    def dynamics(self):
        held = self._stored
        return [
            (held.unknown, held.mass, self.mass_rate),
            (held.temperature, held.energy, self.energy_rate),
        ]


class Pinned(Kept):
    """What a node held to the pressure measured there (pinned) holds: whatever it takes in or gives up to keep it, its
    mass isn't conserved, and its enthalpy follows what flows in, mixed with what it holds (but for the little the
    pressure's own changes do to it), so it boils as that has it."""

    def __init__(self, name, network, stored, lines, pinned, heat=0.0, steady=False):
        self._stored, self._lines = stored, lines
        self._toward = float(stored.temperature.value) if steady else None
        self._heats = True
        self.setup()

    def evaluate_states(self):
        held = self._stored
        here = held.enthalpy.value
        energy = self.heat.value if self._heats else 0.0
        for flow, sign, there, _ in self._lines:
            energy += max(sign * flow.value, 0.0) * (there.value - here)
        if self._toward is not None:
            energy += TRICKLE * 1000.0 * (self._toward - held.temperature.value)
        self.warming = energy / max(held.mass.value, 1e-9)
        self.off = held.pressure.value / self.pinned.value - 1.0

    @property
    def dynamics(self):
        return [(self._stored.temperature, self._stored.enthalpy, self.warming)]

    @property
    def balances(self):
        return [(self._stored.unknown, self.off)]


class Freezing(Component):
    """Stops a run where a node (watched: each one's temperature and its fluid, by id) gets so cold that its fluid would
    freeze (carbon dioxide's dry ice), which its equations don't have."""

    def __init__(self, name, network):
        self._watched, self._found = {}, None
        self.setup()

    def watch(self, node, stored) -> None:
        self._watched[node] = stored

    @property
    def found(self):
        """The node that got there, and when (None: none has)."""
        return self._found

    def freezes(self) -> str | None:
        for node, stored in self._watched.items():
            if stored.temperature.value <= stored.pure.freezes * COLDEST:
                return node
        return None

    def evaluate_states(self):
        pass

    def command_trace_records(self):
        return []

    def check_abort(self, time_value=None):
        node = self.freezes()
        if node is None:
            return None
        time = float(self.network.time.value if time_value is None else time_value)
        self._found = (node, time)
        return {"status": "aborted", "sequence": self.name, "time": time, "message": f"{node} would freeze"}


class Drawn(_OfFluid):
    """What leaves a tank whose liquid lies under its vapor: its liquid, by its bottom, or its vapor, by its top; both,
    as it runs out of the one asked (LEAST), and then whatever's left."""

    def __init__(
        self, name, network, fluid, density, temperature, bottom=True, drawn=None, enthalpy=None, quality=None
    ):
        self._fluid, self._bottom = fluid_named(fluid), bool(bottom)
        self.setup()

    def evaluate_states(self):
        density, temperature = self.density.value, self.temperature.value
        if 0.0 < self._fluid.at(density, temperature)[4] < 1.0:
            _, liquid, vapor = self._fluid.saturated(temperature)
            filled = (density - vapor[0]) / (liquid[0] - vapor[0])
            asked = min(1.0, (filled if self._bottom else 1.0 - filled) / LEAST)
            of_liquid = asked if self._bottom else 1.0 - asked
            density = 1.0 / (of_liquid / liquid[0] + (1.0 - of_liquid) / vapor[0])
        self.drawn.value = density
        _, self.enthalpy.value, _, _, self.quality.value = self._fluid.at(density, temperature)


class Layered(_OfFluid):
    """What a tank holds whose liquid isn't mixed with its own gas over it: each at a temperature of its own, at one
    pressure, the gas's (LayersKept solves for them: how much of the tank is liquid, both temperatures, and the gas's
    density, as unknown: how far it is from where it starts, in UNIT of the critical one).

    The liquid is as it is where it boils at its temperature, squeezed (or, warmer than it boils at the tank's pressure,
    stretched) from there to the tank's pressure by its stiffness: it boils only at its surface. The gas, colder than it
    boils, is partly mist.

    They meet at the surface, at the temperature the fluid boils at, at the tank's pressure. The gas gives it heat, and it
    gives the liquid heat, each by a coefficient, the surface's area, and how far it is from the surface's temperature.
    What the two don't balance condenses there (condensing: kg/s), or boils (less than 0), by its latent heat. Above CLOSE
    of its critical pressure, where a liquid and its gas are one, the surface is as it is there."""

    def __init__(
        self,
        name,
        network,
        fluid,
        volume,
        starts_at,
        liquid_volume,
        liquid_temperature,
        gas_temperature,
        area,
        coefficient,
        unknown=None,
        pressure=None,
        liquid_density=None,
        liquid_enthalpy=None,
        liquid_mass=None,
        liquid_energy=None,
        gas_density=None,
        gas_enthalpy=None,
        gas_mass=None,
        gas_energy=None,
        condensing=None,
        to_liquid=None,
        from_gas=None,
    ):
        self._fluid = fluid = fluid_named(fluid)
        self._unit = UNIT * fluid.critical_density
        self.setup()
        self._from = fluid.density_at(float(starts_at), float(self.gas_temperature.value))
        self.unknown.value = 0.0
        self.evaluate_states()

    @property
    def pure(self) -> Pure:
        return self._fluid

    @property
    def filled(self) -> float:
        """How much of the tank is liquid, 0 to 1."""
        return self.liquid_volume.value / self.volume.value

    def evaluate_states(self):
        fluid, filled = self._fluid, self.filled
        self.gas_density.value = density = self._from + self._unit * self.unknown.value
        found = fluid.at(density, self.gas_temperature.value)
        self.pressure.value, self.gas_enthalpy.value = found[0], found[1]
        pressure = found[0]
        self.gas_mass.value = density * (self.volume.value - self.liquid_volume.value)
        self.gas_energy.value = self.gas_mass.value * found[2]
        warm = self.liquid_temperature.value
        boils, liquid, _ = fluid.saturated(warm)
        softness, swelling = fluid.softness(warm)
        self.liquid_density.value = squeezed = liquid[0] * math.exp(softness * (pressure - boils))
        enthalpy = liquid[1] + (pressure - boils) * (1.0 - swelling * warm) / liquid[0]
        self.liquid_enthalpy.value = enthalpy
        self.liquid_mass.value = squeezed * self.liquid_volume.value
        self.liquid_energy.value = self.liquid_mass.value * (enthalpy - pressure / squeezed)
        at = fluid.boils_at(min(pressure, CLOSE * fluid.critical_pressure))
        _, below, above = fluid.saturated(at)
        there = min(max(min(filled, 1.0 - filled) / LEAST, 0.0), 1.0)
        conductance = self.coefficient.value * self.area.value * there
        self.from_gas.value = conductance * (self.gas_temperature.value - at)
        self.to_liquid.value = conductance * (at - warm)
        self.condensing.value = (self.to_liquid.value - self.from_gas.value) / (above[1] - below[1])
        self.meets = below[1], above[1]  # the enthalpies of what condenses there, and of what boils


class LayersKept(Component):
    """The balance of a Layered tank (layers): its liquid's mass and energy, and its gas's. liquid, gas: each one's lines,
    as Kept's; heat: what heat comes into the gas, W. The liquid does work on the gas as it rises, and the gas on it."""

    def __init__(self, name, network, layers, liquid, gas, heat=0.0):
        self._layers, self._liquid, self._gas = layers, liquid, gas
        self.setup()

    @staticmethod
    def _gained(lines: list) -> tuple[float, float]:
        gained = energy = 0.0
        for flow, sign, there, here in lines:
            into = sign * flow.value
            if into != 0.0:
                gained += into
                energy += into * (there if into > 0.0 else here).value
        return gained, energy

    def evaluate_states(self):
        held = self._layers
        condensed, boiled = held.meets
        condensing = held.condensing.value
        work = held.pressure.value * held.liquid_volume.derivative.value
        mass, energy = self._gained(self._liquid)
        self.liquid_rates = mass + condensing, energy + held.to_liquid.value + condensing * condensed - work
        mass, energy = self._gained(self._gas)
        out = held.from_gas.value + condensing * boiled
        self.gas_rates = mass - condensing, energy + self.heat.value - out + work

    @property
    def dynamics(self):
        held = self._layers
        return [
            (held.liquid_volume, held.liquid_mass, self.liquid_rates[0]),
            (held.liquid_temperature, held.liquid_energy, self.liquid_rates[1]),
            (held.unknown, held.gas_mass, self.gas_rates[0]),
            (held.gas_temperature, held.gas_energy, self.gas_rates[1]),
        ]


class Emptied(Component):
    """Stops a run where a tank whose liquid isn't mixed with its gas (watched, by id) has next to none of one of them
    left (GONE of its volume): there's no surface between them then."""

    def __init__(self, name, network):
        self._watched, self._found = {}, None
        self.setup()

    def watch(self, node, layers) -> None:
        self._watched[node] = layers

    @property
    def watched(self) -> dict:
        return self._watched

    @property
    def found(self):
        """The tank, when, and what it ran out of (None: none did)."""
        return self._found

    def evaluate_states(self):
        pass

    def command_trace_records(self):
        return []

    def check_abort(self, time_value=None):
        for node, layers in self._watched.items():
            filled = layers.filled
            if GONE < filled < 1.0 - GONE:
                continue
            time = float(self.network.time.value if time_value is None else time_value)
            self._found = (node, time, "liquid" if filled <= GONE else "gas")
            return {"status": "aborted", "sequence": self.name, "time": time, "message": f"{node} ran out"}
        return None


# --- what flows --------------------------------------------------------------------------------------------------------


class Restriction(_OfFluid):
    """A valve, an orifice, or an injector, of a CdA and how far open it is, between two nodes of one fluid, whichever way
    it flows. model: Pure.flux's; throat: a venturi's recovery, which puts its throat's pressure below the one past it.
    choked is 1 while the pressure past it doesn't matter (in Dyer's model, to the part of it that boils)."""

    def __init__(
        self,
        name,
        network,
        fluid,
        upstream_pressure,
        upstream_density,
        upstream_temperature,
        downstream_pressure,
        downstream_density,
        downstream_temperature,
        effective_area,
        opening=1.0,
        model="equilibrium",
        recovery=0.0,
        one_way=False,
        mass_flow=None,
        choked=None,
    ):
        self._fluid, self._model, self._one_way = fluid_named(fluid), str(model), bool(one_way)
        self.setup()

    def evaluate_states(self):
        before, past = self.upstream_pressure.value, self.downstream_pressure.value
        area = self.effective_area.value * self.opening.value
        self.mass_flow.value = self.choked.value = 0.0
        drop = abs(before - past)
        forward = before >= past
        if drop == 0.0 or area == 0.0 or (self._one_way and not forward):
            return
        if forward:
            density, temperature = self.upstream_density.value, self.upstream_temperature.value
        else:
            density, temperature = self.downstream_density.value, self.downstream_temperature.value
        throat = max(max(before, past) - drop / (1.0 - self.recovery.value), 0.0)
        flux = self._fluid.flux(density, temperature, throat, self._model)
        eased = math.sqrt(drop / math.sqrt(drop * drop + EASE * EASE))
        self.mass_flow.value = (1.0 if forward else -1.0) * area * eased * flux
        self.choked.value = 1.0 if throat <= self._fluid.choked(density, temperature)[1] else 0.0


class Passage(_OfFluid):
    """A line between two nodes of one fluid: its fluid's inertia, its friction (by its roughness and its Reynolds number,
    tube_friction) and fittings' K (the fluid's volume the mean of its ends', which a boiling one's friction goes by), and what speeding up as it boils takes. The nodes'
    pressures are total ones, of which that's half its momentum's. It can't carry more than chokes: past that, it takes
    up whatever pressure's left."""

    def __init__(
        self,
        name,
        network,
        fluid,
        mass_flow,
        upstream_pressure,
        upstream_density,
        upstream_temperature,
        downstream_pressure,
        downstream_density,
        downstream_temperature,
        length,
        hydraulic_diameter,
        roughness,
        loss_coefficient=0.0,
        friction_factor=None,
        reynolds_number=None,
    ):
        self._fluid = fluid_named(fluid)
        self.setup()

    def evaluate_states(self):
        diameter, length = self.hydraulic_diameter.value, self.length.value
        area = math.pi / 4.0 * diameter * diameter
        flux = self.mass_flow.value / area
        before, past = self.upstream_density.value, self.downstream_density.value
        if flux >= 0.0:
            density, temperature = before, self.upstream_temperature.value
        else:
            density, temperature = past, self.downstream_temperature.value
        viscosity = _mixed(self._fluid, density, temperature)[1]
        self.reynolds_number.value = tube_reynolds(self.mass_flow.value, diameter, viscosity)
        friction = tube_friction(self.reynolds_number.value, self.roughness.value, diameter)
        self.friction_factor.value = friction
        losses = friction * length / diameter + self.loss_coefficient.value
        head = 0.5 * flux * abs(flux) * 0.5 * (1.0 / before + 1.0 / past)
        taken = losses * head + 0.5 * flux * flux * (1.0 / past - 1.0 / before)
        most = self._fluid.choked(density, temperature)[0]
        if abs(flux) > most > 0.0:
            taken += OVERSPEED * (abs(flux) / most - 1.0) * flux * abs(flux) / density
        self.mass_flow_dot = (self.upstream_pressure.value - self.downstream_pressure.value - taken) * area / length

    @property
    def dynamics(self):
        return [(self.mass_flow, self.mass_flow_dot)]


# --- heat to what flows ------------------------------------------------------------------------------------------------


class Carried(_OfFluid):
    """A node's fluid's properties for FullFlow's convection correlations: of its liquid, or its gas; boiling, of the
    two mixed by quality."""

    def __init__(
        self,
        name,
        network,
        fluid,
        density,
        temperature,
        specific_heat_cp=None,
        dynamic_viscosity=None,
        thermal_conductivity=None,
        thermal_expansion_coefficient=None,
    ):
        self._fluid = fluid_named(fluid)
        self.setup()

    def evaluate_states(self):
        density, temperature = self.density.value, self.temperature.value
        fluid = self._fluid
        self.specific_heat_cp.value, self.dynamic_viscosity.value, self.thermal_conductivity.value = _mixed(
            fluid, density, temperature
        )
        quality = fluid.at(density, temperature)[4]
        state = fluid._state
        if 0.0 < quality < 1.0:
            state.update(CP.QT_INPUTS, 0.0 if quality < 0.5 else 1.0, temperature)
        else:
            state.update(CP.DmassT_INPUTS, density, temperature)
        self.thermal_expansion_coefficient.value = state.isobaric_expansion_coefficient()


class WallBoiling(_OfFluid):
    """The heat transfer coefficient (from the fluid's own temperature) of a tube's wall past which a fluid flows, at any
    wall temperature: a chilldown goes through every regime of it. A wall at or below boiling heats a liquid or a gas,
    by Dittus and Boelter (laminar, at least). Above it, the wall boils it, by Cooper, beside that flow (Kutateladze's
    root of squares), up to the most it can (Zuber's critical heat flux). From where no liquid can touch the wall
    (Lienhard's limit) up, a film of vapor keeps it off: Miropolskii's correlation of a flowing film, or Bromley's of a
    slow one, whichever is more. Between the two is a straight line, by logarithms. As the last of the liquid goes
    (DRYING), all of them go over to vapor's own."""

    def __init__(
        self,
        name,
        network,
        fluid,
        wall_temperature,
        density,
        temperature,
        mass_flow,
        hydraulic_diameter,
        convection_coefficient=None,
        regime=None,
    ):
        self._fluid = fluid_named(fluid)
        self.setup()

    def evaluate_states(self):
        diameter = self.hydraulic_diameter.value
        flux = abs(self.mass_flow.value) / (math.pi / 4.0 * diameter * diameter)
        self.convection_coefficient.value, self.regime.value = boiling_coefficient(
            self._fluid,
            self.wall_temperature.value,
            self.density.value,
            self.temperature.value,
            flux,
            diameter,
        )


def _flowing(flux: float, diameter: float, cp: float, viscosity: float, conductivity: float) -> float:
    """Dittus and Boelter's coefficient of a fluid that isn't boiling, laminar flow's at least."""
    reynolds, prandtl = flux * diameter / viscosity, cp * viscosity / conductivity
    return max(0.023 * reynolds**0.8 * prandtl**0.4, LAMINAR) * conductivity / diameter


def boiling_coefficient(
    fluid: Pure, wall: float, density: float, temperature: float, flux: float, diameter: float
) -> tuple[float, float]:
    """Boiling's coefficient, W/m²·K, and which regime it's in: 0 not boiling, 1 nucleate, 2 transition, 3 film."""
    pressure, _, _, _, quality = fluid.at(density, temperature)
    boils = fluid.boils_at(pressure)
    if boils is None or quality >= 1.0:
        return _flowing(flux, diameter, *_mixed(fluid, density, temperature)), 0.0
    of = fluid.sides(boils)
    wet = _flowing(flux * (1.0 - quality), diameter, of["cp_l"], of["mu_l"], of["k_l"])
    if wall <= boils:
        return wet, 0.0
    hotter, warmer = wall - boils, wall - temperature
    dry = _flowing(flux, diameter, of["cp_v"], of["mu_v"], of["k_v"])
    reduced = of["p"] / fluid.critical_pressure
    cooper = 55.0 * reduced**0.12 * (-math.log10(reduced)) ** -0.55 * (1000.0 * fluid.molar_mass) ** -0.5
    subcooled = max(boils - temperature, 0.0)

    def nucleate(above: float) -> float:  # W/m², the wall that far above boiling
        return math.hypot(wet * (above + subcooled), (cooper * above) ** (1.0 / 0.33))

    lift = of["sigma"] * GRAVITY * (of["rho_l"] - of["rho_v"])
    critical = 0.131 * of["latent"] * math.sqrt(of["rho_v"]) * lift**0.25
    critical = max(critical, wet * subcooled * 1.05)

    def film(above: float) -> float:
        thinned = max(1.0 - 0.1 * (of["rho_l"] / of["rho_v"] - 1.0) ** 0.4 * (1.0 - quality) ** 0.4, 0.1)
        reynolds = flux * diameter / of["mu_v"] * (quality + of["rho_v"] / of["rho_l"] * (1.0 - quality))
        prandtl = of["cp_v"] * of["mu_v"] / of["k_v"]
        flowing = 0.023 * reynolds**0.8 * prandtl**0.4 * thinned * of["k_v"] / diameter
        latent = of["latent"] + 0.4 * of["cp_v"] * above
        slow = (
            0.62
            * (
                of["k_v"] ** 3
                * of["rho_v"]
                * (of["rho_l"] - of["rho_v"])
                * GRAVITY
                * latent
                / (of["mu_v"] * diameter * max(above, 1.0))
            )
            ** 0.25
        )
        return max(flowing, slow) * above

    reduced_t = boils / fluid.critical_temperature
    limit = max((0.905 - reduced_t + 0.095 * reduced_t**8) * fluid.critical_temperature, 1.0)
    low, high = 0.0, limit  # where nucleate boiling reaches the critical heat flux
    if nucleate(limit) > critical:
        for _ in range(60):
            middle = 0.5 * (low + high)
            low, high = (low, middle) if nucleate(middle) > critical else (middle, high)
    peak = min(high, 0.95 * limit)
    if hotter <= peak:
        heat, regime = nucleate(hotter), 1.0
    elif hotter >= limit:
        heat, regime = film(hotter), 3.0
    else:
        top, bottom = nucleate(peak), film(limit)
        along = math.log(hotter / peak) / math.log(limit / peak)
        heat, regime = top * (bottom / top) ** along, 2.0
    if quality > DRYING:
        left = (1.0 - quality) / (1.0 - DRYING)
        heat = left * heat + (1.0 - left) * dry * warmer
    return heat / warmer, regime


def heat_capacity(temperature: State, curve: list[tuple[float, float]]) -> State:
    """A solid's specific heat (J/kg·K) at its temperature now: from its material's at each of a list of temperatures (K),
    a straight line between two. A metal's falls by half on the way down to liquid nitrogen's temperature, so a wall
    holds much less heat than its specific heat at room temperature says."""
    at, values = (np.array(column, dtype=float) for column in zip(*curve, strict=True))

    def value() -> float:
        return float(np.interp(temperature.value, at, values))

    return State(value()).derive_from(value)


# --- solving -------------------------------------------------------------------------------------------------------------


class Stepping(Transient):
    """FullFlow's transient solver, which remembers how long a step it could last solve. FullFlow halves a step it can't,
    then tries the whole time step again from there: where a cold liquid fills a warm line, it would fail its way down
    to a few hundredths of the time step again and again. Here the next step is at most twice the last."""

    def __init__(self, network):
        super().__init__(network)
        self._began = self._was = self._asked = None
        self._most = math.inf

    def _pick_timestep(self, dt, *limits):
        picked = super()._pick_timestep(dt, *limits)
        now = float(self.network.time.value)
        if self._was is None or now < self._was or self._asked is None:
            self._began, self._most = now, math.inf
        else:
            taken = now - self._was
            if taken < 0.75 * self._asked:  # it was halved
                self._most = 2.0 * taken
            elif self._most < dt:
                self._most = 2.0 * self._most
        if self._most < dt:
            picked = min(picked, self._most)
        left = dt - (now - self._began) % dt  # back on the run's own steps, once it can take them
        if 1e-6 * dt < left < picked:
            picked = left
        self._was, self._asked = now, picked
        return picked


@contextlib.contextmanager
def brisk() -> Iterator[None]:
    """FullFlow's transient solver, quicker to give up on a step while it lasts. Where a fluid starts to boil its slopes
    jump, and a step its Newton steps don't settle goes to SciPy's least squares, which grind for minutes and seldom do
    either. Here it fails at once, so FullFlow tries a shorter one (Stepping), which works. Where FullFlow's inside isn't
    as this version of it has it, nothing changes."""
    try:
        from fullflow.Solvers.transient import operations  # noqa: PLC0415 (its inside: it may move)

        newton, least_squares = operations.solve_modified_newton, operations.least_squares
    except (ImportError, AttributeError):
        yield
        return
    failed = False

    def tried(*args: Any, **options: Any) -> Any:
        nonlocal failed
        failed = True
        found = newton(*args, **options)
        failed = False
        return found

    def instead(*args: Any, **options: Any) -> Any:
        if failed:
            raise ArithmeticError("FullFlow's Newton steps didn't settle it")
        return least_squares(*args, **options)

    operations.solve_modified_newton, operations.least_squares = tried, instead
    try:
        yield
    finally:
        operations.solve_modified_newton, operations.least_squares = newton, least_squares
