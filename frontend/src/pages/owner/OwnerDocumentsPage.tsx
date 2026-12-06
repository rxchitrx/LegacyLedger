import React, { useEffect, useState } from "react";
import { CheckCircle2, Download, Trash2, Upload } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api, downloadDocument } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { humanLabel } from "../../utils/labels";
import type { ExtractionCandidate, Institution, OwnerAsset, OwnerDocument } from "../../types";

const DOCUMENT_TYPES = [
  "BANK_STATEMENT",
  "MUTUAL_FUND_CAS",
  "INSURANCE_POLICY",
  "FD_RECEIPT",
  "NOMINATION_FORM",
  "IDENTITY_PROOF",
];

const ASSET_TYPES = [
  "BANK_ACCOUNT",
  "MUTUAL_FUND",
  "INSURANCE",
  "FIXED_DEPOSIT",
  "DEMAT_EQUITY",
  "PPF_EPF",
];

interface DraftForm {
  institution_id: string;
  asset_type: string;
  raw_identifier: string;
}

function normalizeFields(raw: ExtractionCandidate["extracted_fields"]): Array<{ label: string; value: string; confidence?: number }> {
  if (Array.isArray(raw)) {
    return raw.map((item) => ({
      label: humanLabel(item.field),
      value: String(item.value ?? ""),
      confidence: item.confidence,
    }));
  }
  if (raw && typeof raw === "object") {
    return Object.entries(raw).map(([k, v]) => ({
      label: humanLabel(k),
      value: String(v ?? ""),
    }));
  }
  return [];
}

function buildInitialDraft(cand: ExtractionCandidate, institutions: Institution[]): DraftForm {
  const map: Record<string, string> = {};
  if (Array.isArray(cand.extracted_fields)) {
    for (const item of cand.extracted_fields) {
      if (item?.field) map[item.field] = String(item.value ?? "");
    }
  } else if (cand.extracted_fields && typeof cand.extracted_fields === "object") {
    for (const [k, v] of Object.entries(cand.extracted_fields)) {
      map[k] = String(v ?? "");
    }
  }
  const detectedType = String(cand.asset_type || map.asset_type || map.category || "BANK_ACCOUNT").toUpperCase();
  const matchedType = ASSET_TYPES.includes(detectedType) ? detectedType : "BANK_ACCOUNT";
  const detectedId = String(
    map.raw_identifier || map.account_number || map.folio_number || map.policy_number || ""
  );
  const detectedInst = String(map.institution || map.institution_name || "").toLowerCase();
  const matchedInst = institutions.find((i) => detectedInst && i.name.toLowerCase().includes(detectedInst));

  return {
    institution_id: String(matchedInst?.institution_id ?? institutions[0]?.institution_id ?? ""),
    asset_type: matchedType,
    raw_identifier: detectedId,
  };
}

