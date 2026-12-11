import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { useI18n } from "../../i18n";
import type { ReleaseSummaryResponse } from "../../types";

export function ReleaseSummaryPage() {
  const { t, label } = useI18n();
  const { user } = useAuth();
  const [data, setData] = useState<ReleaseSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getReleaseSummary()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : t("summary.loadError")))
      .finally(() => setLoading(false));
  }, [t]);

  return (
    <div>
      <div className="flex items-end justify-between border-b border-[#E4E4E7] pb-4 mb-6">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
            {t("summary.kicker")}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight mt-1">{t("summary.title")}</h1>
        </div>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">{t("summary.loading")}</div>
      ) : !data || data.items.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          {t("summary.empty")}
        </div>
      ) : (
        <div className="card-ledger overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-[11px] uppercase tracking-wider text-[#52525B]">
                <th className="py-3 px-4">{t("summary.colAsset")}</th>
                <th className="py-3 px-4">{t("summary.colInstitution")}</th>
                <th className="py-3 px-4">{t("summary.colAccountMask")}</th>
                <th className="py-3 px-4">{t("summary.colOutcome")}</th>
                <th className="py-3 px-4">{t("summary.colClaimStatus")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4E4E7] text-sm">
              {data.items.map((item) => (
                <tr key={`${item.asset_id}-${item.workflow_id ?? "none"}`} className="hover:bg-[#F8F8F9]">
                  <td className="py-3 px-4 font-medium">
                    {label(item.asset_type)}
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
                            {t("summary.openClaim")}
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
