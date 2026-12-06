import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import type { ReleaseSummaryResponse } from "../../types";

export function ReleaseSummaryPage() {
  const { user } = useAuth();
  const [data, setData] = useState<ReleaseSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getReleaseSummary()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load summary"))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <div className="flex items-end justify-between border-b border-[#E4E4E7] pb-4 mb-6">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
            {data?.scope || "RELEASE LEDGER"}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight mt-1">Release Summary</h1>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">LOADING RELEASE SUMMARY...</div>
      ) : !data || data.items.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          No release records available in your authorized scope.
        </div>
      ) : (
        <div className="card-ledger overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-[11px] uppercase tracking-wider text-[#52525B]">
                <th className="py-3 px-4">Asset</th>
                <th className="py-3 px-4">Institution</th>
                <th className="py-3 px-4">Account Mask</th>
                <th className="py-3 px-4">Release Outcome</th>
                <th className="py-3 px-4">Workflow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7] text-sm">
              {data.items.map((item) => (
                <tr key={`${item.asset_id}-${item.workflow_id ?? "none"}`} className="hover:bg-[#F8F8F9]">
                  <td className="py-3 px-4 font-medium">
                    <span className="font-mono text-xs text-[#71717A] mr-2">#{item.asset_id}</span>
                    {item.asset_type}
                  </td>
                  <td className="py-3 px-4 text-[#52525B]">{item.institution_name}</td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{item.account_mask}</td>
                  <td className="py-3 px-4">
                    <StatusBadge status={item.release_outcome || "NOT_RELEASED"} />
                    {item.deferred_reason && <p className="mt-1 text-xs text-[#52525B]">{item.deferred_reason}</p>}
                  </td>
                  <td className="py-3 px-4">
                    {item.workflow_id ? (
                      <div className="flex items-center gap-2">
                        <StatusBadge status={item.workflow_status} />
                        {user?.role === "CLAIMANT" && (
                          <Link
                            to={`/claimant/workflows/${item.workflow_id}`}
                            className="font-mono text-xs underline hover:text-[#52525B]"
                          >
                            Open #{item.workflow_id}
                          </Link>
                        )}
                      </div>
                    ) : (
                      <span className="font-mono text-xs text-[#A1A1AA]">—</span>
                    )}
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