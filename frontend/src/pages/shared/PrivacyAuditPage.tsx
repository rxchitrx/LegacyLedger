import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { humanLabel } from "../../utils/labels";
import type { AuditLogResponse } from "../../types";

export function PrivacyAuditPage() {
  const navigate = useNavigate();
  const { user, clearSession } = useAuth();
  const [audit, setAudit] = useState<AuditLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [requestType, setRequestType] = useState<"DATA_EXPORT" | "DATA_ERASURE">("DATA_EXPORT");
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadAudit = async () => {
    try {
      const res = await api.getPrivacyAudit();
      setAudit(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAudit();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requestType === "DATA_ERASURE" && !confirmed) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.submitPrivacyRequest({ request_type: requestType, reason });
      if (res.erased) {
        clearSession();
        navigate("/login?erased=1", { replace: true });
        return;
      }
      if (res.request_type === "DATA_EXPORT" && res.export_bundle) {
        const blob = new Blob([JSON.stringify(res.export_bundle, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `legacyledger_data_export_${res.actor_ref.replace(":", "_")}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setNotice("Your data export has been downloaded.");
      } else {
        setNotice("Your privacy request has been recorded.");
      }
      setReason("");
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Privacy request failed");
      await loadAudit();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          ACCOUNT PRIVACY
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Privacy &amp; Activity</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        <form onSubmit={handleSubmit} className="card-ledger p-5 lg:col-span-1 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            Your Data Rights
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Request Type
            </label>
            <select
              value={requestType}
              onChange={(e) => {
                setRequestType(e.target.value as "DATA_EXPORT" | "DATA_ERASURE");
                setConfirmed(false);
              }}
              className="input-ledger text-xs"
            >
              <option value="DATA_EXPORT">Download My Data (JSON)</option>
              <option value="DATA_ERASURE">Request Account Erasure</option>
            </select>
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Reason
            </label>
            <textarea
              required
              minLength={3}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Briefly explain your request..."
              className="input-ledger text-sm"
            />
          </div>

          {requestType === "DATA_ERASURE" && (
            <div className="space-y-3 border border-amber-200 bg-amber-50 p-3 text-xs text-zinc-800">
              <p>Your login will be permanently disabled. Your name and contact details will be anonymized.</p>
              <p>{user?.role === "OWNER"
                ? "Eligible assets and files in your editable asset vault will be deleted. Release records that require retention will be kept."
                : "Your eligible claim proof files will be deleted. Owner documents and release certificates will be kept."}
                {" "}Your audit trail will be retained under an account reference.</p>
              <label className="flex items-start gap-2 font-medium">
                <input type="checkbox" required checked={confirmed} disabled={submitting}
                  onChange={(event) => setConfirmed(event.target.checked)} />
                I understand this permanently disables my login and erases my eligible data
              </label>
            </div>
          )}
          <button type="submit" disabled={submitting || (requestType === "DATA_ERASURE" && !confirmed)} className="btn-primary w-full">
            {submitting
              ? "Submitting…"
              : requestType === "DATA_EXPORT"
              ? "Download Data Export"
              : "Submit Erasure Request"}
          </button>
          <p className="text-[11px] text-[#71717A] leading-relaxed">
            An active claim or pending asset release can place your data on a retention hold.
          </p>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider font-semibold">
              Recent Activity ({audit?.events.length ?? 0})
            </span>
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">LOADING ACTIVITY...</div>
          ) : !audit || audit.events.length === 0 ? (
            <div className="p-6 text-sm text-[#71717A]">No activity recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">Activity</th>
                    <th className="py-2.5 px-4">Item</th>
                    <th className="py-2.5 px-4">When</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {audit.events.map((ev) => (
                    <tr key={ev.event_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-2.5 px-4 font-medium text-[#09090B]">{humanLabel(ev.action)}</td>
                      <td className="py-2.5 px-4 text-[#52525B]">
                        {humanLabel(ev.target_type)} #{ev.target_ref}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[#71717A] tabular-nums">
                        {new Date(ev.occurred_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
