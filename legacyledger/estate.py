from fastapi import HTTPException

from legacyledger.auth import lock_active_account

EDITABLE_ESTATE_STATUSES = {"ACTIVE", "DISPUTED"}


def lock_editable_estate(cur, owner_person_id: int) -> int:
    cur.execute("SELECT account_id FROM person WHERE person_id = %s", (owner_person_id,))
    row = cur.fetchone()
    if row and row[0] is not None:
        lock_active_account(cur, row[0])
    cur.execute(
        "SELECT estate_id, status FROM estate_profile WHERE owner_person_id = %s FOR UPDATE",
        (owner_person_id,),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Set up your asset vault first.")
    estate_id, status = row
    if status not in EDITABLE_ESTATE_STATUSES:
        raise HTTPException(status_code=409, detail="Asset vault changes are locked during and after release.")
    return estate_id


def require_estate_assets(cur, estate_id: int, asset_ids: list[int]) -> None:
    if not asset_ids:
        return
    cur.execute("SELECT asset_id FROM asset WHERE estate_id = %s AND asset_id = ANY(%s)", (estate_id, asset_ids))
    if {row[0] for row in cur.fetchall()} != set(asset_ids):
        raise HTTPException(status_code=404, detail="One or more assets are not in your asset vault.")
