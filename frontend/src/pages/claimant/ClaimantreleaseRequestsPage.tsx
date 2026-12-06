import React, { useEffect, useState } from "react";
import { Upload } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import type { ClaimantReleaseRequest } from "../../types";

function formatRemaining(deadlineIso: string | null, nowMs: number): string {
  if (!deadlineIso) return "—";
  const diffSec = Math.floor((new Date(deadlineIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return "WINDOW ELAPSED";
  const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const secs = String(diffSec % 60).padStart(2, "0");
  return `${mins}:${secs} REMAINING`;
}

export function ClaimantReleaseRequestsPage() {
  const [requests, setRequests] = useState<ClaimantReleaseRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [estateId, setEstateId] = useState<string>("1");
  const [certificate, setCertificate] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const loadRequests = async () => {
    try {
      const res = await api.getClaimantReleaseRequests();
      setRequests(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load release requests");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRequests();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certificate) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("estate_id", estateId);
      fd.append("certificate", certificate);

      const res = await api.submitReleaseRequest(fd);
      setCertificate(null);
      setNotice(
        `Request #${res.request_id} recorded — Certificate check: ${res.certificate_check_outcome} (${res.reason}).`
      );
      await loadRequests();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit release request");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          ESTATE RELEASE VERIFICATION & VETO WINDOW
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Release Requests</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleSubmit} className="card-ledger p-5 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            Submit Release Request
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Estate ID
            </label>
            <input
              type="number"
              min={1}
              required
              value={estateId}
              onChange={(e) => setEstateId(e.target.value)}
              className="input-ledger font-mono text-xs"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Death Certificate
            </label>
            <input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.txt"
              onChange={(e) => setCertificate(e.target.files?.[0] || null)}
              className="input-ledger text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !certificate}
            className="btn-primary w-full"
          >
            <Upload className="h-3.5 w-3.5" />
            {submitting ? "VERIFYING..." : "SUBMIT REQUEST"}
          </button>

          <p className="text-[11px] text-[#71717A] leading-relaxed">
            Passing certificate verification opens the mandatory live-owner veto window and dispatches IN_APP, EMAIL, and WHATSAPP alerts.
          </p>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
            Your Release Requests ({requests.length})
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">LOADING REQUESTS...</div>
          ) : requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#71717A]">
              No release requests submitted yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">Request</th>
                    <th className="py-2.5 px-4">Owner</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Certificate</th>
                    <th className="py-2.5 px-4">Veto Window</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {requests.map((r) => (
                    <tr key={r.request_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-3 px-4 font-mono font-medium">
                        #{r.request_id}{" "}
                        <span className="text-[#71717A]">(Estate #{r.estate_id})</span>
                      </td>
                      <td className="py-3 px-4">{r.owner_name}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.certificate_check_outcome} />
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#52525B]">
                        {r.status === "PENDING"
                          ? formatRemaining(r.veto_deadline_at, nowMs)
                          : r.veto_deadline_at
                          ? new Date(r.veto_deadline_at).toLocaleString()
                          : "—"}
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