import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Trash2, Upload } from "lucide-react";
import { api, downloadDocument } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import type { OwnerAsset, OwnerDocument } from "../../types";

const DOCUMENT_TYPES = [
  "BANK_STATEMENT",
  "MUTUAL_FUND_CAS",
  "INSURANCE_POLICY",
  "FD_RECEIPT",
  "NOMINATION_FORM",
  "IDENTITY_PROOF",
];

export function OwnerDocumentsPage() {
  const [docs, setDocs] = useState<OwnerDocument[]>([]);
  const [assets, setAssets] = useState<OwnerAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [documentType, setDocumentType] = useState("BANK_STATEMENT");
  const [selectedAssetIds, setSelectedAssetIds] = useState<number[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadData = async () => {
    try {
      const [docList, estateRes] = await Promise.all([
        api.listOwnerDocuments(),
        api.getOwnerEstate(),
      ]);
      setDocs(docList);
      setAssets(estateRes.assets);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const toggleAsset = (assetId: number) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("document_type", documentType);
      fd.append("asset_ids", selectedAssetIds.join(","));
      fd.append("file", file);

      const res = await api.uploadDocument(fd);
      setFile(null);
      setSelectedAssetIds([]);
      setNotice(
        `Encrypted and stored document #${res.document_id} (version ${res.version_id}). Extraction candidate ${res.extraction_id} queued via ${res.engine}.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (doc: OwnerDocument) => {
    setError(null);
    try {
      await downloadDocument(doc.document_id, doc.filename || undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
    }
  };

  const handleDelete = async (docId: number) => {
    if (!window.confirm(`Delete document #${docId}? This also removes its encrypted vault object.`)) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await api.deleteOwnerDocument(docId);
      setNotice(`Deleted document #${docId} and purged encrypted vault object.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          AES-256-GCM ENCRYPTED VAULT
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Documents Vault</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs flex flex-wrap items-center justify-between gap-2">
          <span>{notice}</span>
          <Link to="/owner/extractions" className="underline font-semibold">
            REVIEW EXTRACTIONS →
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleUpload} className="card-ledger p-5 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            Upload Document
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Document Type
            </label>
            <select
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              className="input-ledger font-mono text-xs"
            >
              {DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              File (.pdf, .png, .jpg, .txt · Max 10 MB)
            </label>
            <input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="input-ledger text-xs"
            />
          </div>

          {assets.length > 0 && (
            <div>
              <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1.5">
                Link to Assets (Optional)
              </label>
              <div className="max-h-40 overflow-y-auto border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                {assets.map((a) => (
                  <label
                    key={a.asset_id}
                    className="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-[#F8F8F9] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedAssetIds.includes(a.asset_id)}
                      onChange={() => toggleAsset(a.asset_id)}
                    />
                    <span className="font-mono text-[#71717A]">#{a.asset_id}</span>
                    <span className="truncate">
                      {a.asset_type} ({a.account_mask})
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button type="submit" disabled={uploading || !file} className="btn-primary w-full">
            <Upload className="h-3.5 w-3.5" />
            {uploading ? "ENCRYPTING & UPLOADING..." : "UPLOAD TO VAULT"}
          </button>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
            Stored Documents ({docs.length})
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">LOADING VAULT...</div>
          ) : docs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#71717A]">
              No documents uploaded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">Document</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Linked Assets</th>
                    <th className="py-2.5 px-4">Uploaded</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {docs.map((doc) => (
                    <tr key={doc.document_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#09090B]">
                          {doc.filename || `document_${doc.document_id}`}
                        </div>
                        <div className="font-mono text-[10px] text-[#71717A]">
                          #{doc.document_id} {doc.version_id ? `· ${doc.version_id}` : ""}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono">{doc.document_type}</td>
                      <td className="py-3 px-4 font-mono text-[#52525B]">
                        {doc.asset_ids.length > 0
                          ? doc.asset_ids.map((id) => `#${id}`).join(", ")
                          : "—"}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#71717A] tabular-nums">
                        {doc.uploaded_at
                          ? new Date(doc.uploaded_at).toLocaleString()
                          : "—"}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDownload(doc)}
                            className="btn-ghost"
                            title="Decrypt & Download"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(doc.document_id)}
                            className="btn-ghost"
                            title="Delete Document"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}