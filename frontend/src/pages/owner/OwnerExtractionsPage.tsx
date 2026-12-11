import React, { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { useI18n } from "../../i18n";
import type { ExtractionCandidate, Institution } from "../../types";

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

function buildInitialDraft(
  cand: ExtractionCandidate,
  institutions: Institution[]
): DraftForm {
  const raw = cand.extracted_fields;
  const fields: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item.field === "string") {
        fields[item.field] = String(item.value ?? "");
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw)) {
      fields[k] = String(v ?? "");
    }
  }

  const detectedType = String(cand.asset_type || fields.asset_type || fields.category || "BANK_ACCOUNT").toUpperCase();
  const matchedType = ASSET_TYPES.includes(detectedType) ? detectedType : "BANK_ACCOUNT";
  const detectedId = String(
    fields.raw_identifier ||
      fields.account_number ||
      fields.folio_number ||
      fields.policy_number ||
      ""
  );
  const detectedInstName = String(fields.institution || fields.institution_name || "").toLowerCase();
  const matchedInst = institutions.find(
    (i) => detectedInstName && i.name.toLowerCase().includes(detectedInstName)
  );

  return {
    institution_id: String(
      matchedInst?.institution_id ?? institutions[0]?.institution_id ?? ""
    ),
    asset_type: matchedType,
    raw_identifier: detectedId,
  };
}

export function OwnerExtractionsPage() {
  const { t, label, formatDateTime } = useI18n();
  const [candidates, setCandidates] = useState<ExtractionCandidate[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftForm>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = async () => {
    try {
      const [extList, estateRes] = await Promise.all([
        api.listExtractions(),
        api.getOwnerEstate(),
      ]);
      setCandidates(extList);
      setInstitutions(estateRes.institutions);
      const nextDrafts: Record<string, DraftForm> = {};
      for (const c of extList) {
        nextDrafts[c.extraction_id] = buildInitialDraft(c, estateRes.institutions);
      }
      setDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("extractions.loadError"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const updateDraft = (id: string, patch: Partial<DraftForm>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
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
      setNotice(t("extractions.promotedNotice", { id: extractionId }));
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerDocs.confirmError"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          {t("extractions.kicker")}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">{t("extractions.title")}</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">{t("extractions.loading")}</div>
      ) : candidates.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          {t("extractions.empty")}
        </div>
      ) : (
        <div className="space-y-6">
          {candidates.map((cand) => {
            const draft = drafts[cand.extraction_id];
            return (
              <div key={cand.extraction_id} className="card-ledger">
                <div className="px-5 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs font-semibold">
                      {cand.extraction_id}
                    </span>
                    <span className="font-mono text-[11px] text-[#71717A]">
                      {t("common.documentNumber", { id: cand.pg_document_id })} · {cand.engine}
                    </span>
                  </div>
                  <StatusBadge status={cand.status} />
                </div>

                <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div>
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#52525B] mb-2">
                      {t("extractions.stagedFields")}
                    </div>
                    <pre className="bg-[#F8F8F9] border border-[#E4E4E7] p-3 font-mono text-xs overflow-x-auto leading-relaxed">
                      {JSON.stringify(cand.extracted_fields, null, 2)}
                    </pre>
                    <div className="mt-2 font-mono text-[10px] text-[#71717A]">
                      {t("extractions.extractedAt", { time: formatDateTime(cand.created_at) })}
                    </div>
                  </div>

                  {draft && (
                    <form
                      onSubmit={(e) => handleConfirm(e, cand.extraction_id)}
                      className="space-y-3"
                    >
                      <div className="font-mono text-[11px] uppercase tracking-wider text-[#52525B]">
                        {t("extractions.verifyHeading")}
                      </div>

                      <div>
                        <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                          {t("ownerDocs.institution")}
                        </label>
                        <select
                          required
                          value={draft.institution_id}
                          onChange={(e) =>
                            updateDraft(cand.extraction_id, { institution_id: e.target.value })
                          }
                          className="input-ledger text-sm"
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
                          {t("ownerAssets.assetType")}
                        </label>
                        <select
                          required
                          value={draft.asset_type}
                          onChange={(e) =>
                            updateDraft(cand.extraction_id, { asset_type: e.target.value })
                          }
                          className="input-ledger font-mono text-xs"
                        >
                          {ASSET_TYPES.map((typeKey) => (
                            <option key={typeKey} value={typeKey}>
                              {label(typeKey)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                          {t("extractions.rawIdentifier")}
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          value={draft.raw_identifier}
                          onChange={(e) =>
                            updateDraft(cand.extraction_id, { raw_identifier: e.target.value })
                          }
                          placeholder={t("ownerDocs.identifierPlaceholder")}
                          className="input-ledger font-mono text-xs"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={busyId === cand.extraction_id}
                        className="btn-primary w-full"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {busyId === cand.extraction_id
                          ? t("extractions.promoting")
                          : t("extractions.confirmPromote")}
                      </button>
                    </form>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
