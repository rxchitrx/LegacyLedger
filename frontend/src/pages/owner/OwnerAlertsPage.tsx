import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { api, OWNER_RELEASE_VETOED } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { humanLabel } from "../../utils/labels";
import type { AuditEvent, OwnerReleaseAlert, ReleaseSummaryResponse } from "../../types";

const RELEASE_STEPS = [
  { label: "Certificate Filed", hint: "Claimant uploads proof" },
  { label: "Automated Check", hint: "Readability & owner name" },
  { label: "2-Min Veto Window", hint: "Owner can cancel" },
  { label: "Released / Vetoed", hint: "Final estate outcome" },
];

function formatRemaining(deadlineIso: string | null, nowMs: number): string | null {
  if (!deadlineIso) return null;
  const diffSec = Math.ceil((new Date(deadlineIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return "EXPIRED";
  const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const secs = String(diffSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function getReleaseStep(alert: OwnerReleaseAlert | undefined): { step: number; failed: boolean } {
  if (!alert) return { step: -1, failed: false };
  if (alert.certificate_check_outcome === "FAILED") return { step: 1, failed: true };
  if (alert.status === "PENDING") return { step: alert.veto_deadline_at ? 2 : 1, failed: false };
  return { step: 3, failed: alert.status === "CANCELLED_BY_VETO" };
}

export function OwnerAlertsPage() {
  const [alerts, setAlerts] = useState<OwnerReleaseAlert[]>([]);
  const [summary, setSummary] = useState<ReleaseSummaryResponse | null>(null);
  const [recentEvents, setRecentEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [reactivating, setReactivating] = useState(false);
  const [estateStatus, setEstateStatus] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const loadAll = async () => {
    try {
      const [alertList, summaryRes, estateRes, auditRes] = await Promise.all([
        api.getOwnerReleaseAlerts(),
        api.getReleaseSummary(),
        api.getOwnerEstate(),
        api.getPrivacyAudit(),
      ]);
      setAlerts(alertList);
      setSummary(summaryRes);
      setEstateStatus(estateRes.estate?.status ?? null);
      setRecentEvents(auditRes.events.slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load release information");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    window.addEventListener(OWNER_RELEASE_VETOED, loadAll);
    window.addEventListener("focus", loadAll);
    return () => {
      clearInterval(tick);
      window.removeEventListener(OWNER_RELEASE_VETOED, loadAll);
      window.removeEventListener("focus", loadAll);
    };
  }, []);

  const handleVeto = async (requestId: number) => {
    setBusyId(requestId);
    setError(null);
    setNotice(null);
    try {
      await api.vetoReleaseRequest(requestId);
      setNotice("Release blocked. You can edit your estate again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to exercise veto");
    } finally {
      setBusyId(null);
    }
  };

  const handleReactivate = async () => {
    setReactivating(true);
    setError(null);
    setNotice(null);
    try {
      await api.reactivateEstate();
      setNotice("Estate restored to Active. Future release requests can be filed when needed.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reactivate estate");
    } finally {
      setReactivating(false);
    }
  };

  const latest = alerts[0];
  const { step, failed } = getReleaseStep(latest);

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          LIVE-OWNER SAFEGUARD &amp; RELEASE STATUS
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Estate Release &amp; Veto</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          If a claimant submits a death certificate for your estate, you have a 2-minute veto window to cancel it before your assets unlock.
        </p>
      </div>

      {estateStatus === "DISPUTED" ? (
        <div className="card-ledger p-4 mb-6 flex flex-wrap items-center justify-between gap-4 text-sm">
          <div>
            <strong>Release blocked.</strong> The veto window is closed and you can edit your estate. Restore Active status whenever you want future claims to be eligible again.
          </div>
          <button
            type="button"
            disabled={reactivating}
            onClick={handleReactivate}
            className="btn-secondary shrink-0"
          >
            {reactivating ? "Restoring…" : "Restore Active Status"}
          </button>
        </div>
      ) : latest && <StepBar steps={RELEASE_STEPS} currentStep={step} failed={failed} />}

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">LOADING RELEASE STATUS...</div>
      ) : (
        <div className="space-y-8">
          {/* Active & Historical Release Requests */}
          <div>
            <h2 className="font-mono text-xs uppercase tracking-wider font-semibold mb-3">
              Release Requests Against Your Estate ({alerts.length})
            </h2>
            {alerts.length === 0 ? (
              <div className="card-ledger p-6 text-sm text-[#71717A]">
                Your estate is active and private. No release requests have been filed.
              </div>
            ) : (
              <div className="space-y-4">
                {alerts.map((alert) => {
                  const remaining = formatRemaining(alert.veto_deadline_at, nowMs);
                  const canVeto = alert.can_veto && remaining !== "EXPIRED";

                  return (
                    <div
                      key={alert.request_id}
                      className={`card-ledger ${canVeto ? "border-2 border-[#09090B]" : ""}`}
                    >
                      <div className="px-5 py-4 bg-[#F8F8F9] border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <span className="font-semibold text-sm">
                            Filed by {alert.claimant_name}
                          </span>
                          <StatusBadge status={humanLabel(alert.status)} />
                          <StatusBadge status={`Check: ${alert.certificate_check_outcome}`} />
                        </div>

                        {canVeto && (
                          <button
                            type="button"
                            disabled={busyId === alert.request_id}
                            onClick={() => handleVeto(alert.request_id)}
                            className="btn-primary"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {busyId === alert.request_id ? "Blocking…" : "I’m alive. Block release"}
                          </button>
                        )}
                      </div>

                      <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                        <div className="space-y-2">
                          <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                            <span className="text-[#71717A]">Request Reference</span>
                            <span className="font-mono">#{alert.request_id} (Estate #{alert.estate_id})</span>
                          </div>
                          <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                            <span className="text-[#71717A]">Veto Window Started</span>
                            <span className="font-mono tabular-nums">
                              {alert.veto_started_at ? new Date(alert.veto_started_at).toLocaleString() : "—"}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#71717A]">Veto Deadline</span>
                            <span className="font-mono tabular-nums">
                              {alert.status === "CANCELLED_BY_VETO" ? "Closed by veto"
                                : alert.veto_deadline_at ? new Date(alert.veto_deadline_at).toLocaleString()
                                : alert.status === "PENDING" && alert.certificate_check_outcome === "PASSED"
                                ? "Veto window hasn’t started" : "—"}
                            </span>
                          </div>
                        </div>

                        <div>
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#52525B] mb-2">
                            Owner Alert Dispatch Log
                          </div>
                          {alert.notifications.length === 0 ? (
                            <p className="text-[#71717A]">No alerts sent.</p>
                          ) : (
                            <div className="border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {alert.notifications.map((n) => (
                                <div key={n.notification_id} className="px-3 py-2 flex items-center justify-between">
                                  <span className="font-mono font-medium">{n.channel}</span>
                                  <StatusBadge status={n.status} />
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Merged Estate Release Summary Table */}
          {summary && summary.items.length > 0 && (
            <div>
              <h2 className="font-mono text-xs uppercase tracking-wider font-semibold mb-3">
                Asset Release Breakdown ({summary.items.length})
              </h2>
              <div className="card-ledger overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#52525B]">
                      <th className="py-3 px-4">Asset</th>
                      <th className="py-3 px-4">Institution</th>
                      <th className="py-3 px-4">Account Mask</th>
                      <th className="py-3 px-4">Release Outcome</th>
                      <th className="py-3 px-4">Claim Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E4E7] text-xs">
                    {summary.items.map((item) => (
                      <tr key={`${item.asset_id}-${item.workflow_id ?? "none"}`} className="hover:bg-[#F8F8F9]">
                        <td className="py-3 px-4 font-medium">
                          <div>{humanLabel(item.asset_type)}</div>
                          {item.claimant_name && (
                            <div className="text-[11px] font-normal text-[#71717A]">Claimant: {item.claimant_name}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[#52525B]">{item.institution_name}</td>
                        <td className="py-3 px-4 font-mono tabular-nums">{item.account_mask}</td>
                        <td className="py-3 px-4">
                          {item.release_outcome ? (
                            <div>
                              <StatusBadge status={item.release_outcome} />
                              {item.deferred_reason && (
                                <p className="mt-1 text-[11px] text-[#71717A]">{item.deferred_reason}</p>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#71717A]">Not released yet</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {item.workflow_status ? (
                            <StatusBadge status={humanLabel(item.workflow_status)} />
                          ) : (
                            <span className="text-[#71717A]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Compact Recent Estate Activity Timeline */}
          {recentEvents.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-mono text-xs uppercase tracking-wider font-semibold">
                  Recent Estate Activity
                </h2>
                <Link to="/owner/privacy" className="font-mono text-[11px] underline text-[#52525B] hover:text-[#09090B]">
                  Full audit log
                </Link>
              </div>
              <div className="card-ledger divide-y divide-[#E4E4E7]">
                {recentEvents.map((ev) => (
                  <div key={ev.event_id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-medium text-[#09090B]">{humanLabel(ev.action)}</span>
                      <span className="font-mono text-[10px] text-[#71717A] truncate">
                        {humanLabel(ev.target_type)} #{ev.target_ref}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[#71717A] tabular-nums shrink-0">
                      {new Date(ev.occurred_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
