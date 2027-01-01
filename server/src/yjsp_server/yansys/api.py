"""Yansys's API (/api/yansys): analyses, who changes them, their revisions, what their load cases came to, the materials,
and the slides' template."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.concurrency import run_in_threadpool

from ..api.deps import DB, ActiveUser
from ..errors import TooLarge
from . import analyses, materials, templates
from .access import Access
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


def _access(request: Request, user: ActiveUser, db: DB) -> Access:
    """What they may do; what someone may do with a part is Vault's to say, which app.py hands over."""
    return Access(db, user, request.app.state.part_roles)


YansysAccess = Annotated[Access, Depends(_access)]


def _detail(found: Analysis, access: Access) -> AnalysisDetailOut:
    db = access.db
    results = [ResultOut.of(one) for one in analyses.results(db, found.id)]
    return AnalysisDetailOut.of_detail(found, access, analyses.model_of(db, found), results)


# --- analyses -----------------------------------------------------------------------------------------------------


@router.get("/analyses")
def get_analyses(access: YansysAccess, deleted: bool = False) -> list[AnalysisOut]:
    """The analyses whose part you can see in Vault, the most recently changed first, without their models
    (deleted=true: the deleted ones)."""
    return [AnalysisOut.of(found, access) for found in analyses.analyses(access, deleted=deleted)]


@router.post("/analyses", status_code=201)
def post_analysis(body: AnalysisIn, access: YansysAccess) -> AnalysisDetailOut:
    """A new analysis, yours (an empty one if there's no model): 422 `invalid_model` if its model isn't one, and 403
    `cant_see_part` if you can't see its part in Vault."""
    return _detail(analyses.add(access, name=body.name, description=body.description, model=body.model), access)


@router.get("/analyses/{analysis_id}")
def get_analysis(analysis_id: int, access: YansysAccess) -> AnalysisDetailOut:
    """An analysis, its model, and what its load cases came to (a deleted one too: deleted_at says so)."""
    return _detail(access.analysis(analysis_id), access)


@router.patch("/analyses/{analysis_id}")
def patch_analysis(analysis_id: int, body: AnalysisChangeIn, access: YansysAccess) -> AnalysisOut:
    """Rename or describe an analysis: what's left out stays as it is. Changing one takes `can_edit` (403
    `not_an_editor`), here and below."""
    return AnalysisOut.of(analyses.change(access, analysis_id, name=body.name, description=body.description), access)


@router.delete("/analyses/{analysis_id}")
def delete_analysis(analysis_id: int, access: YansysAccess) -> AnalysisOut:
    """Delete an analysis, restorably: whoever made it, or an admin (403 `not_yours`)."""
    return AnalysisOut.of(analyses.remove(access, analysis_id), access)


@router.post("/analyses/{analysis_id}/restore")
def post_restore(analysis_id: int, access: YansysAccess) -> AnalysisOut:
    return AnalysisOut.of(analyses.restore(access, analysis_id), access)


@router.post("/analyses/{analysis_id}/duplicate", status_code=201)
def post_duplicate(analysis_id: int, access: YansysAccess) -> AnalysisDetailOut:
    """A copy of an analysis as it is now, yours, without its results."""
    return _detail(analyses.duplicate(access, analysis_id), access)


@router.put("/analyses/{analysis_id}/editors/{user_id}")
def put_editor(analysis_id: int, user_id: int, access: YansysAccess) -> AnalysisOut:
    """Let someone else change an analysis (`can_share`, or 403 `not_yours`): 409 `cant_see_part` if they can't see its
    part in Vault."""
    return AnalysisOut.of(analyses.add_editor(access, analysis_id, user_id), access)


@router.delete("/analyses/{analysis_id}/editors/{user_id}")
def delete_editor(analysis_id: int, user_id: int, access: YansysAccess) -> AnalysisOut:
    """Take someone off an analysis (`can_share`), or yourself."""
    return AnalysisOut.of(analyses.remove_editor(access, analysis_id, user_id), access)


@router.put("/analyses/{analysis_id}/model")
def put_model(analysis_id: int, body: ModelSaveIn, access: YansysAccess) -> AnalysisOut:
    """Save a model, changed from `version`: 409 `changed` if someone saved it since."""
    return AnalysisOut.of(analyses.save(access, analysis_id, body.model, body.version), access)


