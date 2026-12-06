import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Edit3, Plus, Check, X } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import type { OwnerAsset, OwnerEstateResponse } from "../../types";

const ASSET_TYPES = [
  "BANK_ACCOUNT",
  "MUTUAL_FUND",
  "INSURANCE",
  "FIXED_DEPOSIT",
  "DEMAT_EQUITY",
  "PPF_EPF",
];

const CLAIM_ROUTES = ["NOMINEE", "JOINT_HOLDER", "LEGAL_HEIR", "EXECUTOR"];

export function OwnerEstatePage() {
  const [data, setData] = useState<OwnerEstateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [expandedAssetId, setExpandedAssetId] = useState<number | null>(null);
  const [showAddAsset, setShowAddAsset] = useState(false);

  // Create asset state
  const [institutionId, setInstitutionId] = useState<string>("");
  const [assetType, setAssetType] = useState<string>("BANK_ACCOUNT");
  const [rawIdentifier, setRawIdentifier] = useState<string>("");
  const [creating, setCreating] = useState(false);

  // Inline edit asset state
  const [editingAssetId, setEditingAssetId] = useState<number | null>(null);
  const [editAssetType, setEditAssetType] = useState<string>("");
  const [editAccountMask, setEditAccountMask] = useState<string>("");

  // Sub-record forms (scoped to expanded asset)
  const [ownerPersonId, setOwnerPersonId] = useState<string>("");
  const [ownershipShare, setOwnershipShare] = useState<string>("100");

  const [nomineePersonId, setNomineePersonId] = useState<string>("");
  const [allocationPct, setAllocationPct] = useState<string>("100");
  const [isMinor, setIsMinor] = useState<boolean>(false);
  const [appointeePersonId, setAppointeePersonId] = useState<string>("");

  const [claimantPersonId, setClaimantPersonId] = useState<string>("");
  const [claimRoute, setClaimRoute] = useState<string>("NOMINEE");

  const loadEstate = async () => {
    try {
      const res = await api.getOwnerEstate();
      setData(res);
      if (!institutionId && res.institutions.length > 0) {
        setInstitutionId(String(res.institutions[0].institution_id));
      }
      if (!ownerPersonId && res.people.length > 0) {
        const firstId = String(res.people[0].person_id);
        setOwnerPersonId(firstId);
        setNomineePersonId(firstId);
        setClaimantPersonId(firstId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load estate");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEstate();
  }, []);

  const isFrozen =
    data?.estate?.status === "RELEASE_APPROVED" || data?.estate?.status === "ARCHIVED";

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createAsset({
        institution_id: Number(institutionId),
        asset_type: assetType,
        raw_identifier: rawIdentifier.trim(),
      });
      setRawIdentifier("");
      setShowAddAsset(false);
      setNotice(`Registered asset #${res.asset_id}. Raw identifier hashed with HMAC-SHA-256.`);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create asset");
    } finally {
      setCreating(false);
    }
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
    setError(null);
    setNotice(null);
    try {
      await api.addOwnership(assetId, {
        person_id: Number(ownerPersonId),
        ownership_share: Number(ownershipShare),
      });
      setNotice(`Added ownership share to asset #${assetId}.`);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add ownership share");
    }
  };

  const handleAddNomination = async (e: React.FormEvent, assetId: number) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.addNomination(assetId, {
        nominee_person_id: Number(nomineePersonId),
        appointee_person_id: isMinor && appointeePersonId ? Number(appointeePersonId) : null,
        allocation_pct: Number(allocationPct),
        is_minor: isMinor,
      });
      setNotice(`Added nomination to asset #${assetId}.`);
      setIsMinor(false);
      setAppointeePersonId("");
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add nomination");
    }
  };

  const handleAddDesignation = async (e: React.FormEvent, assetId: number) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await api.addDesignation(assetId, {
        claimant_person_id: Number(claimantPersonId),
        claim_route: claimRoute,
      });
      setNotice(`Added claimant designation to asset #${assetId}.`);
      await loadEstate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add designation");
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-4 mb-6">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
            OWNER ESTATE REGISTRY
            {data?.estate ? ` · ESTATE #${data.estate.estate_id}` : ""}
          </div>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Estate & Assets</h1>
            {data?.estate && <StatusBadge status={data.estate.status} />}
          </div>
        </div>

        <button
          type="button"
          disabled={isFrozen}
          onClick={() => setShowAddAsset((v) => !v)}
          className="btn-primary"
        >
          <Plus className="h-3.5 w-3.5" />
          {showAddAsset ? "Close Form" : "Register Asset"}
        </button>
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

      {isFrozen && (
        <div className="mb-6 border-2 border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          ESTATE FROZEN ({data?.estate?.status}): New asset creation is locked.
        </div>
      )}

      {showAddAsset && data && (
        <form onSubmit={handleCreateAsset} className="card-ledger p-5 mb-6 space-y-4">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            Register New Asset
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
                Institution
              </label>
              <select
                value={institutionId}
                onChange={(e) => setInstitutionId(e.target.value)}
                className="input-ledger text-sm"
                required
              >
                {data.institutions.map((inst) => (
                  <option key={inst.institution_id} value={inst.institution_id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
                Asset Type
              </label>
              <select
                value={assetType}
                onChange={(e) => setAssetType(e.target.value)}
                className="input-ledger font-mono text-xs"
                required
              >
                {ASSET_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
                Raw Account / Folio / Policy ID
              </label>
              <input
                type="text"
                required
                minLength={4}
                value={rawIdentifier}
                onChange={(e) => setRawIdentifier(e.target.value)}
                placeholder="e.g. 501002938471"
                className="input-ledger font-mono text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-[11px] text-[#71717A]">
              Stored as masked display value + PostgreSQL pgcrypto HMAC-SHA-256 hash.
            </span>
            <button type="submit" disabled={creating} className="btn-primary">
              {creating ? "REGISTERING..." : "SAVE ASSET"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">LOADING ESTATE LEDGER...</div>
      ) : !data || data.assets.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          No assets registered in this estate yet.
        </div>
      ) : (
        <div className="space-y-4">
          {data.assets.map((asset) => {
            const isExpanded = expandedAssetId === asset.asset_id;
            const isEditing = editingAssetId === asset.asset_id;
            const assetOwnership = data.ownership_shares.filter(
              (o) => o.asset_id === asset.asset_id
            );
            const assetNominations = data.nominations.filter(
              (n) => n.asset_id === asset.asset_id
            );
            const assetDesignations = data.designations.filter(
              (d) => d.asset_id === asset.asset_id
            );

            return (
              <div key={asset.asset_id} className="card-ledger">
                <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedAssetId(isExpanded ? null : asset.asset_id)
                    }
                    className="flex items-center gap-3 text-left"
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 text-[#52525B]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#52525B]" />
                    )}
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs text-[#71717A]">
                          #{asset.asset_id}
                        </span>
                        <span className="font-semibold text-sm">{asset.asset_type}</span>
                        <span className="text-[#A1A1AA]">·</span>
                        <span className="text-sm text-[#52525B]">
                          {asset.institution_name}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-[#71717A] tabular-nums">
                        {asset.account_mask}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-4">
                    <div className="hidden sm:flex items-center gap-3 font-mono text-[11px] text-[#71717A]">
                      <span>OWN: {assetOwnership.length}</span>
                      <span>NOM: {assetNominations.length}</span>
                      <span>DESIG: {assetDesignations.length}</span>
                    </div>

                    {!isEditing && (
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
                            {t}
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

                {isExpanded && (
                  <div className="border-t border-[#E4E4E7] bg-[#F8F8F9]/60 p-5 grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* Ownership Shares */}
                    <div className="bg-white border border-[#E4E4E7] p-4 flex flex-col justify-between space-y-4">
                      <div>
                        <div className="font-mono text-[11px] uppercase tracking-wider font-semibold mb-3">
                          Ownership Shares
                        </div>
                        {assetOwnership.length === 0 ? (
                          <p className="text-xs text-[#71717A]">No ownership shares recorded.</p>
                        ) : (
                          <ul className="divide-y divide-[#E4E4E7] text-xs">
                            {assetOwnership.map((o, idx) => (
                              <li
                                key={`${o.person_id}-${idx}`}
                                className="py-2 flex items-center justify-between"
                              >
                                <span>{o.display_name || o.person_name || `Person #${o.person_id}`}</span>
                                <span className="font-mono tabular-nums font-medium">
                                  {o.ownership_share}%
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => handleAddOwnership(e, asset.asset_id)}
                        className="pt-3 border-t border-[#E4E4E7] space-y-2"
                      >
                        <select
                          value={ownerPersonId}
                          onChange={(e) => setOwnerPersonId(e.target.value)}
                          className="input-ledger text-xs py-1.5"
                        >
                          {data.people.map((p) => (
                            <option key={p.person_id} value={p.person_id}>
                              {p.display_name}
                            </option>
                          ))}
                        </select>
                        <div className="flex gap-2">
                          <input
                            type="number"
                            min={0.01}
                            max={100}
                            step="0.01"
                            required
                            value={ownershipShare}
                            onChange={(e) => setOwnershipShare(e.target.value)}
                            placeholder="Share %"
                            className="input-ledger font-mono text-xs py-1.5"
                          />
                          <button type="submit" className="btn-secondary py-1.5 shrink-0">
                            Add
                          </button>
                        </div>
                      </form>
                    </div>

                    {/* Nominations */}
                    <div className="bg-white border border-[#E4E4E7] p-4 flex flex-col justify-between space-y-4">
                      <div>
                        <div className="font-mono text-[11px] uppercase tracking-wider font-semibold mb-3">
                          Nominations
                        </div>
                        {assetNominations.length === 0 ? (
                          <p className="text-xs text-[#71717A]">No nominees recorded.</p>
                        ) : (
                          <ul className="divide-y divide-[#E4E4E7] text-xs">
                            {assetNominations.map((n, idx) => (
                              <li key={`${n.nominee_person_id}-${idx}`} className="py-2 space-y-0.5">
                                <div className="flex items-center justify-between">
                                  <span className="font-medium">
                                    {n.nominee_name || `Person #${n.nominee_person_id}`}
                                  </span>
                                  <span className="font-mono tabular-nums">
                                    {n.allocation_pct}%
                                  </span>
                                </div>
                                {n.is_minor && (
                                  <div className="font-mono text-[10px] text-[#71717A]">
                                    MINOR · APPOINTEE: {n.appointee_name || "NONE"}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => handleAddNomination(e, asset.asset_id)}
                        className="pt-3 border-t border-[#E4E4E7] space-y-2"
                      >
                        <select
                          value={nomineePersonId}
                          onChange={(e) => setNomineePersonId(e.target.value)}
                          className="input-ledger text-xs py-1.5"
                        >
                          {data.people.map((p) => (
                            <option key={p.person_id} value={p.person_id}>
                              {p.display_name}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={0.01}
                            max={100}
                            step="0.01"
                            required
                            value={allocationPct}
                            onChange={(e) => setAllocationPct(e.target.value)}
                            placeholder="Alloc %"
                            className="input-ledger font-mono text-xs py-1.5"
                          />
                          <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={isMinor}
                              onChange={(e) => setIsMinor(e.target.checked)}
                            />
                            Minor
                          </label>
                        </div>
                        {isMinor && (
                          <select
                            value={appointeePersonId}
                            onChange={(e) => setAppointeePersonId(e.target.value)}
                            className="input-ledger text-xs py-1.5"
                            required
                          >
                            <option value="">Select appointee...</option>
                            {data.people.map((p) => (
                              <option key={p.person_id} value={p.person_id}>
                                {p.display_name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button type="submit" className="btn-secondary w-full py-1.5">
                          Add Nomination
                        </button>
                      </form>
                    </div>

                    {/* Designations */}
                    <div className="bg-white border border-[#E4E4E7] p-4 flex flex-col justify-between space-y-4">
                      <div>
                        <div className="font-mono text-[11px] uppercase tracking-wider font-semibold mb-3">
                          Claimant Designations
                        </div>
                        {assetDesignations.length === 0 ? (
                          <p className="text-xs text-[#71717A]">No claimants designated.</p>
                        ) : (
                          <ul className="divide-y divide-[#E4E4E7] text-xs">
                            {assetDesignations.map((d, idx) => (
                              <li
                                key={`${d.claimant_person_id}-${idx}`}
                                className="py-2 flex items-center justify-between gap-2"
                              >
                                <span>
                                  {d.claimant_name || `Person #${d.claimant_person_id}`}
                                </span>
                                <StatusBadge status={d.claim_route} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <form
                        onSubmit={(e) => handleAddDesignation(e, asset.asset_id)}
                        className="pt-3 border-t border-[#E4E4E7] space-y-2"
                      >
                        <select
                          value={claimantPersonId}
                          onChange={(e) => setClaimantPersonId(e.target.value)}
                          className="input-ledger text-xs py-1.5"
                        >
                          {data.people.map((p) => (
                            <option key={p.person_id} value={p.person_id}>
                              {p.display_name}
                            </option>
                          ))}
                        </select>
                        <div className="flex gap-2">
                          <select
                            value={claimRoute}
                            onChange={(e) => setClaimRoute(e.target.value)}
                            className="input-ledger font-mono text-xs py-1.5"
                          >
                            {CLAIM_ROUTES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                          <button type="submit" className="btn-secondary py-1.5 shrink-0">
                            Add
                          </button>
                        </div>
                      </form>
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
}