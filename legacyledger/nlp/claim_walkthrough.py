"""Build an advisory explanation from an already-authorized workflow snapshot."""

import json
import re
from collections.abc import Callable

from legacyledger.nlp.languages import (
    LANGUAGES, NATIVE_SCRIPTS, WORKFLOW_STAGE_ORDER, WorkflowLanguage, native_script_quality,
)

def walkthrough_request(language: WorkflowLanguage) -> str:
    headings = "\n".join(f"**{heading}**" for heading in LANGUAGES[language].headings)
    return (
        "Explain this authorized claim in four short Markdown sections. Use these exact bold headings on their own "
        "lines in this exact order, without prefixes, numbering, or additional headings:\n"
        f"{headings}\n\n"
        "Cover the claim and stage, the immediate next step, documents to carry, and recorded handoff instructions "
        "or special considerations, respectively. Translate every checklist step and all owner instructions fully "
        "into the requested language. Use brief official form codes in parentheses where helpful. "
        "A waiver is a recorded checklist status; do not infer that the institution verified eligibility "
        "or that there are no court restraints. Flag conditions to confirm with the institution. "
        "Avoid inventing requirements, thresholds or deadlines. Omit redaction markers and the details they conceal."
    )


def has_walkthrough_headings(text: str, language: WorkflowLanguage) -> bool:
    expected = [f"**{heading}**" for heading in LANGUAGES[language].headings]
    headings = [line.strip() for line in text.splitlines() if line.strip() in expected]
    return headings == expected


def _label(value: str | None) -> str:
    return value.replace("_", " ").capitalize() if value else ""


def _note_redactor(workflow: dict, redact: Callable[[str], str]) -> Callable[[str], str]:
    names = {workflow["owner_name"], workflow["claimant_name"]}
    names.update(person["display_name"] for person in workflow["ownership_shares"])
    for nominee in workflow["nominations"]:
        names.update((nominee["nominee_name"], nominee["appointee_name"]))
    name_variants = set()
    for name in filter(None, names):
        base_name = re.sub(r"\s+\([^)]*\)$", "", name).strip()
        if base_name:
            name_variants.update((name, base_name))
            first_name = base_name.split()[0]
            if len(first_name) >= 3:
                name_variants.add(first_name)
    known_names = sorted(name_variants, key=len, reverse=True)

    def safe_text(text: str | None) -> str:
        cleaned = redact(text or "")
        for name in known_names:
            cleaned = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", "[REDACTED_NAME]", cleaned, flags=re.IGNORECASE)
        return cleaned.strip()

    return safe_text


def _localized_fields(workflow: dict, language: WorkflowLanguage) -> dict:
    copy = LANGUAGES[language]
    return {
        "asset type": copy.asset_types.get(workflow["guidance_asset_class"]),
        "claim route": copy.claim_routes.get(workflow["claim_route"]),
        "stage": copy.stages[WORKFLOW_STAGE_ORDER.index(workflow["status"])],
        "value band": copy.value_bands.get(workflow["value_band"]),
    }


def build_walkthrough_context(workflow: dict, language: WorkflowLanguage, redact: Callable[[str], str]) -> str:
    copy = LANGUAGES[language]
    safe_text = _note_redactor(workflow, redact)
    documents = [doc for doc in workflow["documents"] if doc["source_kind"] == "OWNER_VAULT"]
    context = {
        "institution": safe_text(workflow["institution_name"]),
        **_localized_fields(workflow, language),
        "branch": safe_text(workflow["branch_name"]),
        "maturity date": workflow["maturity_date"],
        "owner handoff note": safe_text(workflow["handoff_note"]),
        "dispute note": safe_text(workflow["dispute_note"]),
        "resolution note": safe_text(workflow["resolution_note"]),
        "lapse reason": safe_text(workflow["lapse_reason"]),
        "nominations": [
            {
                "minor": nominee["is_minor"],
                "appointee recorded": nominee["appointee_person_id"] is not None,
                "allocation percent": nominee["allocation_pct"],
            }
            for nominee in workflow["nominations"]
        ],
        "ownership shares (percent)": [person["ownership_share"] for person in workflow["ownership_shares"]],
        "checklist": [
            {
                "title": copy.checklist.get(item["title"]) or safe_text(item["title"]),
                "description": safe_text(item["description"]),
                "status": _label(item["status"]),
                "required": item["required"],
                "waiver": safe_text(item["waiver"]),
            }
            for item in workflow["checklist"]
        ],
        "released document count": len(documents),
        "released document types": sorted({_label(doc["document_type"]) for doc in documents}),
    }
    return json.dumps(context, ensure_ascii=False, default=str, indent=2)


def render_walkthrough(
    workflow: dict, language: WorkflowLanguage, citations: list[dict], redact: Callable[[str], str],
) -> str:
    copy = LANGUAGES[language]
    safe_text = _note_redactor(workflow, redact)
    institution = safe_text(workflow["institution_name"])
    status = workflow["status"]
    fields = _localized_fields(workflow, language)

    def checklist_title(item: dict) -> str:
        title = item["title"]
        return copy.checklist.get(title) or (safe_text(title) if language == "english" else copy.original_checklist)

    pending = [checklist_title(item) for item in workflow["checklist"] if item["required"] and item["status"] == "PENDING"]
    waived = [checklist_title(item) for item in workflow["checklist"] if item["status"] == "WAIVED"]
    heading, next_heading, documents_heading, notes_heading = copy.headings

    if status == "DISPUTED":
        next_step = copy.next_if_paused
    elif status in {"SETTLED", "WITHDRAWN", "LAPSED"}:
        next_step = copy.next_if_closed
    elif status == "SUBMITTED_TO_INSTITUTION":
        next_step = copy.next_if_submitted
    else:
        next_step = copy.next_if_ready

    immediate_action = next_step.format(institution=institution)
    if status in {"PENDING", "IN_PROGRESS"} and pending:
        immediate_action = pending[0]

    sections = [
        f"**{heading}**",
        " · ".join(filter(None, (
            institution, safe_text(workflow["branch_name"]) if language == "english" else None, *fields.values(),
        ))),
        f"**{next_heading}**",
        immediate_action,
        f"**{documents_heading}**",
        "\n".join(f"- {item}" for item in pending) if pending else copy.no_pending,
    ]
    if waived:
        sections.extend([f"**{copy.waived}**", "\n".join(f"- {item}" for item in waived)])

    notes = []
    if handoff := safe_text(workflow["handoff_note"]):
        if language == "hinglish" or (
            language in NATIVE_SCRIPTS and any(native_script_quality(handoff, language)[:2])
        ):
            handoff = copy.original_handoff
        notes.append(f"**{copy.handoff}** · {handoff}")
    if any(nominee["is_minor"] for nominee in workflow["nominations"]):
        notes.append(copy.minor.format(institution=institution))
    if band := fields["value band"]:
        notes.append(copy.threshold.format(institution=institution, band=band))
    sections.extend([f"**{notes_heading}**", "\n".join(f"- {note}" for note in notes) if notes else copy.no_notes])

    if citations:
        sections.append(f"**{copy.sources}**")
        sections.append("\n".join(
            f"- [{copy.sources} {number}]({citation['source_url']})"
            for number, citation in enumerate(citations, start=1)
        ))
    return "\n\n".join(sections)
