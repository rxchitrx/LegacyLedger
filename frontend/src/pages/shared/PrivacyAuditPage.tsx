import React, { useEffect, useState } from "react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { humanLabel } from "../../utils/labels";
import type { AuditLogResponse } from "../../types";

export function PrivacyAuditPage() {
  const [audit, setAudit] = useState<AuditLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [requestType, setRequestType] = useState<"DATA_EXPORT" | "DATA_ERASURE">("DATA_EXPORT");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadAudit = async () => {
    try {
      const res = await api.getPrivacyAudit();
      setAudit(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAudit();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.submitPrivacyRequest({ request_type: requestType, reason });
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
        setNotice(`Downloaded DPDP data export JSON for ${res.actor_ref}.`);
      } else {
        setNotice(`Recorded ${res.request_type} request for actor ${res.actor_ref}.`);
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
          DPDP COMPLIANCE & AUDIT TRAIL
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Privacy & Audit Log</h1>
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
            Submit DPDP Request
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Request Type
            </label>
            <select
              value={requestType}
              onChange={(e) => setRequestType(e.target.value as "DATA_EXPORT" | "DATA_ERASURE")}
              className="input-ledger text-xs"
            >
              <option value="DATA_EXPORT">Download My Data (JSON Export)</option>
              <option value="DATA_ERASURE">Request Account / Data Erasure</option>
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
              placeholder="State purpose for export or erasure..."
              className="input-ledger text-sm"
            />
          </div>

          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting
              ? "Submitting…"
              : requestType === "DATA_EXPORT"
              ? "Download Data Export"
              : "Submit Erasure Request"}
          </button>
          <p className="text-[11px] text-[#71717A] leading-relaxed">
            Erasure requests are blocked with HTTP 409 if active claim workflows require retention.
          </p>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider font-semibold">
              Audit Events (Latest 50)
            </span>
            {audit && (
              <span className="font-mono text-[11px] text-[#71717A]">
                ACTOR: {audit.actor_ref}
              </span>
            )}
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">LOADING AUDIT EVENTS...</div>
          ) : !audit || audit.events.length === 0 ? (
            <div className="p-6 text-sm text-[#71717A]">No audit events recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">ID</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Target</th>
                    <th className="py-2.5 px-4">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs font-mono">
                  {audit.events.map((ev) => (
                    <tr key={ev.event_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-2.5 px-4 text-[#71717A] tabular-nums">#{ev.event_id}</td>
                      <td className="py-2.5 px-4 font-sans font-medium text-[#09090B]">{humanLabel(ev.action)}</td>
                      <td className="py-2.5 px-4 text-[#52525B]">
                        {ev.target_type}:{ev.target_ref}
                      </td>
                      <td className="py-2.5 px-4 text-[#71717A] tabular-nums">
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