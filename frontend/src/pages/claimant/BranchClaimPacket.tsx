import { AssetMetadataDetails } from "../../components/AssetDetails";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n";
import type { WorkflowDetail } from "../../types";

export function OwnershipAndNominations({ detail }: { detail: WorkflowDetail }) {
  const { t } = useI18n();
  return (
    <>
      <div>
        <h3 className="font-semibold">{t("packet.ownershipShares")}</h3>
        <ul>
          {detail.ownership_shares.map((holder) => (
            <li key={holder.person_id}>{holder.display_name} · {Number(holder.ownership_share)}%</li>
          ))}
          {!detail.ownership_shares.length && <li>{t("packet.noOwnershipShares")}</li>}
        </ul>
      </div>
      <div>
        <h3 className="font-semibold">{t("packet.registeredNominees")}</h3>
        <ul>
          {detail.nominations.map((nominee) => (
            <li key={nominee.nominee_person_id}>
              {nominee.nominee_name} · {Number(nominee.allocation_pct)}%
              {nominee.is_minor && ` · ${t("packet.minor")}`}
              {nominee.appointee_name && ` · ${t("packet.adultAppointee", { name: nominee.appointee_name })}`}
            </li>
          ))}
          {!detail.nominations.length && <li>{t("packet.noNominees")}</li>}
        </ul>
      </div>
    </>
  );
}

export function ClaimThresholdHint({ detail }: { detail: WorkflowDetail }) {
  const { t } = useI18n();
  if (detail.claim_route !== "LEGAL_HEIR" && !detail.value_band) return null;

  const hints: Record<string, string> = {
    BANK_ACCOUNT: t("packet.thresholdBank"),
    FIXED_DEPOSIT: t("packet.thresholdBank"),
    MUTUAL_FUND: t("packet.thresholdMf"),
    PPF_EPF: t("packet.thresholdPpf"),
  };
  const hint = hints[detail.asset_type];
  return (
    <p className="text-xs text-zinc-600">
      {hint ? `${hint} ${t("packet.thresholdAbove")}` : t("packet.thresholdGeneric")}
    </p>
  );
}

export function BranchClaimPacket({ detail }: { detail: WorkflowDetail }) {
  const { t, label, checklistTitle, formatDate } = useI18n();
  return createPortal(
    <article className="branch-claim-packet">
      <h1>{t("packet.title")}</h1>
      <p>{detail.institution_name} · {label(detail.asset_type)} · {detail.account_mask}</p>
      <p>{t("common.fromOwner", { owner: detail.owner_name })} · {t("common.releasedOn", { date: formatDate(detail.released_at) })}</p>
      <p>{t("packet.claimRoute")} · {label(detail.claim_route)} · {label(detail.status)}</p>
      <AssetMetadataDetails asset={detail} />
      <ClaimThresholdHint detail={detail} />
      <h2>{t("workflow.handoffInstructions")}</h2>
      <p>{detail.handoff_note || t("packet.noInstructions")}</p>
      <h2>{t("workflow.ownershipAndNominations")}</h2>
      <OwnershipAndNominations detail={detail} />
      <h2>{t("packet.checklist")}</h2>
      <ul>
        {detail.checklist.map((item) => <li key={item.item_id}>{checklistTitle(item.title)} · {label(item.status)}</li>)}
      </ul>
      <h2>{t("packet.branchNotes")}</h2>
      {detail.corrections.map((note) => <p key={note.correction_id}>{note.proposed_note}</p>)}
      {!detail.corrections.length && <p>{t("packet.noBranchNotes")}</p>}
      <h2>{t("packet.releasedDocuments")}</h2>
      <ul>
        {detail.documents.map((file) => <li key={file.document_id}>{file.filename} · {label(file.source_kind)}</li>)}
      </ul>
      <h2>{t("packet.claimantUploads")}</h2>
      <ul>
        {detail.claimant_documents.map((file) => <li key={file.document_id}>{file.filename} · {label(file.document_type)}</li>)}
        {!detail.claimant_documents.length && <li>{t("packet.noClaimProofs")}</li>}
      </ul>
    </article>,
    document.body,
  );
}
