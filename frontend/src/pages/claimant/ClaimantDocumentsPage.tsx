import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { DocumentActions } from "../../components/DocumentPreviewModal";
import { ErrorBanner } from "../../components/ErrorBanner";
import { useI18n } from "../../i18n";
import type { ClaimantAssetRow, ClaimantDocument } from "../../types";

export function AssetProvenance({ asset }: { asset: ClaimantAssetRow }) {
  const { t, formatDate } = useI18n();
  return (
    <p className="mt-1 text-xs text-zinc-600">
      {t("common.fromOwner", { owner: asset.owner_name })} · {t("common.releasedOn", { date: formatDate(asset.released_at) })}
    </p>
  );
}

export function AssetReleasedDocuments({ asset }: { asset: ClaimantAssetRow }) {
  const { t, label } = useI18n();
  return (
    <div className="mt-3 min-w-56 space-y-2">
      <p className="text-xs font-semibold">
        {t("nav.releasedDocuments")}{" "}
        <span className="bg-emerald-50 px-1.5 py-0.5 text-emerald-900">{asset.linked_doc_count}</span>
        <span className="ml-2 font-normal text-zinc-600">{t("claimantDocs.unlockedUponRelease")}</span>
      </p>
      {asset.released_documents.map((file) => (
        <div key={file.document_id} className="rounded-sm border border-zinc-200 bg-white p-2 text-xs">
          <p className="break-all font-medium">{file.filename}</p>
          <p className="mb-1 text-[11px] text-zinc-600">
            {label(file.document_type)} ·{" "}
            {file.source_kind === "OWNER_VAULT"
              ? t("claimantDocs.releasedFromOwnerVault", { owner: asset.owner_name })
              : label(file.source_kind)}
          </p>
          <DocumentActions file={{ ...file, owner_name: asset.owner_name, released_at: asset.released_at }} />
        </div>
      ))}
    </div>
  );
}

export function ClaimantDocumentsPage() {
  const { t, label, formatDate } = useI18n();
  const [files, setFiles] = useState<ClaimantDocument[]>([]);
  const [assetFilter, setAssetFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getMyClaimantDocuments().then(setFiles)
      .catch((err) => setError(err instanceof Error ? err.message : t("claimantDocs.loadError")))
      .finally(() => setLoading(false));
  }, [t]);

  const assets = new Map(files.flatMap((file) => file.assets.map((asset) => [asset.asset_id, asset] as const)));
  const visible = files.filter((file) => (!sourceFilter || file.source_kind === sourceFilter)
    && (!assetFilter || file.assets.some((asset) => String(asset.asset_id) === assetFilter)));

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">{t("nav.releasedDocuments")}</h1>
      <p className="border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
        {t("claimantDocs.intro")}
      </p>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      <div className="flex flex-wrap gap-4">
        <label className="text-sm">{t("claimantDocs.assetFilter")}
          <select aria-label={t("claimantDocs.assetFilter")} className="input-ledger mt-1" value={assetFilter} onChange={(event) => setAssetFilter(event.target.value)}>
            <option value="">{t("claimantDocs.allAssets")}</option>
            {[...assets.values()].map((asset) => <option key={asset.asset_id} value={asset.asset_id}>{asset.institution_name} · {asset.account_mask}</option>)}
          </select>
        </label>
        <label className="text-sm">{t("claimantDocs.sourceFilter")}
          <select aria-label={t("claimantDocs.sourceFilter")} className="input-ledger mt-1" value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
            <option value="">{t("claimantDocs.allSources")}</option>
            {["OWNER_VAULT", "RELEASE_CERTIFICATE", "CLAIMANT_PROOF"].map((source) =>
              <option key={source} value={source}>{label(source)}</option>)}
          </select>
        </label>
      </div>
      {loading ? <p role="status">{t("claimantDocs.loading")}</p> : visible.length === 0 ? (
        <p className="text-sm text-zinc-600">{files.length ? t("claimantDocs.noMatch") : t("claimantDocs.empty")}</p>
      ) : (
        <ul className="divide-y divide-zinc-200 card-ledger">
          {visible.map((file) => (
            <li key={file.document_id} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0 space-y-1">
                <h2 className="break-all font-medium">{file.filename}</h2>
                <p className="text-sm text-zinc-600">{label(file.document_type)} · {label(file.source_kind)}</p>
                <p className="text-xs text-zinc-600">
                  {t("common.fromOwner", { owner: file.owner_name ?? "" })} · {t("common.releasedOn", { date: formatDate(file.released_at) })} · {t("common.uploadedBy", { name: file.uploader_name ?? "" })}
                </p>
                <div className="flex flex-wrap gap-2 text-xs">
                  {file.assets.map((asset) => (
                    <Link key={asset.workflow_id} className="underline" to={`/claimant/workflows/${asset.workflow_id}`}>
                      {asset.institution_name} · {asset.account_mask}
                    </Link>
                  ))}
                </div>
              </div>
              <DocumentActions file={file} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
