"""Yansys's API (/api/yansys), for whoever may use it (analyses.may_use): analyses, their revisions, what their load cases
came to, the materials, and the slides' template."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from ..api.deps import DB, ActiveUser
from ..errors import Forbidden, TooLarge
from ..models import User
from . import analyses, materials, templates
from .models import Analysis
from .schemas import (
    AnalysisChangeIn,
    AnalysisDetailOut,
    AnalysisIn,
    AnalysisOut,
    LibraryMaterialOut,
    MaterialChangeIn,
    MaterialIn,
    MaterialOut,
    MaterialRevisionOut,
    MaterialsOut,
    ModelSaveIn,
    ResultIn,
    ResultOut,
    RevisionDetailOut,
    RevisionNoteIn,
    RevisionOut,
    RevisionRestoreIn,
    TemplateOut,
)

router = APIRouter(prefix="/api/yansys", tags=["yansys"])


def yansys_user(user: ActiveUser) -> User:
    if not analyses.may_use(user):
        raise Forbidden("Yansys is for admins while it's being built", code="yansys_admins_only")
    return user


YansysUser = Annotated[User, Depends(yansys_user)]


def _out(found: Analysis, user: User) -> AnalysisOut:
    return AnalysisOut.of(found, can_delete=analyses.can_delete(user, found))


def _detail(db: Session, found: Analysis, user: User) -> AnalysisDetailOut:
    return AnalysisDetailOut.of_detail(
        found,
        analyses.model_of(db, found),
        [ResultOut.of(one) for one in analyses.results(db, found.id)],
        can_delete=analyses.can_delete(user, found),
    )


# --- analyses -----------------------------------------------------------------------------------------------------


@router.get("/analyses")
def get_analyses(user: YansysUser, db: DB, deleted: bool = False) -> list[AnalysisOut]:
    """The analyses, the most recently changed first, without their models (deleted=true: the deleted ones)."""
    return [_out(found, user) for found in analyses.analyses(db, deleted=deleted)]


@router.post("/analyses", status_code=201)
def post_analysis(body: AnalysisIn, user: YansysUser, db: DB) -> AnalysisDetailOut:
    """A new analysis (an empty one if there's no model): 422 `invalid_model` if its model isn't one."""
    return _detail(db, analyses.add(db, user, name=body.name, description=body.description, model=body.model), user)


@router.get("/analyses/{analysis_id}")
def get_analysis(analysis_id: int, user: YansysUser, db: DB) -> AnalysisDetailOut:
    """An analysis, its model, and what its load cases came to (a deleted one too: deleted_at says so)."""
    return _detail(db, analyses.analysis(db, analysis_id), user)


@router.patch("/analyses/{analysis_id}")
def patch_analysis(analysis_id: int, body: AnalysisChangeIn, user: YansysUser, db: DB) -> AnalysisOut:
    """Rename or describe an analysis: what's left out stays as it is."""
    return _out(analyses.change(db, user, analysis_id, name=body.name, description=body.description), user)


@router.delete("/analyses/{analysis_id}")
def delete_analysis(analysis_id: int, user: YansysUser, db: DB) -> AnalysisOut:
    """Delete an analysis, restorably: whoever made it, or an admin (403 `not_yours`)."""
    return _out(analyses.remove(db, user, analysis_id), user)


@router.post("/analyses/{analysis_id}/restore")
def post_restore(analysis_id: int, user: YansysUser, db: DB) -> AnalysisOut:
    return _out(analyses.restore(db, user, analysis_id), user)


@router.post("/analyses/{analysis_id}/duplicate", status_code=201)
def post_duplicate(analysis_id: int, user: YansysUser, db: DB) -> AnalysisDetailOut:
    """A copy of an analysis as it is now, yours, without its results."""
    return _detail(db, analyses.duplicate(db, user, analysis_id), user)


@router.put("/analyses/{analysis_id}/model")
def put_model(analysis_id: int, body: ModelSaveIn, user: YansysUser, db: DB) -> AnalysisOut:
    """Save a model, changed from `version`: 409 `changed` if someone saved it since."""
    return _out(analyses.save(db, user, analysis_id, body.model, body.version), user)


@router.put("/analyses/{analysis_id}/results/{case_id}")
def put_result(analysis_id: int, case_id: str, body: ResultIn, user: YansysUser, db: DB) -> ResultOut:
    """What a load case's solve came to, over what it came to before."""
    return ResultOut.of(analyses.keep_result(db, user, analysis_id, case_id, body))


@router.get("/analyses/{analysis_id}/revisions")
def get_revisions(analysis_id: int, user: YansysUser, db: DB) -> list[RevisionOut]:
    """An analysis's revisions, the latest first, without their models."""
    return [RevisionOut.of(found) for found in analyses.revisions(db, analysis_id)]


@router.get("/analyses/{analysis_id}/revisions/{number}")
def get_revision(analysis_id: int, number: int, user: YansysUser, db: DB) -> RevisionDetailOut:
    found = analyses.revision(db, analysis_id, number)
    return RevisionDetailOut(**RevisionOut.of(found).model_dump(), model=analyses.unpack(found.model))


@router.patch("/analyses/{analysis_id}/revisions/{number}")
def patch_revision(analysis_id: int, number: int, body: RevisionNoteIn, user: YansysUser, db: DB) -> RevisionOut:
    """Name a revision, which keeps it as it is ("": no name)."""
    return RevisionOut.of(analyses.name_revision(db, analysis_id, number, body.note))


@router.post("/analyses/{analysis_id}/revisions/{number}/restore")
def post_restore_revision(
    analysis_id: int, number: int, body: RevisionRestoreIn, user: YansysUser, db: DB
) -> AnalysisDetailOut:
    """Make a revision the analysis again, as a new one, if it's still at `version` (else 409 `changed`)."""
    return _detail(db, analyses.restore_revision(db, user, analysis_id, number, body.version), user)


# --- materials ----------------------------------------------------------------------------------------------------


@router.get("/materials")
def get_materials(user: YansysUser, db: DB) -> MaterialsOut:
    """The materials Yansys comes with, and the team's cards (the deleted ones too, as analyses may name them)."""
    return MaterialsOut(
        library=[LibraryMaterialOut(**one) for one in materials.LIBRARY],
        cards=[MaterialOut.of(found) for found in materials.cards(db)],
    )


@router.post("/materials", status_code=201)
def post_material(body: MaterialIn, user: YansysUser, db: DB) -> MaterialOut:
    """A new card: 409 `name_taken`, or 422 `invalid_material` says which property is wrong."""
    return MaterialOut.of(materials.add(db, user, name=body.name, properties=body.properties, source=body.source))


@router.patch("/materials/{card_id}")
def patch_material(card_id: int, body: MaterialChangeIn, user: YansysUser, db: DB) -> MaterialOut:
    """Change a card, from `revision`: 409 `changed` if someone changed it since."""
    changed = materials.change(
        db,
        user,
        card_id,
        body.revision,
        name=body.name,
        properties=body.properties,
        source=body.source,
        note=body.note,
    )
    return MaterialOut.of(changed)


@router.delete("/materials/{card_id}", status_code=204)
def delete_material(card_id: int, user: YansysUser, db: DB) -> Response:
    """Delete a card (admins), which hides it: analyses of it keep it."""
    materials.remove(db, user, card_id)
    return Response(status_code=204)


@router.get("/materials/{card_id}/revisions")
def get_material_revisions(card_id: int, user: YansysUser, db: DB) -> list[MaterialRevisionOut]:
    """Every version of a card, the latest first."""
    return [MaterialRevisionOut.of(found) for found in materials.revisions(db, card_id)]


# --- the slides' template -----------------------------------------------------------------------------------------


@router.get("/template")
def get_template(user: YansysUser, db: DB) -> TemplateOut | None:
    """The team's slide template, without its file; null: there's none, and slides are plain."""
    found = templates.current(db)
    return TemplateOut.of(found) if found else None


@router.get("/template/file")
def get_template_file(user: YansysUser, db: DB) -> Response:
    # An attachment, and never a type guessed from what's in it: it's a file an admin uploaded.
    headers = {
        "Content-Disposition": 'attachment; filename="template.pptx"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache",
    }
    return Response(templates.needed(db).data, media_type="application/octet-stream", headers=headers)


@router.put("/template")
async def put_template(
    request: Request, user: YansysUser, db: DB, name: str = Query(min_length=1, max_length=200)
) -> TemplateOut:
    """Set the template (admins), as the raw request body: a .pptx without slides, or 422 `invalid_template`."""
    limit = templates.MAX_BYTES
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        raise TooLarge(f"A slide template can be up to {limit >> 20} MB")
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > limit:
            raise TooLarge(f"A slide template can be up to {limit >> 20} MB")
    return TemplateOut.of(await run_in_threadpool(templates.put, db, user, name, bytes(data)))


@router.delete("/template", status_code=204)
def delete_template(user: YansysUser, db: DB) -> Response:
    """Go back to plain slides (admins)."""
    templates.remove(db, user)
    return Response(status_code=204)
