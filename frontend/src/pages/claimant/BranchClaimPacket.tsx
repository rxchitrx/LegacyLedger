import { createPortal } from "react-dom";
import { releaseDate } from "../../components/DocumentPreviewModal";
import type { WorkflowDetail } from "../../types";
import { humanLabel } from "../../utils/labels";

export function OwnershipAndNominations({ detail }: { detail: WorkflowDetail }) {
  return (
    <>
      <div>
        <h3 className="font-semibold">Ownership shares</h3>
        <ul>
          {detail.ownership_shares.map((holder) => (
            <li key={holder.person_id}>{holder.display_name} · {Number(holder.ownership_share)}%</li>
          ))}
          {!detail.ownership_shares.length && <li>No ownership shares recorded.</li>}
        </ul>
      </div>
      <div>
        <h3 className="font-semibold">Registered nominees</h3>
        <ul>
          {detail.nominations.map((nominee) => (
            <li key={nominee.nominee_person_id}>
              {nominee.nominee_name} · {Number(nominee.allocation_pct)}%
              {nominee.is_minor && " · Minor"}
              {nominee.appointee_name && ` · Adult appointee ${nominee.appointee_name}`}
            </li>
          ))}
          {!detail.nominations.length && <li>No nominees recorded.</li>}
        </ul>
      </div>
    </>
  );
}

export function BranchClaimPacket({ detail }: { detail: WorkflowDetail }) {
  return createPortal(
    <article className="branch-claim-packet">
      <h1>Branch Claim Packet</h1>
      <p>{detail.institution_name} · {humanLabel(detail.asset_type)} · {detail.account_mask}</p>
      <p>From {detail.owner_name} · Released {releaseDate(detail.released_at)}</p>
      <p>Claim route · {humanLabel(detail.claim_route)} · {humanLabel(detail.status)}</p>
      <h2>Handoff Instructions</h2>
      <p>{detail.handoff_note || "No instructions recorded."}</p>
      <h2>Ownership &amp; Nominations</h2>
      <OwnershipAndNominations detail={detail} />
      <h2>Checklist</h2>
      <ul>
        {detail.checklist.map((item) => <li key={item.item_id}>{item.title} · {humanLabel(item.status)}</li>)}
      </ul>
      <h2>Branch Notes</h2>
      {detail.corrections.map((note) => <p key={note.correction_id}>{note.proposed_note}</p>)}
      {!detail.corrections.length && <p>No branch notes recorded.</p>}
      <h2>Released Documents</h2>
      <ul>
        {detail.documents.map((file) => <li key={file.document_id}>{file.filename} · {humanLabel(file.source_kind)}</li>)}
      </ul>
      <h2>Claimant Uploads</h2>
      <ul>
        {detail.claimant_documents.map((file) => <li key={file.document_id}>{file.filename} · {humanLabel(file.document_type)}</li>)}
        {!detail.claimant_documents.length && <li>No claim proofs uploaded.</li>}
      </ul>
    </article>,
    document.body,
  );
}
