import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Edit3, Plus, Check, X, Users, ShieldCheck, Percent, List, GitFork } from "lucide-react";
import { Link } from "react-router-dom";
import { api, OWNER_RELEASE_VETOED } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import type { OwnerAsset, OwnerEstateResponse } from "../../types";
import { humanLabel } from "../../utils/labels";

import { ASSET_TYPES, AssetRegistrationForm } from "./AssetRegistrationForm";
import { EstateGraphView } from "./EstateGraphView";

function getClaimRoutesForAsset(assetType: string): string[] {
  if (assetType === "INSURANCE" || assetType === "PPF_EPF") {
    return ["STATUTORY_NOMINEE", "LEGAL_HEIR"];
  }
  return ["STATUTORY_NOMINEE", "JOINT_HOLDER", "LEGAL_HEIR"];
}

type AssetTab = "nominations" | "designations" | "ownership";

export function OwnerEstatePage() {
  const [data, setData] = useState<OwnerEstateResponse | null>(null);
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

  // Inline edit asset state
  const [editingAssetId, setEditingAssetId] = useState<number | null>(null);
  const [editAssetType, setEditAssetType] = useState<string>("");
  const [editAccountMask, setEditAccountMask] = useState<string>("");

  // Sub-record forms (start blank so nothing looks pre-assigned)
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
      const res = await api.getOwnerEstate();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load estate");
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
      setError(err instanceof Error ? err.message : "Estate setup failed");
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
      setError(err instanceof Error ? err.message : "Could not remove this claimant");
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
    setNotice("Asset saved. Next: add a nominee below, assign a claimant, and attach a supporting document.");
  };

  const startEdit = (asset: OwnerAsset) => {
    setEditingAssetId(asset.asset_id);
    setEditAssetType(asset.asset_type);
    setEditAccountMask(asset.account_mask);
  };

  const handleSaveEdit = async (assetId: number) => {
    setError(null);
    setNotice(null);
    try {
      await api.updateAsset(assetId, {
        asset_type: editAssetType,
        account_mask: editAccountMask.trim(),
      });
      setEditingAssetId(null);
      setNotice(`Updated asset #${assetId}.`);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update asset");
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
      setNotice(`Added co-holder share to asset #${assetId}.`);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add ownership share");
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
          ? `Saved nomination and granted Statutory Nominee claimant access on asset #${assetId}.`
          : `Added nomination to asset #${assetId}.`
      );
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add nomination");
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
      setNotice(`Designated claimant on asset #${assetId}.`);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add designation");
    }
  };

  const totalAssets = data?.assets.length ?? 0;
  const readyAssets = data?.assets.filter((asset) =>
    asset.has_claimant && asset.has_documents && asset.documentation_status === "READY"
    && !asset.missing_nomination_detail && !asset.missing_checklist
  ).length ?? 0;
  const estateStatus = data?.estate?.status;
  const estateLabel = estateStatus === "DISPUTED" ? "Release blocked" : humanLabel(estateStatus);
  const statusHint = estateStatus === "DISPUTED" ? "You can edit your estate."
    : estateStatus === "ACTIVE" ? "Private to you until release" : "Estate changes are locked.";

  if (data && !data.estate) {
    return (
      <section className="card-ledger p-6 max-w-lg space-y-4">
        <h1 className="text-2xl font-semibold">Set up your estate</h1>
        <p className="text-sm text-[#52525B]">
          Add an asset, link supporting documents, and choose who can see the asset after release.
        </p>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        <button type="button" onClick={handleSetup} disabled={creating} className="btn-primary">
          {creating ? "Setting up…" : "Set up my estate"}
        </button>
      </section>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-4 mb-6">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
            OWNER PORTAL
          </div>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">My Estate</h1>
            {data?.estate && <StatusBadge status={estateStatus === "DISPUTED" ? "BLOCKED" : data.estate.status} />}
          </div>
          <p className="mt-1 text-xs text-[#71717A]">
            Register your accounts here, record bank nominees, and choose who receives access after release.
          </p>
        </div>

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
          {showAddAsset ? "Close Form" : "Register Asset"}
        </button>
      </div>

      {data?.estate && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
          <div className="card-ledger p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              Estate Status
            </div>
            <div className="mt-1 text-base font-semibold text-[#09090B]">
              {estateLabel}
            </div>
            <div className="mt-0.5 text-xs text-[#71717A]">{statusHint}</div>
          </div>

          <div className="card-ledger p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              Registered Assets
            </div>
            <div className="mt-1 text-base font-semibold text-[#09090B] tabular-nums">
              {totalAssets}
            </div>
            <div className="mt-0.5 text-xs text-[#71717A]">
              Accounts & policies in your estate vault
            </div>
          </div>

          <div className="card-ledger p-4">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              Ready for Release
            </div>
            <div className="mt-1 text-base font-semibold text-[#09090B] tabular-nums">
              {readyAssets} / {totalAssets}
            </div>
            <div className="mt-0.5 text-xs text-[#71717A]">
              Check each asset for missing details
            </div>
          </div>
        </div>
      )}

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="underline ml-4">
            DISMISS
          </button>
        </div>
      )}

      {isFrozen && data?.estate && (
        <div className="mb-6 border-2 border-[#09090B] bg-[#F8F8F9] px-4 py-3 text-xs">
          {estateStatus === "PENDING_VERIFICATION"
            ? "A release request is pending. Estate editing is paused."
            : "This estate is read-only after release."}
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
        <div className="font-mono text-xs text-[#71717A]">LOADING ESTATE LEDGER...</div>
      ) : !data || data.assets.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          No assets registered in this estate yet. Click <strong>Register Asset</strong> above to add one.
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
              humanLabel(a.asset_type).toLowerCase().includes(q)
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
                placeholder="Filter by bank, type, or mask…"
                className="input-ledger text-xs py-1.5 w-52"
              />
              <div className="inline-flex border border-[#E4E4E7] bg-[#F8F8F9] p-0.5 text-[11px] font-mono">
                {([["all", "All"], ["attention", "Needs Attention"], ["ready", "Ready"]] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReadinessFilter(key)}
                    className={`px-2.5 py-1 transition-colors ${
                      readinessFilter === key ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                    }`}
                  >
                    {label}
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
                List
              </button>
              <button
                type="button"
                onClick={() => setViewMode("graph")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  viewMode === "graph" ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                }`}
              >
                <GitFork className="h-3.5 w-3.5" />
                Graph
              </button>
            </div>
          </div>

          {filteredAssets.length === 0 ? (
            <div className="card-ledger p-6 text-center text-xs text-[#71717A]">
              No assets match your filter.{" "}
              <button type="button" onClick={() => { setSearchQuery(""); setReadinessFilter("all"); }} className="underline text-[#09090B]">
                Reset filters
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
              <div key={asset.asset_id} className="card-ledger overflow-hidden">
                {/* Clean Asset Row Header */}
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
                        <span className="font-mono text-xs text-[#71717A]">#{asset.asset_id}</span>
                        <span className="font-semibold text-sm text-[#09090B]">
                          {asset.institution_name}
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 bg-[#F4F4F5] text-[#52525B]">
                          {humanLabel(asset.asset_type)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-[#71717A] tabular-nums">
                        {asset.account_mask}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="hidden md:flex items-center gap-2 font-mono text-[11px]">
                      <span className="px-2 py-1 border border-[#E4E4E7] bg-white text-[#52525B]">
                        Nominated: {totalNomPct}%
                      </span>
                      <span className="px-2 py-1 border border-[#E4E4E7] bg-white text-[#52525B]">
                        {assetDesignations.length} {assetDesignations.length === 1 ? "Claimant" : "Claimants"}
                      </span>
                    </div>

                    {!isEditing && !isFrozen && (
                      <button
                        type="button"
                        onClick={() => startEdit(asset)}
                        className="btn-ghost"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    )}
                  </div>
                </div>

                {(!asset.has_documents || asset.documentation_status !== "READY" || !asset.has_claimant || asset.missing_nomination_detail || asset.missing_checklist) && (
                  <div className="px-5 pb-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#52525B]">
                    {(!asset.has_documents || asset.documentation_status !== "READY") && (isFrozen ? <span>Supporting document missing</span> : (
                      <Link className="underline" to={`/owner/documents?asset=${asset.asset_id}`}>Attach supporting document</Link>
                    ))}
                    {(!asset.has_claimant || asset.missing_checklist) && (isFrozen ? <span>Claimant or claim route missing</span> : (
                      <button type="button" className="underline" onClick={() => {
                        setExpandedAssetId(asset.asset_id);
                        setActiveTab("designations");
                        setShowAddForm(true);
                      }}>Review claimant assignment</button>
                    ))}
                    {asset.missing_nomination_detail && (isFrozen ? <span>Nomination detail missing</span> : (
                      <button type="button" className="underline" onClick={() => {
                        setExpandedAssetId(asset.asset_id);
                        setActiveTab("nominations");
                        setShowAddForm(true);
                      }}>Review nomination details</button>
                    ))}
                  </div>
                )}

                {/* Inline Edit Bar */}
                {isEditing && (
                  <div className="px-5 py-3 bg-[#F8F8F9] border-t border-[#E4E4E7] flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                        Asset Type
                      </label>
                      <select
                        value={editAssetType}
                        onChange={(e) => setEditAssetType(e.target.value)}
                        className="input-ledger font-mono text-xs py-1.5"
                      >
                        {ASSET_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {humanLabel(t)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                        Account Mask
                      </label>
                      <input
                        type="text"
                        value={editAccountMask}
                        onChange={(e) => setEditAccountMask(e.target.value)}
                        className="input-ledger font-mono text-xs py-1.5"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(asset.asset_id)}
                      className="btn-primary py-1.5"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingAssetId(null)}
                      className="btn-secondary py-1.5"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  </div>
                )}

                {/* Focused Tabbed Asset Detail Panel */}
                {isExpanded && (
                  <div className="border-t border-[#E4E4E7] bg-[#FAFAFA]">
                    {/* Tab Strip */}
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
                        Nominations ({totalNomPct}%)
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
                        Claimant Access ({assetDesignations.length})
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
                        Ownership ({totalOwnPct}%)
                      </button>
                    </div>

                    {/* Tab Body */}
                    <div className="p-5">
                      {/* TAB 1: NOMINATIONS */}
                      {activeTab === "nominations" && (
                        <div className="space-y-4 max-w-2xl">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[#09090B]">
                                Registered Bank / Institution Nominees
                              </h3>
                              <p className="text-xs text-[#71717A] mt-0.5">
                                Who is officially nominated on this account. Total allocation is capped at 100% by PostgreSQL.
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
                                {showAddForm ? "Cancel" : "Add Nominee"}
                              </button>
                            )}
                          </div>

                          {/* Allocation Meter */}
                          <div>
                            <div className="flex justify-between font-mono text-[11px] text-[#52525B] mb-1">
                              <span>{totalNomPct}% allocated</span>
                              <span>{remainingNomPct}% remaining</span>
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
                              No nominees added yet. Click <strong>Add Nominee</strong> to assign a nominee share.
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
                                      {n.nominee_name || `Person #${n.nominee_person_id}`}
                                    </div>
                                    {n.is_minor && (
                                      <div className="font-mono text-[10px] text-[#71717A] mt-0.5">
                                        MINOR · ADULT APPOINTEE: {n.appointee_name || "NONE"}
                                      </div>
                                    )}
                                  </div>
                                  <span className="font-mono font-semibold tabular-nums text-sm">
                                    {n.allocation_pct}%
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}

                          {showAddForm && (() => {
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
                                  New Nominee Entry
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div>
                                    <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                      Nominee Person
                                    </label>
                                    <select
                                      required
                                      value={nomineePersonId}
                                      onChange={(e) => setNomineePersonId(e.target.value)}
                                      className="input-ledger text-xs py-1.5"
                                    >
                                      <option value="">Select person...</option>
                                      {eligibleNominees.map((p) => (
                                        <option key={p.person_id} value={p.person_id}>
                                          {p.display_name}{p.role === "CLAIMANT" ? " (Claimant)" : ""}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                      Share Percentage (1 – 100)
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
                                  Nominee is a minor (&lt; 18) — requires an adult appointee (ADR 0016)
                                </label>

                                {isMinor && (
                                  <div>
                                    <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                      Adult Appointee
                                    </label>
                                    <select
                                      value={appointeePersonId}
                                      onChange={(e) => setAppointeePersonId(e.target.value)}
                                      className="input-ledger text-xs py-1.5"
                                      required
                                    >
                                      <option value="">Select adult appointee...</option>
                                      {eligibleNominees
                                        .filter((p) => String(p.person_id) !== nomineePersonId)
                                        .map((p) => (
                                          <option key={p.person_id} value={p.person_id}>
                                            {p.display_name}{p.role === "CLAIMANT" ? " (Claimant)" : ""}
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
                                    Also grant post-release Claimant Access to <strong>{autoClaimant.display_name}</strong> (Statutory Nominee)
                                  </label>
                                )}

                                <div className="flex justify-end gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => setShowAddForm(false)}
                                    className="btn-secondary text-xs py-1.5"
                                  >
                                    Cancel
                                  </button>
                                  <button type="submit" className="btn-primary text-xs py-1.5">
                                    Save Nominee
                                  </button>
                                </div>
                              </form>
                            );
                          })()}
                        </div>
                      )}

                      {/* TAB 2: CLAIMANT DESIGNATIONS */}
                      {activeTab === "designations" && (
                        <div className="space-y-4 max-w-2xl">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[#09090B]">
                                Post-Release Claimant Access
                              </h3>
                              <p className="text-xs text-[#71717A] mt-0.5">
                                Who LegacyLedger will unlock this asset for after estate release, and via which legal claim route.
                              </p>
                            </div>
                            {!isFrozen && (
                              <button
                                type="button"
                                onClick={() => setShowAddForm((v) => !v)}
                                className="btn-secondary text-xs py-1.5"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {showAddForm ? "Cancel" : "Designate Claimant"}
                              </button>
                            )}
                          </div>

                          {assetDesignations.length === 0 ? (
                            <div className="bg-white border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                              No claimant designated yet. Unassigned assets are safely marked <strong>DEFERRED</strong> at release.
                            </div>
                          ) : (
                            <ul className="bg-white border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {assetDesignations.map((d, idx) => (
                                <li
                                  key={`${d.claimant_person_id}-${idx}`}
                                  className="px-4 py-3 flex items-center justify-between text-xs"
                                >
                                  <span className="font-medium text-[#09090B]">
                                    {d.claimant_name || `Person #${d.claimant_person_id}`}
                                  </span>
                                  <div className="flex items-center gap-3">
                                    <StatusBadge status={humanLabel(d.claim_route)} />
                                    {!isFrozen && (
                                      <button type="button" className="underline"
                                        onClick={() => handleRemoveDesignation(asset.asset_id, d.claimant_person_id)}>
                                        Remove
                                      </button>
                                    )}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}

                          {showAddForm && (
                            <form
                              onSubmit={(e) => handleAddDesignation(e, asset.asset_id)}
                              className="bg-white border border-[#09090B] p-4 space-y-3"
                            >
                              <div className="font-mono text-[11px] uppercase font-semibold text-[#09090B]">
                                Designate Claimant
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    Claimant Person
                                  </label>
                                  <select
                                    required
                                    value={claimantPersonId}
                                    onChange={(e) => setClaimantPersonId(e.target.value)}
                                    className="input-ledger text-xs py-1.5"
                                  >
                                    <option value="">Select claimant...</option>
                                    {data.people.filter((p) => p.role === "CLAIMANT").map((p) => (
                                      <option key={p.person_id} value={p.person_id}>
                                        {p.display_name}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    Claim Route
                                  </label>
                                  <select
                                    value={claimRoute}
                                    onChange={(e) => setClaimRoute(e.target.value)}
                                    className="input-ledger font-mono text-xs py-1.5"
                                  >
                                    {getClaimRoutesForAsset(asset.asset_type).map((r) => (
                                      <option key={r} value={r}>
                                        {humanLabel(r)}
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
                                  Cancel
                                </button>
                                <button type="submit" className="btn-primary text-xs py-1.5">
                                  Save Designation
                                </button>
                              </div>
                            </form>
                          )}
                        </div>
                      )}

                      {/* TAB 3: OWNERSHIP SHARES */}
                      {activeTab === "ownership" && (
                        <div className="space-y-4 max-w-2xl">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold text-[#09090B]">
                                Current Account Holders
                              </h3>
                              <p className="text-xs text-[#71717A] mt-0.5">
                                Who owns this account right now while the owner is alive. Only add another person for joint accounts.
                              </p>
                            </div>
                            {!isFrozen && (
                              <button
                                type="button"
                                onClick={() => setShowAddForm((v) => !v)}
                                className="btn-secondary text-xs py-1.5"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {showAddForm ? "Cancel" : "Add Co-Holder"}
                              </button>
                            )}
                          </div>

                          {assetOwnership.length === 0 ? (
                            <div className="bg-white border border-dashed border-[#D4D4D8] p-4 text-xs text-[#71717A]">
                              No ownership shares recorded yet.
                            </div>
                          ) : (
                            <ul className="bg-white border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {assetOwnership.map((o, idx) => (
                                <li
                                  key={`${o.person_id}-${idx}`}
                                  className="px-4 py-3 flex items-center justify-between text-xs"
                                >
                                  <span className="font-medium text-[#09090B]">
                                    {o.display_name || o.person_name || `Person #${o.person_id}`}
                                  </span>
                                  <span className="font-mono font-semibold tabular-nums text-sm">
                                    {o.ownership_share}%
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}

                          {showAddForm && (
                            <form
                              onSubmit={(e) => handleAddOwnership(e, asset.asset_id)}
                              className="bg-white border border-[#09090B] p-4 space-y-3"
                            >
                              <div className="font-mono text-[11px] uppercase font-semibold text-[#09090B]">
                                Add Joint Co-Holder
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label className="block font-mono text-[10px] uppercase text-[#52525B] mb-1">
                                    Co-Holder Person
                                  </label>
                                  <select
                                    required
                                    value={ownerPersonId}
                                    onChange={(e) => setOwnerPersonId(e.target.value)}
                                    className="input-ledger text-xs py-1.5"
                                  >
                                    <option value="">Select co-holder...</option>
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
                                    Ownership Share (%)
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
                                  Cancel
                                </button>
                                <button type="submit" className="btn-primary text-xs py-1.5">
                                  Save Co-Holder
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
