import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import type { ClaimantAssetRow } from "../../types";

export function ClaimantAssetsPage() {
  const [rows, setRows] = useState<ClaimantAssetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getMyClaimantAssets()
      .then(setRows)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load assigned claims"))
      .finally(() => setLoading(false));
  }, []);

  const settledCount = rows.filter((r) => r.workflow_status === "SETTLED").length;
  const activeCount = rows.length - settledCount;

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          AUTHORIZED CLAIMANT SCOPE
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Assigned Claims</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-3 gap-4 mb-6">
        <div className="card-ledger p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Total Released Assets
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums">{rows.length}</div>
        </div>
        <div className="card-ledger p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Active Workflows
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums">{activeCount}</div>
        </div>
        <div className="card-ledger p-4">
          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Settled
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums">{settledCount}</div>
        </div>
      </div>

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">LOADING ASSIGNED ASSETS...</div>
      ) : rows.length === 0 ? (
        <div className="card-ledger p-8 text-center space-y-3">
          <p className="text-sm text-[#71717A]">
            No assets have been released to your account yet.
          </p>
          <Link to="/claimant/release-requests" className="btn-secondary inline-flex">
            Go to Release Requests
          </Link>
        </div>
      ) : (
        <div className="card-ledger overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-[11px] uppercase tracking-wider text-[#52525B]">
                <th className="py-3 px-4">Asset</th>
                <th className="py-3 px-4">Institution</th>
                <th className="py-3 px-4">Account Mask</th>
                <th className="py-3 px-4">Access Mode</th>
                <th className="py-3 px-4">Workflow Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7] text-sm">
              {rows.map((row) => (
                <tr key={row.workflow_id} className="hover:bg-[#F8F8F9]">
                  <td className="py-3 px-4 font-medium">
                    <span className="font-mono text-xs text-[#71717A] mr-2">#{row.asset_id}</span>
                    {row.asset_type}
                  </td>
                  <td className="py-3 px-4 text-[#52525B]">{row.institution_name}</td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{row.account_mask}</td>
                  <td className="py-3 px-4 font-mono text-xs text-[#52525B]">{row.access_mode}</td>
                  <td className="py-3 px-4">
                    <StatusBadge status={row.workflow_status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <Link
                      to={`/claimant/workflows/${row.workflow_id}`}
                      className="btn-secondary py-1.5 px-3"
                    >
                      Open #{row.workflow_id}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}