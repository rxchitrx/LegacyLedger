import { AssetMetadataDetails } from "../../components/AssetDetails";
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

export function ClaimThresholdHint({ detail }: { detail: WorkflowDetail }) {
  if (detail.claim_route !== "LEGAL_HEIR" && !detail.value_band) return null;

  // RBI deceased-customer directions, July 2026 SEBI transmission circular, and India Post Form 11.
  const hints: Record<string, string> = {
    BANK_ACCOUNT: "RBI simplified claims for eligible bank deposits use a threshold of ₹15 lakh (₹5 lakh at co-operative banks).",
    FIXED_DEPOSIT: "RBI simplified claims for eligible bank deposits use a threshold of ₹15 lakh (₹5 lakh at co-operative banks).",
    MUTUAL_FUND: "Simplified mutual fund transmission documentation applies up to ₹10 lakh for statement-of-account holdings and ₹30 lakh for demat holdings.",
    PPF_EPF: "For Post Office PPF, eligible claims without a nominee can use simplified paperwork up to ₹5 lakh. EPF has separate rules.",
  };
  const hint = hints[detail.asset_type];
  return (
    <p className="text-xs text-zinc-600">
      {hint} {hint ? "Above the applicable threshold, the institution may require a succession certificate, probate or other legal evidence." :
        "Ask the institution for its legal-heir documentation threshold and whether you need a succession certificate or probate."}
    </p>
  );
}

export function BranchClaimPacket({ detail }: { detail: WorkflowDetail }) {
  return createPortal(
    <article className="branch-claim-packet">
      <h1>Branch Claim Packet</h1>
      <p>{detail.institution_name} · {humanLabel(detail.asset_type)} · {detail.account_mask}</p>
      <p>From {detail.owner_name} · Released {releaseDate(detail.released_at)}</p>
      <p>Claim route · {humanLabel(detail.claim_route)} · {humanLabel(detail.status)}</p>
      <AssetMetadataDetails asset={detail} />
      <ClaimThresholdHint detail={detail} />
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