export function OwnerDocumentsPage() {
  const [docs, setDocs] = useState<OwnerDocument[]>([]);
  const [assets, setAssets] = useState<OwnerAsset[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [candidates, setCandidates] = useState<ExtractionCandidate[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftForm>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [documentType, setDocumentType] = useState("BANK_STATEMENT");
  const [searchParams] = useSearchParams();
  const [selectedAssetIds, setSelectedAssetIds] = useState<number[]>(() => {
    const assetId = Number(searchParams.get("asset"));
    return assetId > 0 ? [assetId] : [];
  });
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [docList, estateRes, extList] = await Promise.all([
        api.listOwnerDocuments(),
        api.getOwnerEstate(),
        api.listExtractions(),
      ]);
      setDocs(docList);
      setAssets(estateRes.assets);
      setInstitutions(estateRes.institutions);
      setCandidates(extList);
      const nextDrafts: Record<string, DraftForm> = {};
      for (const c of extList) {
        nextDrafts[c.extraction_id] = buildInitialDraft(c, estateRes.institutions);
      }
      setDrafts(nextDrafts);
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
        res.extraction_id
          ? `Encrypted and saved document #${res.document_id}. Review the extracted fields below.`
          : `Encrypted and saved supporting document #${res.document_id}.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent, extractionId: string) => {
    e.preventDefault();
    const draft = drafts[extractionId];
    if (!draft) return;
    setBusyId(extractionId);
    setError(null);
    setNotice(null);
    try {
      await api.confirmExtraction(extractionId, {
        institution_id: Number(draft.institution_id),
        asset_type: draft.asset_type,
        raw_identifier: draft.raw_identifier.trim(),
      });
      setNotice("Saved to your official estate in PostgreSQL and cleared the temporary OCR draft.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Confirmation failed");
    } finally {
      setBusyId(null);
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
    if (!window.confirm(`Delete document #${docId}? Its encrypted file will also be removed.`)) return;
    setError(null);
    setNotice(null);
    try {
      await api.deleteOwnerDocument(docId);
      setNotice(`Deleted document #${docId}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          ENCRYPTED VAULT &amp; STATEMENT IMPORT
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Documents &amp; Imports</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          Upload bank or mutual-fund statements here. Files are encrypted with AES-256-GCM, and OCR drafts appear right below for your approval before saving to your estate.
        </p>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="underline ml-4">
            DISMISS
          </button>
        </div>
      )}

      {/* INLINE PENDING OCR IMPORTS (NO PAGE-HOPPING, NO RAW JSON DUMP) */}
      {candidates.length > 0 && (
        <div className="mb-8 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B]">
                Pending Statement Imports ({candidates.length})
              </h2>
              <p className="text-xs text-[#71717A]">
                Verify what OCR read from your uploaded statement, then click Save to Estate. Temporary drafts are deleted automatically after confirmation.
              </p>
            </div>
          </div>

          {candidates.map((cand) => {
            const draft = drafts[cand.extraction_id];
            const readableFields = normalizeFields(cand.extracted_fields);
            return (
              <div key={cand.extraction_id} className="card-ledger border-2 border-[#09090B]">
                <div className="px-5 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="font-semibold text-[#09090B]">Statement Draft</span>
                    <span className="font-mono text-[#71717A] ml-2">
                      from Document #{cand.pg_document_id} · {cand.engine}
                    </span>
                  </div>
                  <StatusBadge status={humanLabel(cand.status)} />
                </div>

                <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div>
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#52525B] mb-2">
                      What OCR Detected
                    </div>
                    {readableFields.length === 0 ? (
                      <div className="border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                        No fields could be auto-detected from this file — enter the details on the right to save it.
                      </div>
                    ) : (
                      <ul className="border border-[#E4E4E7] divide-y divide-[#E4E4E7] bg-[#FAFAFA]">
                        {readableFields.map((f, idx) => (
                          <li key={idx} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                            <span className="text-[#52525B]">{f.label}</span>
                            <span className="font-medium text-[#09090B]">
                              {f.value}
                              {f.confidence ? (
                                <span className="font-mono text-[10px] text-[#71717A] ml-2">
                                  ({Math.round(f.confidence * 100)}%)
                                </span>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {draft && (
                    <form onSubmit={(e) => handleConfirm(e, cand.extraction_id)} className="space-y-3">
                      <div className="font-mono text-[11px] uppercase tracking-wider text-[#52525B]">
                        Confirm Details to Save to Your Estate
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                            Institution
                          </label>
                          <select
                            required
                            value={draft.institution_id}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [cand.extraction_id]: { ...draft, institution_id: e.target.value } }))
                            }
                            className="input-ledger text-xs py-1.5"
                          >
                            {institutions.map((inst) => (
                              <option key={inst.institution_id} value={inst.institution_id}>
                                {inst.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                            Asset Type
                          </label>
                          <select
                            required
                            value={draft.asset_type}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [cand.extraction_id]: { ...draft, asset_type: e.target.value } }))
                            }
                            className="input-ledger text-xs py-1.5"
                          >
                            {ASSET_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {humanLabel(t)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                          Account / Folio / Policy Number
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          value={draft.raw_identifier}
                          onChange={(e) =>
                            setDrafts((p) => ({ ...p, [cand.extraction_id]: { ...draft, raw_identifier: e.target.value } }))
                          }
                          placeholder="Enter the full identifier"
                          className="input-ledger font-mono text-xs py-1.5"
                        />
                        <p className="mt-1 text-[11px] text-[#71717A]">
                          Enter the full unmasked number from your original document (not XXXX-…).
                        </p>
                      </div>
                      <button type="submit" disabled={busyId === cand.extraction_id} className="btn-primary w-full">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {busyId === cand.extraction_id ? "SAVING TO ESTATE..." : "CONFIRM & SAVE TO ESTATE"}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* UPLOAD FORM + VAULT TABLE */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleUpload} className="card-ledger p-5 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            Upload Statement or Proof
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Document Type
            </label>
            <select
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              className="input-ledger text-xs"
            >
              {DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {humanLabel(t)}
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
                Link to Existing Assets (Optional)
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
                    <span className="truncate">
                      {a.institution_name} · {humanLabel(a.asset_type)} ({a.account_mask})
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button type="submit" disabled={uploading || !file} className="btn-primary w-full">
            <Upload className="h-3.5 w-3.5" />
            {uploading ? "ENCRYPTING & SCANNING..." : "UPLOAD & SCAN STATEMENT"}
          </button>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
            Encrypted Vault Files ({docs.length})
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">LOADING VAULT...</div>
          ) : docs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#71717A]">
              No documents uploaded yet. Upload a statement on the left to encrypt and scan it.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">File</th>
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
                          Document #{doc.document_id}
                        </div>
                      </td>
                      <td className="py-3 px-4">{humanLabel(doc.document_type)}</td>
                      <td className="py-3 px-4 font-mono text-[#52525B]">
                        {doc.asset_ids.length > 0 ? doc.asset_ids.map((id) => `#${id}`).join(", ") : "—"}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#71717A] tabular-nums">
                        {doc.uploaded_at ? new Date(doc.uploaded_at).toLocaleString() : "—"}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button type="button" onClick={() => handleDownload(doc)} className="btn-ghost" title="Decrypt & Download">
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => handleDelete(doc.document_id)} className="btn-ghost" title="Delete Document">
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
