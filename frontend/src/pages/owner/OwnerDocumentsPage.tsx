import { AssetMetadataInputs } from "../../components/AssetDetails";
import { InstitutionCreator } from "./InstitutionCreator";
import { DocumentActions } from "../../components/DocumentPreviewModal";
import React, { useEffect, useState } from "react";
import { CheckCircle2, Trash2, Upload } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api, OWNER_RELEASE_VETOED } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { useI18n } from "../../i18n";
import type { AssetMetadata, DocumentVersion, ExtractionCandidate, Institution, OwnerAsset, OwnerDocument } from "../../types";

const DOCUMENT_TYPES = [
  "AUTO",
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
  metadata: AssetMetadata;
  suggestedInstitution: string;
}

function institutionKey(name: string) {
  const key = name.trim().toLowerCase().replace(/\s+(?:ltd\.?|limited)$/, "").replace(/\s+/g, " ");
  return ({
    sbi: "state bank of india",
    pnb: "punjab national bank",
    lic: "lic of india",
    "post office": "india post",
  } as Record<string, string>)[key] ?? key;
}

function buildInitialDraft(cand: ExtractionCandidate, institutions: Institution[]): DraftForm {
  const fields = Array.isArray(cand.extracted_fields)
    ? cand.extracted_fields.map(({ field, value }) => [field, String(value ?? "")] as const)
    : Object.entries(cand.extracted_fields ?? {}).map(([field, value]) => [field, String(value ?? "")] as const);
  const valueOf = (key: string) => fields.find(([field]) => field === key)?.[1];
  const detectedType = (cand.asset_type || valueOf("asset_type") || valueOf("category") || "BANK_ACCOUNT").toUpperCase();
  const detectedInstitutions = fields
    .filter(([field, value]) => value && (field === "institution" || field === "institution_name"))
    .map(([, value]) => value);
  const matchedInst = institutions.find((item) => {
    const keys = item.name.split(/\s+\/\s+/).map(institutionKey);
    return detectedInstitutions.some((name) => keys.includes(institutionKey(name)));
  });
  const band = valueOf("value_band");
  return {
    institution_id: String(matchedInst?.institution_id ?? ""),
    asset_type: ASSET_TYPES.includes(detectedType) ? detectedType : "BANK_ACCOUNT",
    raw_identifier: valueOf("raw_identifier") || valueOf("account_number") || valueOf("folio_number") || valueOf("policy_number") || "",
    suggestedInstitution: matchedInst ? "" : detectedInstitutions[0] ?? "",
    metadata: {
      branch_name: valueOf("branch_name") ?? null,
      value_band: band === "UNDER_5L" || band === "BETWEEN_5L_15L" || band === "OVER_15L" || band === "UNKNOWN" ? band : null,
      maturity_date: valueOf("maturity_date") ?? null,
    },
  };
}

function DocumentVersionHistory({ doc, editable, onUploaded }: {
  doc: OwnerDocument;
  editable: boolean;
  onUploaded: () => Promise<void>;
}) {
  const { t, label, locale, formatDateTime } = useI18n();
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    api.listDocumentVersions(doc.document_id).then((result) => {
      if (active) setVersions(result);
    }).catch((err: Error) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, [doc.document_id]);

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy || !editable) return;
    const form = event.currentTarget;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const uploaded = await api.uploadDocumentVersion(doc.document_id, file);
      setFile(null);
      form.reset();
      setNotice(t("ownerDocs.versionUploaded", { number: uploaded.version_number }));
      setVersions(await api.listDocumentVersions(doc.document_id));
      await onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.versionUploadError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {!versions && !error && <p role="status">{t("ownerDocs.loadingHistory")}</p>}
      {versions?.length === 0 && <p>{t("ownerDocs.noVersions")}</p>}
      <ul className="divide-y divide-zinc-200">
        {versions?.map((version) => (
          <li key={version.version_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="break-all font-medium">
                v{version.version_number} · {version.filename || label("DOCUMENT")}
                {version.is_latest && ` · ${t("ownerDocs.latest")}`}
              </p>
              <p className="text-zinc-600">
                {version.uploaded_at && formatDateTime(version.uploaded_at)}
                {version.size_bytes != null && ` · ${t("ownerDocs.bytes", { count: new Intl.NumberFormat(locale).format(version.size_bytes) })}`}
              </p>
            </div>
            <DocumentActions file={{ ...doc, ...version, source_kind: "OWNER_VAULT" }} />
          </li>
        ))}
      </ul>
      {doc.document_type !== "DEATH_CERTIFICATE" && (
        <form onSubmit={upload} className="flex flex-wrap items-end gap-2">
          <label className="min-w-0">
            <span className="mb-1 block font-medium">{t("ownerDocs.newVersionFile")}</span>
            <input type="file" className="max-w-full" accept=".pdf,.png,.jpg,.jpeg,.txt"
              disabled={!editable || busy} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
          <button type="submit" className="btn-secondary" disabled={!editable || busy || !file}>
            {busy ? t("ownerDocs.uploading") : t("ownerDocs.uploadNewVersion")}
          </button>
          {!editable && <p className="w-full text-zinc-600">{t("ownerDocs.versionLocked")}</p>}
        </form>
      )}
    </div>
  );
}

