import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { DocumentActions } from "../../components/DocumentPreviewModal";
import type { OwnerAsset, OwnerDocument } from "../../types";
import { humanLabel } from "../../utils/labels";

export function OwnerAssetDocuments({ asset, documents, frozen, onChange }: {
  asset: OwnerAsset;
  documents: OwnerDocument[];
  frozen: boolean;
  onChange: () => Promise<void>;
}) {
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linked = documents.filter((file) => file.asset_ids.includes(asset.asset_id));
  const available = documents.filter((file) => !file.asset_ids.includes(asset.asset_id));

  async function change(documentId: number, link: boolean) {
    setBusy(true);
    setError("");
    try {
      await api.setDocumentLink(documentId, asset.asset_id, link);
      if (link) setSelection("");
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the document link.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selection) void change(Number(selection), true);
  }

  return (
    <section className="max-w-2xl space-y-3">
      <h3 className="font-semibold">Linked Documents ({linked.length})</h3>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {linked.length === 0 && <p className="text-sm text-zinc-600">No vault documents linked to this asset.</p>}
      <ul className="divide-y divide-zinc-200">
        {linked.map((file) => (
          <li key={file.document_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
            <div className="min-w-0"><p className="break-all font-medium">{file.filename || humanLabel(file.document_type)}</p>
              <p className="text-zinc-600">{humanLabel(file.document_type)}
                {file.version_count > 1 && <span className="ml-2 rounded border border-zinc-200 px-1.5">v{file.version_count} · {file.version_count} versions</span>}
              </p></div>
            <div className="flex flex-wrap gap-1">
              <DocumentActions file={{ ...file, source_kind: "OWNER_VAULT" }} />
              <button type="button" disabled={busy || frozen} className="btn-ghost text-xs text-red-700"
                onClick={() => { if (window.confirm("Unlink this document from the asset? The file will stay in your vault.")) void change(file.document_id, false); }}>Unlink</button>
            </div>
          </li>
        ))}
      </ul>
      {!frozen && (
        <div className="space-y-3">
          <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
            <label className="text-xs">Link an existing vault document
              <select className="input-ledger mt-1" value={selection} onChange={(event) => setSelection(event.target.value)}>
                <option value="">{available.length ? "Choose a vault document" : "No other vault documents"}</option>
                {available.map((file) => <option key={file.document_id} value={file.document_id}>{file.filename || humanLabel(file.document_type)}</option>)}
              </select>
            </label>
            <button className="btn-secondary text-xs" type="submit" disabled={!selection || busy}>Link document</button>
          </form>
          <Link className="btn-primary inline-flex text-xs" to={`/owner/documents?asset=${asset.asset_id}`}>Upload new document</Link>
        </div>
      )}
    </section>
  );
}