@router.put("/analyses/{analysis_id}/results/{case_id}")
def put_result(analysis_id: int, case_id: str, body: ResultIn, access: YansysAccess) -> ResultOut:
    """What a load case's solve came to, over what it came to before."""
    return ResultOut.of(analyses.keep_result(access, analysis_id, case_id, body))


@router.get("/analyses/{analysis_id}/revisions")
def get_revisions(analysis_id: int, access: YansysAccess) -> list[RevisionOut]:
    """An analysis's revisions, the latest first, without their models."""
    return [RevisionOut.of(found) for found in analyses.revisions(access, analysis_id)]


@router.get("/analyses/{analysis_id}/revisions/{number}")
def get_revision(analysis_id: int, number: int, access: YansysAccess) -> RevisionDetailOut:
    found = analyses.revision(access, analysis_id, number)
    return RevisionDetailOut(**RevisionOut.of(found).model_dump(), model=analyses.unpack(found.model))


@router.patch("/analyses/{analysis_id}/revisions/{number}")
def patch_revision(analysis_id: int, number: int, body: RevisionNoteIn, access: YansysAccess) -> RevisionOut:
    """Name a revision, which keeps it as it is ("": no name)."""
    return RevisionOut.of(analyses.name_revision(access, analysis_id, number, body.note))


@router.post("/analyses/{analysis_id}/revisions/{number}/restore")
def post_restore_revision(
    analysis_id: int, number: int, body: RevisionRestoreIn, access: YansysAccess
) -> AnalysisDetailOut:
    """Make a revision the analysis again, as a new one, if it's still at `version` (else 409 `changed`)."""
    return _detail(analyses.restore_revision(access, analysis_id, number, body.version), access)


# --- materials ----------------------------------------------------------------------------------------------------


@router.get("/materials")
def get_materials(user: ActiveUser, db: DB) -> MaterialsOut:
    """The materials Yansys comes with, and the team's cards (the deleted ones too, as analyses may name them)."""
    return MaterialsOut(
        library=[LibraryMaterialOut(**one) for one in materials.LIBRARY],
        cards=[MaterialOut.of(found) for found in materials.cards(db)],
    )


@router.post("/materials", status_code=201)
def post_material(body: MaterialIn, user: ActiveUser, db: DB) -> MaterialOut:
    """A new card (admins): 409 `name_taken`, or 422 `invalid_material` says which property is wrong."""
    return MaterialOut.of(materials.add(db, user, name=body.name, properties=body.properties, source=body.source))


@router.patch("/materials/{card_id}")
def patch_material(card_id: int, body: MaterialChangeIn, user: ActiveUser, db: DB) -> MaterialOut:
    """Change a card (admins), from `revision`: 409 `changed` if someone changed it since."""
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
def delete_material(card_id: int, user: ActiveUser, db: DB) -> Response:
    """Delete a card (admins), which hides it: analyses of it keep it."""
    materials.remove(db, user, card_id)
    return Response(status_code=204)


@router.get("/materials/{card_id}/revisions")
def get_material_revisions(card_id: int, user: ActiveUser, db: DB) -> list[MaterialRevisionOut]:
    """Every version of a card, the latest first."""
    return [MaterialRevisionOut.of(found) for found in materials.revisions(db, card_id)]


# --- the slides' template -----------------------------------------------------------------------------------------


@router.get("/template")
def get_template(user: ActiveUser, db: DB) -> TemplateOut | None:
    """The team's slide template, without its file; null: there's none, and slides are plain."""
    found = templates.current(db)
    return TemplateOut.of(found) if found else None


@router.get("/template/file")
def get_template_file(user: ActiveUser, db: DB) -> Response:
    # An attachment, and never a type guessed from what's in it: it's a file an admin uploaded.
    headers = {
        "Content-Disposition": 'attachment; filename="template.pptx"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache",
    }
    return Response(templates.needed(db).data, media_type="application/octet-stream", headers=headers)


@router.put("/template")
async def put_template(
    request: Request, user: ActiveUser, db: DB, name: str = Query(min_length=1, max_length=200)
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
def delete_template(user: ActiveUser, db: DB) -> Response:
    """Go back to plain slides (admins)."""
    templates.remove(db, user)
    return Response(status_code=204)
