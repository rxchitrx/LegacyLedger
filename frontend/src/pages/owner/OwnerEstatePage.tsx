import { AssetMetadataDetails, AssetMetadataInputs, emptyAssetMetadata } from "../../components/AssetDetails";
import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Edit3, Plus, Check, X, Users, ShieldCheck, Percent, List, GitFork } from "lucide-react";
import { Link } from "react-router-dom";
import { api, OWNER_RELEASE_VETOED } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { useI18n } from "../../i18n";
import type { OwnerAsset, OwnerDocument, OwnerEstateResponse, Person } from "../../types";

import { ASSET_TYPES, AssetRegistrationForm } from "./AssetRegistrationForm";
import { ClaimantHandoffPreview, type HandoffFixTab } from "./ClaimantHandoffPreview";
import { OwnerAssetDocuments } from "./OwnerAssetDocuments";
import { OwnerPersonCreator } from "./OwnerPersonCreator";
import { EstateGraphView } from "./EstateGraphView";

function getClaimRoutesForAsset(assetType: string): string[] {
  if (assetType === "INSURANCE" || assetType === "PPF_EPF") {
    return ["STATUTORY_NOMINEE", "LEGAL_HEIR"];
  }
  return ["STATUTORY_NOMINEE", "JOINT_HOLDER", "LEGAL_HEIR"];
}

type AssetTab = HandoffFixTab | "ownership";