export function OwnerDocumentsPage() {
  const { t, label, locale, formatDateTime } = useI18n();
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [docs, setDocs] = useState<OwnerDocument[]>([]);
  const [assets, setAssets] = useState<OwnerAsset[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [candidates, setCandidates] = useState<ExtractionCandidate[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftForm>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [consistencyWarnings, setConsistencyWarnings] = useState<string[]>([]);
  const [documentType, setDocumentType] = useState("AUTO");
  const [searchParams] = useSearchParams();
  const [selectedAssetIds, setSelectedAssetIds] = useState<number[]>(() => {
    const assetId = Number(searchParams.get("asset"));
    return assetId > 0 ? [assetId] : [];
  });
  const [file, setFile] = useState<File | null>(null);
  const [editable, setEditable] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const normalizeFields = (raw: ExtractionCandidate["extracted_fields"]): Array<{ label: string; value: string; confidence?: number }> => {
    if (Array.isArray(raw)) {
      return raw.map((item) => ({
        label: label(item.field),
        value: item.field === "value_band"
          ? label(String(item.value))
          : item.field === "detected_amount" && typeof item.value === "number"
            ? new Intl.NumberFormat(locale, { style: "currency", currency: "INR" }).format(item.value)
            : String(item.value ?? ""),
        confidence: item.confidence,
      }));
    }
    if (raw && typeof raw === "object") {
      return Object.entries(raw).map(([k, v]) => ({
        label: label(k),
        value: String(v ?? ""),
      }));
    }
    return [];
  };

  const classificationText = (type: string, confidence?: number) => {
    if (type === "UNKNOWN") return t("ownerDocs.unknownType");
    if (confidence == null) return t("ownerDocs.detectedType", { type: label(type) });
    return t("ownerDocs.detectedTypeWithConfidence", { type: label(type), confidence: Math.round(confidence * 100) });
  };

  const loadData = async () => {
    try {
      const [docList, estateRes, extList] = await Promise.all([
        api.listOwnerDocuments(),
        api.getOwnerEstate(),
        api.listExtractions(),
      ]);
      setDocs(docList);
      setAssets(estateRes.assets);
      setEditable(Boolean(estateRes.estate?.can_edit));
      setInstitutions(estateRes.institutions);
      setCandidates(extList);
      const nextDrafts: Record<string, DraftForm> = {};
      for (const c of extList) {
        nextDrafts[c.extraction_id] = buildInitialDraft(c, estateRes.institutions);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.loadError"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    window.addEventListener(OWNER_RELEASE_VETOED, loadData);
    return () => window.removeEventListener(OWNER_RELEASE_VETOED, loadData);
  }, []);

  const toggleAsset = (assetId: number) => {
    setSelectedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((id) => id !== assetId) : [...prev, assetId]
    );
  };

  const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!file) return;
    const form = e.currentTarget;
    setConsistencyWarnings([]);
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
      form.reset();
      setSelectedAssetIds([]);
      setConsistencyWarnings(res.consistency_warnings);
      const detected = classificationText(res.detected_document_type, res.classification_confidence);
      setNotice(res.extraction_id
        ? t("ownerDocs.uploadedReviewNotice", { detected })
        : t("ownerDocs.uploadedNotice", { detected }));
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.uploadError"));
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
        ...draft.metadata,
      });
      setNotice(t("ownerDocs.assetSaved"));
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.confirmError"));
    } finally {
      setBusyId(null);
    }
  };

  const dismiss = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await api.dismissExtraction(id);
      setCandidates((current) => current.filter((candidate) => candidate.extraction_id !== id));
      setNotice(t("ownerDocs.importDismissed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.dismissError"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (docId: number) => {
    if (!window.confirm(t("ownerDocs.confirmDeleteDoc", { id: docId }))) return;
    setError(null);
    setNotice(null);
    try {
      await api.deleteOwnerDocument(docId);
      setNotice(t("ownerDocs.deletedDoc", { id: docId }));
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.deleteError"));
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          {t("ownerDocs.kicker")}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">{t("ownerDocs.title")}</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          {t("ownerDocs.subtitle")}
        </p>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div role="status" className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="underline ml-4">
            {t("common.dismiss")}
          </button>
        </div>
      )}

      {consistencyWarnings.length > 0 && (
        <div role="status" className="mb-6 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <div className="flex items-center justify-between gap-3">
            <p className="font-semibold">{t("ownerDocs.reviewDifferences")}</p>
            <button type="button" onClick={() => setConsistencyWarnings([])} className="text-xs underline">
              {t("common.dismiss")}
            </button>
          </div>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {consistencyWarnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
        </div>
      )}

      {candidates.length > 0 && (
        <div className="mb-8 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#09090B]">
                {t("ownerDocs.reviewDetectedHeading", { count: candidates.length })}
              </h2>
              <p className="text-xs text-[#71717A]">
                {t("ownerDocs.reviewDetectedSubtitle")}
              </p>
            </div>
          </div>

          {candidates.map((cand) => {
            const draft = drafts[cand.extraction_id];
            const readableFields = normalizeFields(cand.extracted_fields);
            return (
              <div key={cand.extraction_id} className="card-ledger border-2 border-[#09090B]">
                <div className="px-5 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#09090B]">
                    {cand.detected_document_type
                      ? classificationText(cand.detected_document_type, cand.classification_confidence)
                      : t("ownerDocs.detectedAccountDetails")}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={cand.status} />
                    <button className="btn-secondary text-xs" type="button" disabled={!editable || busyId === cand.extraction_id}
                      onClick={() => dismiss(cand.extraction_id)}>{t("common.dismiss")}</button>
                  </div>
                </div>

                <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div>
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#52525B] mb-2">
                      {t("ownerDocs.extractedFromDoc")}
                    </div>
                    {readableFields.length === 0 ? (
                      <div className="border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                        {t("ownerDocs.noFieldsExtracted")}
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
                        {t("ownerDocs.confirmDetailsHeading")}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                            {t("ownerDocs.institution")}
                          </label>
                          <select
                            required
                            value={draft.institution_id}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [cand.extraction_id]: { ...draft, institution_id: e.target.value } }))
                            }
                            className="input-ledger text-xs py-1.5"
                          >
                            <option value="">{t("ownerDocs.selectInstitution")}</option>
                            {institutions.map((inst) => (
                              <option key={inst.institution_id} value={inst.institution_id}>
                                {inst.name}
                              </option>
                            ))}
                          </select>
                          <InstitutionCreator suggestedName={draft.suggestedInstitution}
                            disabled={!editable || busyId === cand.extraction_id} onCreated={(item) => {
                            setInstitutions((current) => current.some((old) => old.institution_id === item.institution_id)
                              ? current : [...current, item]);
                            setDrafts((current) => ({ ...current, [cand.extraction_id]: { ...current[cand.extraction_id], institution_id: String(item.institution_id), suggestedInstitution: "" } }));
                          }} />
                        </div>
                        <div>
                          <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                            {t("ownerAssets.assetType")}
                          </label>
                          <select
                            required
                            value={draft.asset_type}
                            onChange={(e) =>
                              setDrafts((p) => ({ ...p, [cand.extraction_id]: { ...draft, asset_type: e.target.value } }))
                            }
                            className="input-ledger text-xs py-1.5"
                          >
                            {ASSET_TYPES.map((typeKey) => (
                              <option key={typeKey} value={typeKey}>
                                {label(typeKey)}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                          {t("ownerDocs.identifierLabel")}
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          value={draft.raw_identifier}
                          onChange={(e) =>
                            setDrafts((p) => ({ ...p, [cand.extraction_id]: { ...draft, raw_identifier: e.target.value } }))
                          }
                          placeholder={t("ownerDocs.identifierPlaceholder")}
                          className="input-ledger font-mono text-xs py-1.5"
                        />
                        <p className="mt-1 text-[11px] text-[#71717A]">
                          {t("ownerDocs.identifierHint")}
                        </p>
                      </div>
                      <AssetMetadataInputs value={draft.metadata} onChange={(metadata) =>
                        setDrafts((current) => ({ ...current, [cand.extraction_id]: { ...draft, metadata } }))
                      } />
                      <button type="submit" disabled={!editable || busyId === cand.extraction_id} className="btn-primary w-full">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {busyId === cand.extraction_id ? t("ownerDocs.savingToAssets") : t("ownerDocs.confirmAndSave")}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleUpload} className="card-ledger p-5 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            {t("ownerDocs.uploadHeading")}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              {t("ownerDocs.documentType")}
            </label>
            <select
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              className="input-ledger text-xs"
            >
              {DOCUMENT_TYPES.map((typeKey) => (
                <option key={typeKey} value={typeKey}>
                  {label(typeKey)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              {t("ownerDocs.fileLabel")}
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
                {t("ownerDocs.linkExistingAssets")}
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
                      {a.institution_name} · {label(a.asset_type)} ({a.account_mask})
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button type="submit" disabled={!editable || uploading || !file} className="btn-primary w-full">
            <Upload className="h-3.5 w-3.5" />
            {uploading ? t("ownerDocs.encryptingScanning") : t("ownerDocs.uploadAndScan")}
          </button>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
            {t("ownerDocs.vaultFilesHeading", { count: docs.length })}
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">{t("ownerDocs.loadingVault")}</div>
          ) : docs.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#71717A]">
              {t("ownerDocs.emptyVault")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">{t("ownerDocs.colFile")}</th>
                    <th className="py-2.5 px-4">{t("ownerDocs.colType")}</th>
                    <th className="py-2.5 px-4">{t("ownerDocs.colLinkedAssets")}</th>
                    <th className="py-2.5 px-4">{t("ownerDocs.colUploaded")}</th>
                    <th className="py-2.5 px-4 text-right">{t("ownerDocs.colActions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {docs.map((doc) => (
                    <React.Fragment key={doc.document_id}>
                    <tr className="hover:bg-[#F8F8F9]">
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#09090B]">
                          {doc.filename || t("common.documentNumber", { id: doc.document_id })}
                        </div>
                        {doc.version_count > 0 && (
                          <span className="mt-1 inline-block rounded border border-zinc-200 px-1.5 py-0.5 text-zinc-600">
                            {doc.version_count > 1
                              ? t("ownerAssetDocs.versions", { count: doc.version_count })
                              : `v${doc.version_count}`}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">{label(doc.document_type)}</td>
                      <td className="py-3 px-4 text-[#52525B]">
                        {doc.asset_ids.length > 0
                          ? doc.asset_ids
                              .map((id) => {
                                const match = assets.find((a) => a.asset_id === id);
                                return match ? match.institution_name : t("common.assetNumber", { id });
                              })
                              .join(", ")
                          : "—"}
                      </td>
                      <td className="py-3 px-4 font-mono text-[#71717A] tabular-nums">
                        {formatDateTime(doc.uploaded_at)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1">
                          <DocumentActions file={{ ...doc, source_kind: "OWNER_VAULT" }} />
                          <button type="button" className="btn-ghost text-xs" aria-expanded={historyId === doc.document_id}
                            onClick={() => setHistoryId(historyId === doc.document_id ? null : doc.document_id)}>
                            {historyId === doc.document_id ? t("ownerDocs.closeHistory") : t("ownerDocs.historyNewVersion")}
                          </button>
                          <button type="button" disabled={!editable} onClick={() => handleDelete(doc.document_id)} className="btn-ghost" title={t("ownerDocs.deleteDocTitle")}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {historyId === doc.document_id && (
                      <tr><td colSpan={5} className="bg-zinc-50 px-4 py-3">
                        <DocumentVersionHistory doc={doc} editable={editable} onUploaded={loadData} />
                      </td></tr>
                    )}
                    </React.Fragment>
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
