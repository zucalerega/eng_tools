"""What the server checks of an analysis's model, and the request and response bodies of Yansys's API."""

from datetime import datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

from ..api.schemas import UserRef
from ..errors import ApiError
from .access import Access
from .models import Analysis, AnalysisRevision, CaseResult, MaterialCard, MaterialRevision, SlideTemplate

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
CardName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
MODEL_FORMAT = 1
MAX_CASES = 200
MAX_ITEMS = 1000  # loads, supports, or requirements
MAX_SHEETS = 50


class InvalidModel(ApiError):
    status = 422
    code = "invalid_model"


# --- a model ------------------------------------------------------------------------------------------------------
# What a load does, how a sheet's formulas work out, and what a requirement measures are the web app's
# (web/src/yansys/model.ts). The server checks what makes a model a model: the part it's of, and its mesh controls,
# supports, loads, load cases, requirements, and sheets, each with an id of its own, and load cases that apply loads
# there are, and the piece of the part it solves. The rest is kept as it was sent.

Id = Annotated[str, Field(strict=True, min_length=1, max_length=64)]
Text = Annotated[str, Field(strict=True, max_length=200)]


class _Checked(BaseModel):
    model_config = ConfigDict(extra="ignore")  # other fields are the web app's, and kept


class PartShape(_Checked):
    """The Vault file the analysis is of, at one version: a newer one doesn't change it until it's asked to."""

    file: Annotated[int, Field(strict=True)]
    version: Annotated[int, Field(strict=True, ge=1)]
    path: Annotated[str, Field(strict=True, max_length=1000)]


class SymmetryShape(_Checked):
    """The piece of the part that's solved in place of all of it."""

    type: Annotated[str, Field(strict=True, max_length=32)]
    axis: Literal["x", "y", "z"]


class ItemShape(_Checked):
    id: Id
    name: Text = ""


class CaseLoadShape(_Checked):
    load: Id


class CaseShape(ItemShape):
    type: Annotated[str, Field(strict=True, max_length=32)]
    loads: list[CaseLoadShape] = Field(default_factory=list, max_length=MAX_ITEMS)


class ModelShape(_Checked):
    format: Annotated[int, Field(strict=True, ge=1, le=MODEL_FORMAT)]
    part: PartShape | None = None
    symmetry: SymmetryShape | None = None
    controls: list[ItemShape] = Field(default_factory=list, max_length=MAX_ITEMS)  # the mesh's
    supports: list[ItemShape] = Field(max_length=MAX_ITEMS)
    loads: list[ItemShape] = Field(max_length=MAX_ITEMS)
    cases: list[CaseShape] = Field(max_length=MAX_CASES)
    requirements: list[ItemShape] = Field(max_length=MAX_ITEMS)
    sheets: list[ItemShape] = Field(max_length=MAX_SHEETS)


def check_model(model: dict[str, Any]) -> ModelShape:
    """A model has the shape the server needs, or InvalidModel says what's wrong with it."""
    try:
        checked = ModelShape.model_validate(model)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"]) or "the model"
        if first["loc"] == ("format",) and first["type"] == "less_than_equal":
            raise InvalidModel("The model is newer than this server knows of: reload the page") from None
        raise InvalidModel(f"The model isn't one Yansys can keep: {where}: {first['msg']}") from None
    seen: set[str] = set()
    groups = (
        checked.controls,
        checked.supports,
        checked.loads,
        checked.cases,
        checked.requirements,
        checked.sheets,
    )
    for item in (item for group in groups for item in group):
        if item.id in seen:
            raise InvalidModel(f"Two things in the model share the id {item.id}")
        seen.add(item.id)
    loads = {load.id for load in checked.loads}
    for case in checked.cases:
        for one in case.loads:
            if one.load not in loads:
                raise InvalidModel(f"{case.name or case.id} applies {one.load}, which isn't one of the model's loads")
    return checked


# --- analyses -----------------------------------------------------------------------------------------------------


class AnalysisIn(BaseModel):
    name: Name
    description: str = Field("", max_length=5000)
    model: dict[str, Any] | None = None  # None: an empty one


class AnalysisChangeIn(BaseModel):
    """A new name or description. Leave out what doesn't change."""

    name: Name | None = None
    description: str | None = Field(None, max_length=5000)


class ModelSaveIn(BaseModel):
    """A model as it is now, changed from `version`."""

    model: dict[str, Any]
    version: int = Field(ge=1)


class RevisionNoteIn(BaseModel):
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


class RevisionRestoreIn(BaseModel):
    version: int = Field(ge=1)


class AnalysisOut(BaseModel):
    id: int
    name: str
    description: str
    version: int
    revision: int
    summary: dict[str, Any]
    created_at: datetime
    created_by: UserRef | None
    updated_at: datetime
    updated_by: UserRef | None
    deleted_at: datetime | None
    editors: list[UserRef]  # the people added to it, who change it as whoever made it does
    # What you may do with it (access.py).
    can_edit: bool
    can_share: bool  # add people to it, and take them off
    can_delete: bool

    @classmethod
    def of(cls, found: Analysis, access: Access) -> "AnalysisOut":
        return cls(**_analysis(found, access))