export function OwnerEstatePage() {
  const { t, label } = useI18n();
  const [data, setData] = useState<OwnerEstateResponse | null>(null);
  const [documents, setDocuments] = useState<OwnerDocument[]>([]);
  const [previewHandoff, setPreviewHandoff] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<"list" | "graph">("list");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [readinessFilter, setReadinessFilter] = useState<"all" | "attention" | "ready">("all");
  const [expandedAssetId, setExpandedAssetId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<AssetTab>("nominations");
  const [showAddForm, setShowAddForm] = useState(false);
  const [showAddAsset, setShowAddAsset] = useState(false);

  const [creating, setCreating] = useState(false);

  const [editingAssetId, setEditingAssetId] = useState<number | null>(null);
  const [editAssetType, setEditAssetType] = useState<string>("");
  const [editMetadata, setEditMetadata] = useState(emptyAssetMetadata);
  const [editHandoffNote, setEditHandoffNote] = useState("");
  const [editAccountMask, setEditAccountMask] = useState<string>("");

  const [ownerPersonId, setOwnerPersonId] = useState<string>("");
  const [ownershipShare, setOwnershipShare] = useState<string>("50");

  const [nomineePersonId, setNomineePersonId] = useState<string>("");
  const [allocationPct, setAllocationPct] = useState<string>("100");
  const [isMinor, setIsMinor] = useState<boolean>(false);
  const [appointeePersonId, setAppointeePersonId] = useState<string>("");
  const [alsoGrantClaimant, setAlsoGrantClaimant] = useState<boolean>(true);

  const [claimantPersonId, setClaimantPersonId] = useState<string>("");
  const [claimRoute, setClaimRoute] = useState<string>("STATUTORY_NOMINEE");

  const loadEstate = async () => {
    try {
      const [res, files] = await Promise.all([api.getOwnerEstate(), api.listOwnerDocuments()]);
      setData(res);
      setDocuments(files);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.loadError"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEstate();
    window.addEventListener(OWNER_RELEASE_VETOED, loadEstate);
    window.addEventListener("focus", loadEstate);
    return () => {
      window.removeEventListener(OWNER_RELEASE_VETOED, loadEstate);
      window.removeEventListener("focus", loadEstate);
    };
  }, []);

  const isFrozen = !data?.estate?.can_edit;

  const handleSetup = async () => {
    setCreating(true);
    setError(null);
    try {
      await api.setupEstate();
      await loadEstate();
      setShowAddAsset(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.setupFailed"));
    } finally {
      setCreating(false);
    }
  };

  const handleRemoveDesignation = async (assetId: number, claimantId: number) => {
    setError(null);
    try {
      await api.removeDesignation(assetId, claimantId);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.removeClaimantError"));
    }
  };

  const toggleExpand = (assetId: number) => {
    if (expandedAssetId === assetId) {
      setExpandedAssetId(null);
    } else {
      setExpandedAssetId(assetId);
      setActiveTab("nominations");
      setClaimRoute("STATUTORY_NOMINEE");
      setShowAddForm(false);
    }
  };

  const switchTab = (tab: AssetTab) => {
    setActiveTab(tab);
    setClaimRoute("STATUTORY_NOMINEE");
    setShowAddForm(false);
    setError(null);
  };

  const handleAssetSaved = async (assetId: number) => {
    setShowAddAsset(false);
    await loadEstate();
    setExpandedAssetId(assetId);
    setActiveTab("nominations");
    setClaimRoute("STATUTORY_NOMINEE");
    setShowAddForm(true);
    setNotice(t("ownerAssets.assetSavedNotice"));
  };

  const removeRecord = async (question: string, action: () => Promise<unknown>, feedback: string) => {
    if (isFrozen || mutating || !window.confirm(question)) return;
    setMutating(true);
    setError(null);
    try {
      await action();
      await loadEstate();
      setNotice(feedback);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.removeRecordError"));
    } finally {
      setMutating(false);
    }
  };

  const handlePersonCreated = async (person: Person, tab: AssetTab) => {
    await loadEstate();
    const id = String(person.person_id);
    if (tab === "nominations") setNomineePersonId(id);
    if (tab === "designations") setClaimantPersonId(id);
    if (tab === "ownership") setOwnerPersonId(id);
    setShowAddForm(true);
  };

  const openHandoffFix = (assetId: number, tab: HandoffFixTab) => {
    setPreviewHandoff(false);
    setViewMode("list");
    setSearchQuery("");
    setReadinessFilter("all");
    setExpandedAssetId(assetId);
    switchTab(tab);
    requestAnimationFrame(() => document.getElementById(`asset-${assetId}`)?.scrollIntoView({ block: "start" }));
  };

  const startEdit = (asset: OwnerAsset) => {
    setEditingAssetId(asset.asset_id);
    setEditAssetType(asset.asset_type);
    setEditAccountMask(asset.account_mask);
    setEditHandoffNote(asset.handoff_note || "");
    setEditMetadata({ branch_name: asset.branch_name, value_band: asset.value_band, maturity_date: asset.maturity_date });
  };

  const handleSaveEdit = async (asset: OwnerAsset) => {
    setError(null);
    setNotice(null);
    try {
      const accountMask = editAccountMask.trim();
      await api.updateAsset(asset.asset_id, {
        asset_type: editAssetType !== asset.asset_type ? editAssetType : undefined,
        account_mask: accountMask !== asset.account_mask ? accountMask : undefined,
        ...editMetadata,
        handoff_note: editHandoffNote.trim() || null,
      });
      setEditingAssetId(null);
      setNotice(t("ownerAssets.updatedAssetNotice", { id: asset.asset_id }));
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.updateAssetError"));
    }
  };

  const handleAddOwnership = async (e: React.FormEvent, assetId: number) => {
    e.preventDefault();
    if (!ownerPersonId) return;
    setError(null);
    setNotice(null);
    try {
      await api.addOwnership(assetId, {
        person_id: Number(ownerPersonId),
        ownership_share: Number(ownershipShare),
      });
      setOwnerPersonId("");
      setShowAddForm(false);
      setNotice(t("ownerAssets.addedOwnershipNotice", { id: assetId }));
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.addOwnershipError"));
    }
  };

  const handleAddNomination = async (e: React.FormEvent, assetId: number, autoClaimantId: number | null) => {
    e.preventDefault();
    if (!nomineePersonId) return;
    setError(null);
    setNotice(null);
    try {
      await api.addNomination(assetId, {
        nominee_person_id: Number(nomineePersonId),
        appointee_person_id: isMinor && appointeePersonId ? Number(appointeePersonId) : null,
        allocation_pct: Number(allocationPct),
        is_minor: isMinor,
      });
      let grantedClaimant = false;
      if (alsoGrantClaimant && autoClaimantId) {
        await api.addDesignation(assetId, {
          claimant_person_id: autoClaimantId,
          claim_route: "STATUTORY_NOMINEE",
        });
        grantedClaimant = true;
      }
      setNomineePersonId("");
      setIsMinor(false);
      setAppointeePersonId("");
      setAlsoGrantClaimant(true);
      setShowAddForm(false);
      setNotice(
        grantedClaimant
          ? t("ownerAssets.savedNomAndClaimantNotice", { id: assetId })
          : t("ownerAssets.addedNomNotice", { id: assetId })
      );
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.addNominationError"));
    }
  };

  const handleAddDesignation = async (e: React.FormEvent, assetId: number) => {
    e.preventDefault();
    if (!claimantPersonId) return;
    setError(null);
    setNotice(null);
    try {
      await api.addDesignation(assetId, {
        claimant_person_id: Number(claimantPersonId),
        claim_route: claimRoute,
      });
      setClaimantPersonId("");
      setShowAddForm(false);
      setNotice(t("ownerAssets.designatedClaimantNotice", { id: assetId }));
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAssets.addDesignationError"));
    }
  };

  const totalAssets = data?.assets.length ?? 0;
  const readyAssets = data?.assets.filter((asset) =>
    asset.has_claimant && asset.has_documents && asset.documentation_status === "READY"
    && !asset.missing_nomination_detail && !asset.missing_checklist
  ).length ?? 0;
  const estateStatus = data?.estate?.status;
  const estateLabel = estateStatus === "DISPUTED" ? t("ownerAssets.releaseBlocked") : label(estateStatus);
  const statusHint = estateStatus === "DISPUTED" ? t("ownerAssets.statusHintDisputed")
    : estateStatus === "ACTIVE" ? t("ownerAssets.statusHintActive") : t("ownerAssets.statusHintLocked");

  if (data && !data.estate) {
    return (
      <section className="card-ledger p-6 max-w-lg space-y-4">
        <h1 className="text-2xl font-semibold">{t("ownerAssets.setupTitle")}</h1>
        <p className="text-sm text-[#52525B]">
          {t("ownerAssets.setupBody")}
        </p>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        <button type="button" onClick={handleSetup} disabled={creating} className="btn-primary">
          {creating ? t("ownerAssets.settingUp") : t("ownerAssets.setupButton")}
        </button>
      </section>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-4 mb-6">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
            {t("nav.ownerPortal")}
          </div>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{t("nav.myAssets")}</h1>
            {data?.estate && <StatusBadge status={estateStatus === "DISPUTED" ? "BLOCKED" : data.estate.status} />}
          </div>
          <p className="mt-1 text-xs text-[#71717A]">
            {t("ownerAssets.subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" disabled={!data} onClick={() => setPreviewHandoff(true)}>
            {t("ownerAssets.previewClaimantView")}
          </button>
          <button
            type="button"
            disabled={isFrozen}
            aria-expanded={showAddAsset}
            onClick={() => {
              setNotice(null);
              setShowAddAsset((v) => !v);
            }}
            className="btn-primary"
          >
            <Plus className="h-3.5 w-3.5" />
            {showAddAsset ? t("ownerAssets.closeForm") : t("ownerAssets.registerAsset")}
          </button>
        </div>
      </div>
      {previewHandoff && data && <ClaimantHandoffPreview data={data} documents={documents}
        onClose={() => setPreviewHandoff(false)} onFix={openHandoffFix} />}

      {data?.estate && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="card-ledger p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              {t("ownerAssets.statusCardTitle")}
            </div>
            <div className="mt-1 text-base font-semibold text-[#09090B]">
              {estateLabel}
            </div>
            <div className="mt-0.5 text-xs text-[#71717A]">{statusHint}</div>
          </div>

          <div className="card-ledger p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              {t("ownerAssets.registeredCardTitle")}
            </div>
            <div className="mt-1 text-base font-semibold text-[#09090B] tabular-nums">
              {totalAssets}
            </div>
            <div className="mt-0.5 text-xs text-[#71717A]">
              {t("ownerAssets.registeredCardHint")}
            </div>
          </div>

          <div className="card-ledger p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              {t("ownerAssets.readyCardTitle")}
            </div>
            <div className="mt-1 text-base font-semibold text-[#09090B] tabular-nums">
              {readyAssets} / {totalAssets}
            </div>
            <div className="mt-0.5 text-xs text-[#71717A]">
              {t("ownerAssets.readyCardHint")}
            </div>
          </div>
        </div>
      )}

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="underline ml-4">
            {t("common.dismiss")}
          </button>
        </div>
      )}

      {isFrozen && data?.estate && (
        <div className="mb-6 border-2 border-[#09090B] bg-[#F8F8F9] px-4 py-3 text-xs">
          {estateStatus === "PENDING_VERIFICATION"
            ? t("ownerAssets.pendingFreezeBanner")
            : t("ownerAssets.frozenBanner")}
        </div>
      )}

      {showAddAsset && data && !isFrozen && (
        <AssetRegistrationForm
          institutions={data.institutions}
          onSaved={handleAssetSaved}
          onCancel={() => setShowAddAsset(false)}
        />
      )}

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">{t("ownerAssets.loading")}</div>
      ) : !data || data.assets.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          {t("ownerAssets.empty")}
        </div>
      ) : (
        (() => {
          const q = searchQuery.trim().toLowerCase();
          const isAssetReady = (a: OwnerAsset) =>
            a.has_claimant && a.has_documents && a.documentation_status === "READY" && !a.missing_nomination_detail && !a.missing_checklist;
          const filteredAssets = data.assets.filter((a) => {
            if (readinessFilter === "ready" && !isAssetReady(a)) return false;
            if (readinessFilter === "attention" && isAssetReady(a)) return false;
            if (!q) return true;
            return (
              (a.institution_name || "").toLowerCase().includes(q) ||
              a.account_mask.toLowerCase().includes(q) ||
              label(a.asset_type).toLowerCase().includes(q)
            );
          });
          const filteredData: OwnerEstateResponse = { ...data, assets: filteredAssets };

          return (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("ownerAssets.filterPlaceholder")}
                className="input-ledger text-xs py-1.5 w-52"
              />
              <div className="inline-flex border border-[#E4E4E7] bg-[#F8F8F9] p-0.5 text-[11px] font-mono">
                {([
                  ["all", t("ownerAssets.filterAll")],
                  ["attention", t("ownerAssets.filterAttention")],
                  ["ready", t("ownerAssets.filterReady")],
                ] as const).map(([key, text]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReadinessFilter(key)}
                    className={`px-2.5 py-1 transition-colors ${
                      readinessFilter === key ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                    }`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
            <div className="inline-flex border border-[#E4E4E7] bg-[#F8F8F9] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  viewMode === "list" ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                {t("ownerAssets.viewList")}
              </button>
              <button
                type="button"
                onClick={() => setViewMode("graph")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  viewMode === "graph" ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                }`}
              >
                <GitFork className="h-3.5 w-3.5" />
                {t("ownerAssets.viewGraph")}
              </button>
            </div>
          </div>

          {filteredAssets.length === 0 ? (
            <div className="card-ledger p-6 text-center text-xs text-[#71717A]">
              {t("ownerAssets.noFilterMatch")}{" "}
              <button type="button" onClick={() => { setSearchQuery(""); setReadinessFilter("all"); }} className="underline text-[#09090B]">
                {t("ownerAssets.resetFilters")}
              </button>
            </div>
          ) : viewMode === "graph" ? (
            <EstateGraphView
              data={filteredData}
              onSelectAsset={(assetId) => {
                setViewMode("list");
                setExpandedAssetId(assetId);
                setActiveTab("nominations");
                setShowAddForm(false);
              }}
            />
          ) : (
        <div className="space-y-4">
          {filteredAssets.map((asset) => {
            const isExpanded = expandedAssetId === asset.asset_id;
            const isEditing = editingAssetId === asset.asset_id;
            const assetOwnership = data.ownership_shares.filter((o) => o.asset_id === asset.asset_id);
            const assetNominations = data.nominations.filter((n) => n.asset_id === asset.asset_id);
            const assetDesignations = data.designations.filter((d) => d.asset_id === asset.asset_id);

            const totalNomPct = assetNominations.reduce((sum, n) => sum + Number(n.allocation_pct), 0);
            const totalOwnPct = assetOwnership.reduce((sum, o) => sum + Number(o.ownership_share), 0);
            const remainingNomPct = Math.max(0, Math.round((100 - totalNomPct) * 100) / 100);

            return (
              <div key={asset.asset_id} id={`asset-${asset.asset_id}`} className="card-ledger overflow-hidden">
                <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-[#F8F8F9]/60">
                  <button
                    type="button"
                    onClick={() => toggleExpand(asset.asset_id)}
                    className="flex items-center gap-3 text-left flex-1 min-w-0"
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 text-[#52525B] shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#52525B] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-[#09090B]">
                          {asset.institution_name}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 bg-[#F4F4F5] text-[#52525B]">
                          {label(asset.asset_type)}
                        </span>
                        <StatusBadge status={isAssetReady(asset) ? "READY" : "INCOMPLETE_DOCUMENTATION"} />
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-[#71717A] tabular-nums">
                        {asset.account_mask}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="hidden md:flex items-center gap-2 font-mono text-[11px]">
                      <span className="px-2 py-1 border border-[#E4E4E7] bg-white text-[#52525B]">
                        {t("ownerAssets.nominatedPct", { pct: totalNomPct })}
                      </span>
                      <span className="px-2 py-1 border border-[#E4E4E7] bg-white text-[#52525B]">
                        {assetDesignations.length === 1
                          ? t("ownerAssets.claimantCountOne", { count: assetDesignations.length })
                          : t("ownerAssets.claimantCountMany", { count: assetDesignations.length })}
                      </span>
                    </div>

                    {!isEditing && !isFrozen && (
                      <button
                        type="button"
                        onClick={() => startEdit(asset)}
                        className="btn-ghost"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        {t("common.edit")}
                      </button>
                    )}
                    <button type="button" className="btn-ghost text-xs text-red-700" disabled={isFrozen || mutating}
                      onClick={() => removeRecord(
                        t("ownerAssets.confirmDeleteAsset"),
                        () => api.deleteAsset(asset.asset_id),
                        t("ownerAssets.assetDeleted")
                      )}>
                      {t("ownerAssets.deleteAsset")}
                    </button>
                  </div>
                </div>

                {(!asset.has_documents || asset.documentation_status !== "READY" || !asset.has_claimant || asset.missing_nomination_detail || asset.missing_checklist) && (
                  <div className="px-5 pb-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#52525B]">
                    {(!asset.has_documents || asset.documentation_status !== "READY") && (isFrozen ? <span>{t("ownerAssets.missingDocText")}</span> : (
                      <Link className="underline" to={`/owner/documents?asset=${asset.asset_id}`}>{t("ownerAssets.attachDocLink")}</Link>
                    ))}
                    {(!asset.has_claimant || asset.missing_checklist) && (isFrozen ? <span>{t("ownerAssets.missingClaimantText")}</span> : (
                      <button type="button" className="underline" onClick={() => {
                        setExpandedAssetId(asset.asset_id);
                        setActiveTab("designations");
                        setShowAddForm(true);
                      }}>{t("ownerAssets.reviewClaimantLink")}</button>
                    ))}
                    {asset.missing_nomination_detail && (isFrozen ? <span>{t("ownerAssets.missingNominationText")}</span> : (
                      <button type="button" className="underline" onClick={() => {
                        setExpandedAssetId(asset.asset_id);
                        setActiveTab("nominations");
                        setShowAddForm(true);
                      }}>{t("ownerAssets.reviewNominationLink")}</button>
                    ))}
                  </div>
                )}

                {isEditing && !isFrozen && (
                  <div className="px-5 py-3 bg-[#F8F8F9] border-t border-[#E4E4E7] flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                        {t("ownerAssets.assetType")}
                      </label>
                      <select
                        value={editAssetType}
                        onChange={(e) => setEditAssetType(e.target.value)}
                        className="input-ledger font-mono text-xs py-1.5"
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
                        {t("ownerAssets.accountMask")}
                      </label>
                      <input
                        type="text"
                        value={editAccountMask}
                        onChange={(e) => setEditAccountMask(e.target.value)}
                        className="input-ledger font-mono text-xs py-1.5"
                      />
                    </div>
                    <AssetMetadataInputs value={editMetadata} onChange={setEditMetadata} />
                    <label className="block w-full text-xs">{t("workflow.handoffInstructions")}
                      <textarea className="input-ledger mt-1" rows={3} maxLength={1000}
                        value={editHandoffNote} onChange={(event) => setEditHandoffNote(event.target.value)} />
                    </label>
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(asset)}
                      className="btn-primary py-1.5"
                    >
                      <Check className="h-3.5 w-3.5" />
                      {t("common.save")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingAssetId(null)}
                      className="btn-secondary py-1.5"
                    >
                      <X className="h-3.5 w-3.5" />
                      {t("common.cancel")}
                    </button>
                  </div>
                )}

                {isExpanded && (
                  <div className="border-t border-[#E4E4E7] bg-[#FAFAFA]">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-200 px-5 py-3">
                      <div className="min-w-0 space-y-2">
                        <AssetMetadataDetails asset={asset} showEmpty />
                        <h3 className="text-sm font-semibold">{t("workflow.handoffInstructions")}</h3>
                        <p className="mt-1 whitespace-pre-wrap break-words text-xs text-zinc-600">
                          {asset.handoff_note || t("packet.noInstructions")}
                        </p>
                      </div>
                      {!isFrozen && !isEditing && (
                        <button type="button" className="btn-secondary text-xs" onClick={() => startEdit(asset)}>
                          {t("ownerAssets.editDetails")}
                        </button>
                      )}
                    </div>
                    <div className="flex border-b border-[#E4E4E7] bg-white px-5 gap-6 overflow-x-auto">
                      <button
                        type="button"
                        onClick={() => switchTab("nominations")}
                        className={`py-3 text-xs font-mono uppercase tracking-wider border-b-2 flex items-center gap-2 whitespace-nowrap ${
                          activeTab === "nominations"
                            ? "border-[#09090B] text-[#09090B] font-semibold"
                            : "border-transparent text-[#71717A] hover:text-[#09090B]"
                        }`}
                      >
                        <Percent className="h-3.5 w-3.5" />
                        {t("ownerAssets.tabNominations", { pct: totalNomPct })}
                      </button>

                      <button
                        type="button"
                        onClick={() => switchTab("designations")}
                        className={`py-3 text-xs font-mono uppercase tracking-wider border-b-2 flex items-center gap-2 whitespace-nowrap ${
                          activeTab === "designations"
                            ? "border-[#09090B] text-[#09090B] font-semibold"
                            : "border-transparent text-[#71717A] hover:text-[#09090B]"
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {t("ownerAssets.tabClaimantAccess", { count: assetDesignations.length })}
                      </button>

                      <button
                        type="button"
                        onClick={() => switchTab("ownership")}
                        className={`py-3 text-xs font-mono uppercase tracking-wider border-b-2 flex items-center gap-2 whitespace-nowrap ${
                          activeTab === "ownership"
                            ? "border-[#09090B] text-[#09090B] font-semibold"
                            : "border-transparent text-[#71717A] hover:text-[#09090B]"
                        }`}
                      >
                        <Users className="h-3.5 w-3.5" />
                        {t("ownerAssets.tabOwnership", { pct: totalOwnPct })}
                      </button>
                      <button type="button" onClick={() => switchTab("documents")}
                        className={`whitespace-nowrap border-b-2 py-3 font-mono text-xs uppercase ${activeTab === "documents" ? "border-zinc-950 font-semibold" : "border-transparent text-zinc-600"}`}>
                        {t("ownerAssets.tabDocuments", { count: documents.filter((file) => file.asset_ids.includes(asset.asset_id)).length })}
                      </button>
                    </div>

                    <div className="p-5 space-y-3">
                      {activeTab === "documents" ? (
                        <OwnerAssetDocuments key={asset.asset_id} asset={asset} documents={documents} frozen={isFrozen} onChange={loadEstate} />
                      ) : !isFrozen && (
                        <OwnerPersonCreator key={`${asset.asset_id}-${activeTab}`} requireLogin={activeTab === "designations"}
                          onCreated={(person) => handlePersonCreated(person, activeTab)} />
                      )}
                      {activeTab === "nominations" && (
                        <div className="space-y-4 max-w-2xl">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[#09090B]">
                                {t("ownerAssets.registeredNomineesTitle")}
                              </h3>
                              <p className="text-xs text-[#71717A] mt-0.5">
                                {t("ownerAssets.registeredNomineesHint")}
                              </p>
                            </div>
                            {!isFrozen && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAllocationPct(String(remainingNomPct > 0 ? remainingNomPct : 50));
                                  setShowAddForm((v) => !v);
                                }}
                                className="btn-secondary text-xs py-1.5"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {showAddForm ? t("common.cancel") : t("ownerAssets.addNominee")}
                              </button>
                            )}
                          </div>

                          <div>
                            <div className="flex justify-between font-mono text-[11px] text-[#52525B] mb-1">
                              <span>{t("ownerAssets.allocatedPct", { pct: totalNomPct })}</span>
                              <span>{t("ownerAssets.remainingPct", { pct: remainingNomPct })}</span>
                            </div>
                            <div className="h-1.5 w-full bg-[#E4E4E7] overflow-hidden">
                              <div
                                className="h-full bg-[#09090B] transition-all"
                                style={{ width: `${Math.min(100, totalNomPct)}%` }}
                              />
                            </div>
                          </div>

                          {assetNominations.length === 0 ? (
                            <div className="bg-white border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                              {t("ownerAssets.noNominees")}
                            </div>
                          ) : (
                            <ul className="bg-white border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {assetNominations.map((n, idx) => (
                                <li
                                  key={`${n.nominee_person_id}-${idx}`}
                                  className="px-4 py-3 flex items-center justify-between text-xs"
                                >
                                  <div>
                                    <div className="font-medium text-[#09090B]">
                                      {n.nominee_name || t("common.personNumber", { id: n.nominee_person_id })}
                                    </div>
                                    {n.is_minor && (
                                      <div className="font-mono text-[10px] text-[#71717A] mt-0.5">
                                        {t("ownerAssets.minorAppointee", { name: n.appointee_name || t("common.none") })}
                                      </div>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-semibold tabular-nums text-sm">{n.allocation_pct}%</span>
                                    <button type="button" className="btn-ghost text-xs text-red-700" disabled={isFrozen || mutating}
                                      onClick={() => removeRecord(
                                        t("ownerAssets.confirmRemoveNomination"),
                                        () => api.removeNomination(asset.asset_id, n.nominee_person_id),
                                        t("ownerAssets.removedNomination")
                                      )}>
                                      {t("common.remove")}
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}

                          {showAddForm && !isFrozen && (() => {
                            const eligibleNominees = data.people.filter(
                              (p) => p.person_id !== data.estate?.owner_person_id
                            );
                            const targetId = isMinor ? Number(appointeePersonId) : Number(nomineePersonId);
                            const autoClaimant = eligibleNominees.find(
                              (p) =>
                                p.person_id === targetId &&
                                p.role === "CLAIMANT" &&
                                !assetDesignations.some((d) => d.claimant_person_id === p.person_id)
                            );

                            return (
                              <form
                                onSubmit={(e) =>
                                  handleAddNomination(e, asset.asset_id, autoClaimant?.person_id ?? null)
                                }
                                className="bg-white border border-[#09090B] p-4 space-y-3"
                              >
                                <div className="font-mono text-[11px] uppercase font-semibold text-[#09090B]">
                                  {t("ownerAssets.newNomineeEntry")}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div>
                                    <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                      {t("ownerAssets.nomineePerson")}
                                    </label>
                                    <select
                                      required
                                      value={nomineePersonId}
                                      onChange={(e) => setNomineePersonId(e.target.value)}
                                      className="input-ledger text-xs py-1.5"
                                    >
                                      <option value="">{t("ownerAssets.selectPerson")}</option>
                                      {eligibleNominees.map((p) => (
                                        <option key={p.person_id} value={p.person_id}>
                                          {p.display_name}{p.role === "CLAIMANT" ? ` ${t("ownerAssets.claimantTag")}` : ""}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                      {t("ownerAssets.sharePercentage")}
                                    </label>
                                    <input
                                      type="number"
                                      min={0.01}
                                      max={100}
                                      step="0.01"
                                      required
                                      value={allocationPct}
                                      onChange={(e) => setAllocationPct(e.target.value)}
                                      className="input-ledger font-mono text-xs py-1.5"
                                    />
                                  </div>
                                </div>

                                <label className="flex items-center gap-2 text-xs text-[#09090B]">
                                  <input
                                    type="checkbox"
                                    checked={isMinor}
                                    onChange={(e) => setIsMinor(e.target.checked)}
                                  />
                                  {t("ownerAssets.minorCheckbox")}
                                </label>

                                {isMinor && (
                                  <div>
                                    <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                      {t("ownerAssets.adultAppointeeLabel")}
                                    </label>
                                    <select
                                      value={appointeePersonId}
                                      onChange={(e) => setAppointeePersonId(e.target.value)}
                                      className="input-ledger text-xs py-1.5"
                                      required
                                    >
                                      <option value="">{t("ownerAssets.selectAppointee")}</option>
                                      {eligibleNominees
                                        .filter((p) => String(p.person_id) !== nomineePersonId)
                                        .map((p) => (
                                          <option key={p.person_id} value={p.person_id}>
                                            {p.display_name}{p.role === "CLAIMANT" ? ` ${t("ownerAssets.claimantTag")}` : ""}
                                          </option>
                                        ))}
                                    </select>
                                  </div>
                                )}

                                {autoClaimant && (
                                  <label className="flex items-center gap-2 text-xs text-[#09090B] bg-[#F8F8F9] border border-[#E4E4E7] px-3 py-2">
                                    <input
                                      type="checkbox"
                                      checked={alsoGrantClaimant}
                                      onChange={(e) => setAlsoGrantClaimant(e.target.checked)}
                                    />
                                    {t("ownerAssets.alsoGrantClaimant", { name: autoClaimant.display_name })}
                                  </label>
                                )}

                                <div className="flex justify-end gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => setShowAddForm(false)}
                                    className="btn-secondary text-xs py-1.5"
                                  >
                                    {t("common.cancel")}
                                  </button>
                                  <button type="submit" className="btn-primary text-xs py-1.5">
                                    {t("ownerAssets.saveNominee")}
                                  </button>
                                </div>
                              </form>
                            );
                          })()}
                        </div>
                      )}

                      {activeTab === "designations" && (
                        <div className="space-y-4 max-w-2xl">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[#09090B]">
                                {t("ownerAssets.claimantAccessTitle")}
                              </h3>
                              <p className="text-xs text-[#71717A] mt-0.5">
                                {t("ownerAssets.claimantAccessHint")}
                              </p>
                            </div>
                            {!isFrozen && (
                              <button
                                type="button"
                                onClick={() => setShowAddForm((v) => !v)}
                                className="btn-secondary text-xs py-1.5"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {showAddForm ? t("common.cancel") : t("ownerAssets.addClaimant")}
                              </button>
                            )}
                          </div>

                          {assetDesignations.length === 0 ? (
                            <div className="bg-white border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                              {t("ownerAssets.noClaimants")}
                            </div>
                          ) : (
                            <ul className="bg-white border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {assetDesignations.map((d, idx) => (
                                <li
                                  key={`${d.claimant_person_id}-${idx}`}
                                  className="px-4 py-3 flex items-center justify-between text-xs"
                                >
                                  <span className="font-medium text-[#09090B]">
                                    {d.claimant_name || t("common.personNumber", { id: d.claimant_person_id })}
                                  </span>
                                  <div className="flex items-center gap-3">
                                    <StatusBadge status={d.claim_route} />
                                    {!isFrozen && (
                                      <button type="button" className="underline"
                                        onClick={() => handleRemoveDesignation(asset.asset_id, d.claimant_person_id)}>
                                        {t("common.remove")}
                                      </button>
                                    )}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}

                          {showAddForm && !isFrozen && (
                            <form
                              onSubmit={(e) => handleAddDesignation(e, asset.asset_id)}
                              className="bg-white border border-[#09090B] p-4 space-y-3"
                            >
                              <div className="font-mono text-[11px] uppercase font-semibold text-[#09090B]">
                                {t("ownerAssets.designateClaimant")}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    {t("ownerAssets.claimantPerson")}
                                  </label>
                                  <select
                                    required
                                    value={claimantPersonId}
                                    onChange={(e) => setClaimantPersonId(e.target.value)}
                                    className="input-ledger text-xs py-1.5"
                                  >
                                    <option value="">{t("ownerAssets.selectClaimant")}</option>
                                    {data.people.filter((p) => p.role === "CLAIMANT").map((p) => (
                                      <option key={p.person_id} value={p.person_id}>
                                        {p.display_name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    {t("ownerAssets.claimRoute")}
                                  </label>
                                  <select
                                    value={claimRoute}
                                    onChange={(e) => setClaimRoute(e.target.value)}
                                    className="input-ledger font-mono text-xs py-1.5"
                                  >
                                    {getClaimRoutesForAsset(asset.asset_type).map((r) => (
                                      <option key={r} value={r}>
                                        {label(r)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                              <div className="flex justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setShowAddForm(false)}
                                  className="btn-secondary text-xs py-1.5"
                                >
                                  {t("common.cancel")}
                                </button>
                                <button type="submit" className="btn-primary text-xs py-1.5">
                                  {t("ownerAssets.saveDesignation")}
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}

                      {activeTab === "ownership" && (
                        <div className="space-y-4 max-w-2xl">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[#09090B]">
                                {t("ownerAssets.ownershipTitle")}
                              </h3>
                              <p className="text-xs text-[#71717A] mt-0.5">
                                {t("ownerAssets.ownershipHint")}
                              </p>
                            </div>
                            {!isFrozen && (
                              <button
                                type="button"
                                onClick={() => setShowAddForm((v) => !v)}
                                className="btn-secondary text-xs py-1.5"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {showAddForm ? t("common.cancel") : t("ownerAssets.addCoHolder")}
                              </button>
                            )}
                          </div>

                          {assetOwnership.length === 0 ? (
                            <div className="bg-white border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                              {t("ownerAssets.noOwnership")}
                            </div>
                          ) : (
                            <ul className="bg-white border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {assetOwnership.map((o, idx) => (
                                <li
                                  key={`${o.person_id}-${idx}`}
                                  className="px-4 py-3 flex items-center justify-between text-xs"
                                >
                                  <span className="font-medium text-[#09090B]">
                                    {o.display_name || o.person_name || t("common.personNumber", { id: o.person_id })}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-semibold tabular-nums text-sm">{o.ownership_share}%</span>
                                    <button type="button" className="btn-ghost text-xs text-red-700" disabled={isFrozen || mutating}
                                      onClick={() => removeRecord(
                                        t("ownerAssets.confirmRemoveOwnership"),
                                        () => api.removeOwnership(asset.asset_id, o.person_id),
                                        t("ownerAssets.removedOwnership")
                                      )}>
                                      {t("common.remove")}
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}

                          {showAddForm && !isFrozen && (
                            <form
                              onSubmit={(e) => handleAddOwnership(e, asset.asset_id)}
                              className="bg-white border border-[#09090B] p-4 space-y-3"
                            >
                              <div className="font-mono text-[11px] uppercase font-semibold text-[#09090B]">
                                {t("ownerAssets.addJointCoHolder")}
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    {t("ownerAssets.coHolderPerson")}
                                  </label>
                                  <select
                                    required
                                    value={ownerPersonId}
                                    onChange={(e) => setOwnerPersonId(e.target.value)}
                                    className="input-ledger text-xs py-1.5"
                                  >
                                    <option value="">{t("ownerAssets.selectCoHolder")}</option>
                                    {data.people
                                      .filter((p) => !assetOwnership.some((o) => o.person_id === p.person_id))
                                      .map((p) => (
                                        <option key={p.person_id} value={p.person_id}>
                                          {p.display_name}
                                        </option>
                                      ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    {t("ownerAssets.ownershipSharePct")}
                                  </label>
                                  <input
                                    type="number"
                                    min={0.01}
                                    max={100}
                                    step="0.01"
                                    required
                                    value={ownershipShare}
                                    onChange={(e) => setOwnershipShare(e.target.value)}
                                    className="input-ledger font-mono text-xs py-1.5"
                                  />
                                </div>
                              </div>
                              <div className="flex justify-end gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setShowAddForm(false)}
                                  className="btn-secondary text-xs py-1.5"
                                >
                                  {t("common.cancel")}
                                </button>
                                <button type="submit" className="btn-primary text-xs py-1.5">
                                  {t("ownerAssets.saveCoHolder")}
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
          )}
        </div>
          );
        })()
      )}
    </div>
  );
}
