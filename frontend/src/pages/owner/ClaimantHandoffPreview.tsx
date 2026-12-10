import { AssetMetadataDetails } from "../../components/AssetDetails";
import { useEffect, useId, useRef, useState } from "react";
import type { OwnerDocument, OwnerEstateResponse } from "../../types";
import { humanLabel } from "../../utils/labels";

export type HandoffFixTab = "documents" | "nominations" | "designations";

export function ClaimantHandoffPreview({ data, documents, onClose, onFix }: {
  data: OwnerEstateResponse;
  documents: OwnerDocument[];
  onClose: () => void;
  onFix: (assetId: number, tab: HandoffFixTab) => void;
}) {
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
    const missing: { label: string; tab: HandoffFixTab }[] = [];
    if (!asset.has_claimant) missing.push({ label: "No claimant was assigned before release.", tab: "designations" });
    if (asset.documentation_status !== "READY") missing.push({ label: "Supporting documents are incomplete.", tab: "documents" });
    if (asset.missing_checklist) missing.push({ label: "There is no checklist for the recorded claim route.", tab: "designations" });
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
          <h2 id={heading} className="text-lg font-semibold">Preview Claimant View</h2>
          <p className="text-sm text-zinc-600">Based on your current assets and assignments. Files unlock after an approved release.</p>
        </div>
        <button type="button" className="btn-ghost" autoFocus onClick={onClose}>Close</button>
      </header>
      <label className="mt-4 block max-w-xs text-sm">Claimant
        <select aria-label="Claimant" className="input-ledger mt-1" value={claimantId} onChange={(event) => setClaimantId(event.target.value)}>
          <option value="">All claimants</option>
          {[...claimants].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      {([false, true] as const).map((held) => {
        const entries = preview.filter((row) => Boolean(row.missing.length) === held);
        return (
          <section key={String(held)} className="mt-5 space-y-2">
            <h3 className="font-semibold">{held ? "Held Assets (Deferred)" : "Assets That Will Unlock"}</h3>
            {!entries.length && <p className="text-sm text-zinc-600">{held ? "No held assets for this selection." : "No assets ready to unlock."}</p>}
            {entries.map(({ asset, assignments, missing, linked }) => (
              <article key={asset.asset_id} className={`border p-3 text-sm ${held ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50"}`}>
                <h4 className="font-semibold">{asset.institution_name} · {humanLabel(asset.asset_type)} · {asset.account_mask}</h4>
                {assignments.map((row) => <p key={row.claimant_person_id}>{row.claimant_name} · {humanLabel(row.claim_route)}</p>)}
                {held ? (
                  <ul className="mt-2 space-y-1">
                    {missing.map(({ label, tab }) => <li key={label}>{label} {data.estate?.can_edit &&
                      <button type="button" className="underline" onClick={() => onFix(asset.asset_id, tab)}>{tab === "documents" ? "Open documents" : "Review claimant access"}</button>}</li>)}
                  </ul>
                ) : (
                  <>
                    <p className="mt-2 font-medium">Documents to be released</p>
                    <ul className="list-inside list-disc">
                      {linked.map((file) => <li key={file.document_id}>{file.filename || humanLabel(file.document_type)}</li>)}
                      <li>Death certificate from the approved release request</li>
                    </ul>
                    <div className="mt-2"><AssetMetadataDetails asset={asset} /></div>
                    <p className="mt-2 whitespace-pre-wrap break-words"><strong>Handoff instructions</strong> · {asset.handoff_note || "None recorded."}</p>
                  </>
                )}
                {asset.missing_nomination_detail && (
                  <p className="mt-2 text-xs">A nominee route is missing a matching nomination. {data.estate?.can_edit &&
                    <button type="button" className="underline" onClick={() => onFix(asset.asset_id, "nominations")}>Review nominations</button>}</p>
                )}
              </article>
            ))}
          </section>
        );
      })}
    </dialog>
  );
}
