import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, List, Map } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { humanLabel } from "../../utils/labels";
import { AssetProvenance, AssetReleasedDocuments } from "./ClaimantDocumentsPage";
import type { ClaimantAssetRow, ReleaseSummaryItem } from "../../types";
import { ClaimantRoadmapView } from "./ClaimantRoadmapView";

export function ClaimantAssetsPage() {
  const [rows, setRows] = useState<ClaimantAssetRow[]>([]);
  const [held, setHeld] = useState<ReleaseSummaryItem[]>([]);
  const [viewMode, setViewMode] = useState<"roadmap" | "table">("roadmap");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const assets = api.getMyClaimantAssets().then(setRows);
    const summary = api.getReleaseSummary().then((result) =>
      setHeld(result.items.filter((item) => item.release_outcome === "DEFERRED")));
    Promise.allSettled([assets, summary])
      .then((results) => {
        const failure = results.find((result) => result.status === "rejected");
        if (failure?.status === "rejected") throw failure.reason;
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load your claims"))
      .finally(() => setLoading(false));
  }, []);

  const settledCount = rows.filter((r) => r.workflow_status === "SETTLED").length;
  const activeCount = rows.length - settledCount;

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          CLAIMANT PORTAL
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">My Claims</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="card-ledger p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Unlocked
          </div>
          <div className="mt-0.5 text-xl font-semibold font-mono tabular-nums">{rows.length}</div>
        </div>
        <div className="card-ledger p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            In Progress
          </div>
          <div className="mt-0.5 text-xl font-semibold font-mono tabular-nums">{activeCount}</div>
        </div>
        <div className="card-ledger p-3.5">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Settled
          </div>
          <div className="mt-0.5 text-xl font-semibold font-mono tabular-nums">{settledCount}</div>
        </div>
      </div>

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">LOADING YOUR CLAIMS...</div>
      ) : rows.length === 0 ? (
        <div className="card-ledger p-8 text-center space-y-3">
          <p className="text-sm text-[#71717A]">
            No assets have been released to your account yet.
          </p>
          <Link to="/claimant/release-requests" className="btn-secondary inline-flex">
            File a Death Certificate Release Request
          </Link>
        </div>
      ) : (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
              {viewMode === "roadmap"
                ? "Recommended Institution Visit Order"
                : `Authorized Claims (${rows.length})`}
            </div>
            <div className="inline-flex border border-[#E4E4E7] bg-[#F8F8F9] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("roadmap")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  viewMode === "roadmap" ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                }`}
              >
                <Map className="h-3.5 w-3.5" />
                Action Roadmap
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  viewMode === "table" ? "bg-[#09090B] text-white" : "text-[#52525B] hover:text-[#09090B]"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Table
              </button>
            </div>
          </div>

          {viewMode === "roadmap" ? (
            <ClaimantRoadmapView rows={rows} />
          ) : (
            <div className="card-ledger overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#52525B]">
                    <th className="py-3 px-4">Institution &amp; Asset</th>
                    <th className="py-3 px-4">Account Mask</th>
                    <th className="py-3 px-4">Checklist Progress</th>
                    <th className="py-3 px-4">Claim Stage</th>
                    <th className="py-3 px-4 text-right">Next Step</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-sm">
                  {rows.map((row) => {
                    const resolved = row.resolved_items ?? 0;
                    const total = row.total_items ?? 0;
                    const pct = total > 0 ? Math.round((resolved / total) * 100) : 0;

                    return (
                      <tr key={row.workflow_id} className="hover:bg-[#F8F8F9]">
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-[#09090B]">{row.institution_name}</div>
                          <div className="text-xs text-[#71717A]">{humanLabel(row.asset_type)}</div>
                          <AssetProvenance asset={row} />
                          <AssetReleasedDocuments asset={row} />
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-[#52525B]">
                          {row.account_mask}
                        </td>
                        <td className="py-3.5 px-4 min-w-[200px]">
                          <div className="flex items-center justify-between font-mono text-[10px] text-[#52525B] mb-1">
                            <span>{resolved} / {total} steps</span>
                            <span>{pct}%</span>
                          </div>
                          <div className="h-1.5 w-full bg-[#E4E4E7] overflow-hidden">
                            <div className="h-full bg-[#09090B]" style={{ width: `${pct}%` }} />
                          </div>
                          {row.next_step_title && row.workflow_status !== "SETTLED" && (
                            <div className="mt-1 text-[11px] text-[#71717A] truncate max-w-[240px]" title={row.next_step_title}>
                              Next: {row.next_step_title}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusBadge status={humanLabel(row.workflow_status)} />
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <Link
                            to={`/claimant/workflows/${row.workflow_id}`}
                            className="btn-secondary py-1.5 px-3 text-xs"
                          >
                            Continue Claim
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {held.length > 0 && (
        <section className="card-ledger mt-6 border-amber-200 bg-amber-50 p-4">
          <h2 className="font-semibold">Held Assets (Not Yet Released)</h2>
          <ul className="mt-2 divide-y divide-amber-200">
            {held.map((item) => (
              <li key={item.asset_id} className="py-2 text-sm">
                <p className="font-medium">{item.institution_name} · {humanLabel(item.asset_type)} · {item.account_mask}</p>
                <p className="text-zinc-700">{item.deferred_reason || "The release did not include this asset."}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
