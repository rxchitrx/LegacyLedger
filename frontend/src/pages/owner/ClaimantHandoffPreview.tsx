import { AssetMetadataDetails } from "../../components/AssetDetails";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import type { OwnerDocument, OwnerEstateResponse } from "../../types";

export type HandoffFixTab = "documents" | "nominations" | "designations";

export function ClaimantHandoffPreview({ data, documents, onClose, onFix }: {
  data: OwnerEstateResponse;
  documents: OwnerDocument[];
  onClose: () => void;
  onFix: (assetId: number, tab: HandoffFixTab) => void;
}) {
  const { t, label } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [claimantId, setClaimantId] = useState("");
  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  const claimants = new Map(data.designations.map((row) => [row.claimant_person_id, row.claimant_name]));
  const preview = data.assets.flatMap((asset) => {
    const assignments = data.designations.filter((row) => row.asset_id === asset.asset_id
      && (!claimantId || String(row.claimant_person_id) === claimantId));
    if (claimantId && !assignments.length) return [];
    const missing: { text: string; tab: HandoffFixTab }[] = [];
    if (!asset.has_claimant) missing.push({ text: t("handoffPreview.missingClaimant"), tab: "designations" });
    if (asset.documentation_status !== "READY") missing.push({ text: t("handoffPreview.missingDocs"), tab: "documents" });
    if (asset.missing_checklist) missing.push({ text: t("handoffPreview.missingChecklist"), tab: "designations" });
    return [{
      asset, assignments, missing,
      linked: documents.filter((file) => file.asset_ids.includes(asset.asset_id)),
    }];
  });

  return (
    <dialog ref={dialog} className="ledger-dialog p-5" aria-labelledby={heading}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={heading} className="text-lg font-semibold">{t("handoffPreview.title")}</h2>
          <p className="text-sm text-zinc-600">{t("handoffPreview.subtitle")}</p>
        </div>
        <button type="button" className="btn-ghost" autoFocus onClick={onClose}>{t("common.close")}</button>
      </header>
      <label className="mt-4 block max-w-xs text-sm">{t("handoffPreview.claimantFilter")}
        <select aria-label={t("handoffPreview.claimantFilter")} className="input-ledger mt-1" value={claimantId} onChange={(event) => setClaimantId(event.target.value)}>
          <option value="">{t("handoffPreview.allClaimants")}</option>
          {[...claimants].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {([false, true] as const).map((held) => {
        const entries = preview.filter((row) => Boolean(row.missing.length) === held);
        return (
          <section key={String(held)} className="mt-5 space-y-2">
            <h3 className="font-semibold">{held ? t("handoffPreview.heldHeading") : t("handoffPreview.unlockHeading")}</h3>
            {!entries.length && <p className="text-sm text-zinc-600">{held ? t("handoffPreview.noHeld") : t("handoffPreview.noReady")}</p>}
            {entries.map(({ asset, assignments, missing, linked }) => (
              <article key={asset.asset_id} className={`border p-3 text-sm ${held ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
                <h4 className="font-semibold">{asset.institution_name} · {label(asset.asset_type)} · {asset.account_mask}</h4>
                {assignments.map((row) => <p key={row.claimant_person_id}>{row.claimant_name} · {label(row.claim_route)}</p>)}
                {held ? (
                  <ul className="mt-2 space-y-1">
                    {missing.map(({ text, tab }) => (
                      <li key={text}>
                        {text}{" "}
                        {data.estate?.can_edit && (
                          <button type="button" className="underline" onClick={() => onFix(asset.asset_id, tab)}>
                            {tab === "documents" ? t("handoffPreview.openDocs") : t("handoffPreview.reviewClaimantAccess")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <>
                    <p className="mt-2 font-medium">{t("handoffPreview.docsToBeReleased")}</p>
                    <ul className="list-inside list-disc">
                      {linked.map((file) => <li key={file.document_id}>{file.filename || label(file.document_type)}</li>)}
                      <li>{t("handoffPreview.deathCertItem")}</li>
                    </ul>
                    <div className="mt-2"><AssetMetadataDetails asset={asset} /></div>
                    <p className="mt-2 whitespace-pre-wrap break-words">
                      <strong>{t("workflow.handoffInstructions")}</strong> · {asset.handoff_note || t("packet.noInstructions")}
                    </p>
                  </>
                )}
                {asset.missing_nomination_detail && (
                  <p className="mt-2 text-xs">
                    {t("handoffPreview.missingNomination")}{" "}
                    {data.estate?.can_edit && (
                      <button type="button" className="underline" onClick={() => onFix(asset.asset_id, "nominations")}>
                        {t("handoffPreview.reviewNominations")}
                      </button>
                    )}
                  </p>
                )}
              </article>
            ))}
          </section>
        );
      })}
    </dialog>
  );
}
