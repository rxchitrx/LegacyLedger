import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { DocumentActions, releaseDate } from "../../components/DocumentPreviewModal";
import { ErrorBanner } from "../../components/ErrorBanner";
import type { ClaimantAssetRow, ClaimantDocument } from "../../types";
import { humanLabel } from "../../utils/labels";

export function AssetProvenance({ asset }: { asset: ClaimantAssetRow }) {
  return <p className="mt-1 text-xs text-zinc-600">From {asset.owner_name} · Released {releaseDate(asset.released_at)}</p>;
}

export function AssetReleasedDocuments({ asset }: { asset: ClaimantAssetRow }) {
  return (
    <div className="mt-3 min-w-56 space-y-2">
      <p className="text-xs font-semibold">
        Released Documents{" "}
        <span className="bg-emerald-50 px-1.5 py-0.5 text-emerald-900">{asset.linked_doc_count}</span>
        <span className="ml-2 font-normal text-zinc-600">Unlocked upon approved release</span>
      </p>
      {asset.released_documents.map((file) => (
        <div key={file.document_id} className="rounded-sm border border-zinc-200 bg-white p-2 text-xs">
          <p className="break-all font-medium">{file.filename}</p>
          <p className="mb-1 text-[11px] text-zinc-600">
            {humanLabel(file.document_type)} ·{" "}
            {file.source_kind === "OWNER_VAULT" ? `Released from ${asset.owner_name}’s vault` : humanLabel(file.source_kind)}
          </p>
          <DocumentActions file={{ ...file, owner_name: asset.owner_name, released_at: asset.released_at }} />
        </div>
      ))}
    </div>
  );
}

export function ClaimantDocumentsPage() {
  const [files, setFiles] = useState<ClaimantDocument[]>([]);
  const [assetFilter, setAssetFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getMyClaimantDocuments().then(setFiles)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load documents."))
      .finally(() => setLoading(false));
  }, []);

  const assets = new Map(files.flatMap((file) => file.assets.map((asset) => [asset.asset_id, asset] as const)));
  const visible = files.filter((file) => (!sourceFilter || file.source_kind === sourceFilter)
    && (!assetFilter || file.assets.some((asset) => String(asset.asset_id) === assetFilter)));

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Released Documents</h1>
      <p className="border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
        The encrypted files from the owner’s vault and the release certificate were unlocked for you when the asset release was approved.
        Proofs you upload to your claims are available here too.
      </p>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      <div className="flex flex-wrap gap-4">
        <label className="text-sm">Asset
          <select aria-label="Asset" className="input-ledger mt-1" value={assetFilter} onChange={(event) => setAssetFilter(event.target.value)}>
            <option value="">All assets</option>
            {[...assets.values()].map((asset) => <option key={asset.asset_id} value={asset.asset_id}>{asset.institution_name} · {asset.account_mask}</option>)}
          </select>
        </label>
        <label className="text-sm">Source
          <select aria-label="Source" className="input-ledger mt-1" value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
            <option value="">All sources</option>
            {["OWNER_VAULT", "RELEASE_CERTIFICATE", "CLAIMANT_PROOF"].map((source) =>
              <option key={source} value={source}>{humanLabel(source)}</option>)}
          </select>
        </label>
      </div>
      {loading ? <p role="status">Loading documents…</p> : visible.length === 0 ? (
        <p className="text-sm text-zinc-600">{files.length ? "No documents match these filters." : "No documents are available yet."}</p>
      ) : (
        <ul className="divide-y divide-zinc-200 card-ledger">
          {visible.map((file) => (
            <li key={file.document_id} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0 space-y-1">
                <h2 className="break-all font-medium">{file.filename}</h2>
                <p className="text-sm text-zinc-600">{humanLabel(file.document_type)} · {humanLabel(file.source_kind)}</p>
                <p className="text-xs text-zinc-600">From {file.owner_name} · Released {releaseDate(file.released_at)} · Uploaded by {file.uploader_name}</p>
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