class AnalysisDetailOut(AnalysisOut):
    model: dict[str, Any]
    results: list["ResultOut"]

    @classmethod
    def of_detail(
        cls, found: Analysis, access: Access, model: dict[str, Any], results: list["ResultOut"]
    ) -> "AnalysisDetailOut":
        return cls(**_analysis(found, access), model=model, results=results)


def _analysis(found: Analysis, access: Access) -> dict[str, Any]:
    return {
        "id": found.id,
        "name": found.name,
        "description": found.description,
        "version": found.version,
        "revision": found.revision,
        "summary": found.summary or {},
        "created_at": found.created_at,
        "created_by": UserRef.of(found.creator) if found.creator else None,
        "updated_at": found.updated_at,
        "updated_by": UserRef.of(found.editor) if found.editor else None,
        "deleted_at": found.deleted_at,
        "editors": [UserRef.of(editor.user) for editor in found.editors],
        "can_edit": access.may_edit(found),
        "can_share": access.may_share(found),
        "can_delete": access.may_delete(found),
    }


class RevisionOut(BaseModel):
    number: int
    note: str
    author: UserRef | None
    created_at: datetime
    saved_at: datetime
    restored_from: int | None
    size: int

    @classmethod
    def of(cls, found: AnalysisRevision) -> "RevisionOut":
        return cls(
            number=found.number,
            note=found.note,
            author=UserRef.of(found.author) if found.author else None,
            created_at=found.created_at,
            saved_at=found.saved_at,
            restored_from=found.restored_from,
            size=found.size,
        )


class RevisionDetailOut(RevisionOut):
    model: dict[str, Any]


# --- results ------------------------------------------------------------------------------------------------------

Finite = Annotated[float, Field(allow_inf_nan=False)]


class ResultIn(BaseModel):
    """What a load case's solve came to, in SI. A value that's null has none (no buckling below the load, say)."""

    inputs: str = Field(min_length=1, max_length=64)
    values: dict[Annotated[str, StringConstraints(max_length=64)], Finite | list[Finite] | None] = Field(max_length=100)
    mesh: dict[Annotated[str, StringConstraints(max_length=64)], Finite] = Field(max_length=20)
    solver: str = Field(max_length=100)
    elapsed: Finite = Field(ge=0)


class ResultOut(BaseModel):
    case: str
    inputs: str
    values: dict[str, Any]
    mesh: dict[str, Any]
    solver: str
    elapsed: float
    solved_at: datetime
    solved_by: UserRef | None

    @classmethod
    def of(cls, found: CaseResult) -> "ResultOut":
        return cls(
            case=found.case_id,
            inputs=found.inputs,
            values=found.values,
            mesh=found.mesh,
            solver=found.solver,
            elapsed=found.elapsed,
            solved_at=found.solved_at,
            solved_by=UserRef.of(found.solver_user) if found.solver_user else None,
        )


# --- materials ----------------------------------------------------------------------------------------------------


class MaterialIn(BaseModel):
    name: CardName
    properties: dict[str, Any]
    source: str = Field("", max_length=2000)


class MaterialChangeIn(BaseModel):
    """A card as it should be now, changed from `revision`, and why (note). Leave out what doesn't change."""

    revision: int = Field(ge=1)
    name: CardName | None = None
    properties: dict[str, Any] | None = None
    source: str | None = Field(None, max_length=2000)
    note: str = Field("", max_length=500)


class MaterialOut(BaseModel):
    id: int
    name: str
    revision: int
    properties: dict[str, Any]
    source: str
    created_by: UserRef | None
    updated_at: datetime
    updated_by: UserRef | None
    deleted_at: datetime | None

    @classmethod
    def of(cls, found: MaterialCard) -> "MaterialOut":
        return cls(
            id=found.id,
            name=found.name,
            revision=found.revision,
            properties=found.properties,
            source=found.source,
            created_by=UserRef.of(found.creator) if found.creator else None,
            updated_at=found.updated_at,
            updated_by=UserRef.of(found.editor) if found.editor else None,
            deleted_at=found.deleted_at,
        )


class MaterialRevisionOut(BaseModel):
    number: int
    name: str
    properties: dict[str, Any]
    source: str
    note: str
    author: UserRef | None
    saved_at: datetime

    @classmethod
    def of(cls, found: MaterialRevision) -> "MaterialRevisionOut":
        return cls(
            number=found.number,
            name=found.name,
            properties=found.properties,
            source=found.source,
            note=found.note,
            author=UserRef.of(found.author) if found.author else None,
            saved_at=found.saved_at,
        )


class LibraryMaterialOut(BaseModel):
    """One of the materials Yansys comes with, which don't change: a card of the team's can start from one."""

    key: str
    name: str
    properties: dict[str, Any]
    source: str


class MaterialsOut(BaseModel):
    library: list[LibraryMaterialOut]
    cards: list[MaterialOut]


class TemplateOut(BaseModel):
    name: str
    size: int
    updated_at: datetime
    updated_by: UserRef | None

    @classmethod
    def of(cls, found: SlideTemplate) -> "TemplateOut":
        return cls(
            name=found.name,
            size=found.size,
            updated_at=found.updated_at,
            updated_by=UserRef.of(found.editor) if found.editor else None,
        )
