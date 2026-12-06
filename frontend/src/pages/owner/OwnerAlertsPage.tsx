import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import type { OwnerReleaseAlert } from "../../types";

function formatRemaining(deadlineIso: string | null, nowMs: number): string | null {
  if (!deadlineIso) return null;
  const diffSec = Math.floor((new Date(deadlineIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return "EXPIRED";
  const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const secs = String(diffSec % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

export function OwnerAlertsPage() {
  const [alerts, setAlerts] = useState<OwnerReleaseAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const loadAlerts = async () => {
    try {
      const res = await api.getOwnerReleaseAlerts();
      setAlerts(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load release alerts");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAlerts();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const handleVeto = async (requestId: number) => {
    setBusyId(requestId);
    setError(null);
    setNotice(null);
    try {
      const res = await api.vetoReleaseRequest(requestId);
      setNotice(
        `Veto recorded for request #${res.request_id}. Estate status updated to ${res.estate_status}.`
      );
      await loadAlerts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to exercise veto");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          LIVE-OWNER SAFEGUARD & MULTI-CHANNEL DISPATCH
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Release Alerts & Veto</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">LOADING RELEASE ALERTS...</div>
      ) : alerts.length === 0 ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          No release requests have been filed against your estate.
        </div>
      ) : (
        <div className="space-y-5">
          {alerts.map((alert) => {
            const remaining = formatRemaining(alert.veto_deadline_at, nowMs);
            const canVeto =
              alert.status === "PENDING" && remaining !== null && remaining !== "EXPIRED";

            return (
              <div
                key={alert.request_id}
                className={`card-ledger ${canVeto ? "border-2 border-[#09090B]" : ""}`}
              >
                <div className="px-5 py-4 bg-[#F8F8F9] border-b border-[#E4E4E7] flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-semibold">
                      REQUEST #{alert.request_id}
                    </span>
                    <StatusBadge status={alert.status} />
                    <StatusBadge status={alert.certificate_check_outcome} />
                  </div>

                  {canVeto && (
                    <button
                      type="button"
                      disabled={busyId === alert.request_id}
                      onClick={() => handleVeto(alert.request_id)}
                      className="btn-primary"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {busyId === alert.request_id
                        ? "EXERCISING VETO..."
                        : `EXERCISE VETO (${remaining})`}
                    </button>
                  )}
                </div>

                <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                  <div className="space-y-2">
                    <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                      <span className="text-[#71717A]">Filed By</span>
                      <span className="font-medium">{alert.claimant_name}</span>
                    </div>
                    <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                      <span className="text-[#71717A]">Estate ID</span>
                      <span className="font-mono">#{alert.estate_id}</span>
                    </div>
                    <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                      <span className="text-[#71717A]">Veto Started</span>
                      <span className="font-mono text-xs tabular-nums">
                        {alert.veto_started_at
                          ? new Date(alert.veto_started_at).toLocaleString()
                          : "—"}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#71717A]">Veto Deadline</span>
                      <span className="font-mono text-xs tabular-nums">
                        {alert.veto_deadline_at
                          ? new Date(alert.veto_deadline_at).toLocaleString()
                          : "—"}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-[11px] uppercase tracking-wider text-[#52525B] mb-2">
                      Notification Dispatch Log
                    </div>
                    {alert.notifications.length === 0 ? (
                      <p className="text-xs text-[#71717A]">No notifications dispatched.</p>
                    ) : (
                      <div className="border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                        {alert.notifications.map((n) => (
                          <div
                            key={n.notification_id}
                            className="px-3 py-2 flex items-center justify-between text-xs"
                          >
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
  );
}