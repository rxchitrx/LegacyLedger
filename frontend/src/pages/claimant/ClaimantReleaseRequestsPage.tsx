import React, { useEffect, useState } from "react";
import { Upload } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { humanLabel } from "../../utils/labels";
import type { ClaimantEstateOption, ClaimantReleaseRequest } from "../../types";

const RELEASE_STEPS = [
  { label: "Upload Certificate", hint: "Select estate & PDF/scan" },
  { label: "Automated Check", hint: "Readability & owner name" },
  { label: "2-Min Veto Window", hint: "Owner notified to verify" },
  { label: "Assets Unlocked", hint: "Claims appear in My Claims" },
];

function formatRemaining(deadlineIso: string | null, nowMs: number): string {
  if (!deadlineIso) return "—";
  const diffSec = Math.floor((new Date(deadlineIso).getTime() - nowMs) / 1000);
  if (diffSec <= 0) return "Window elapsed — awaiting worker";
  const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
  const secs = String(diffSec % 60).padStart(2, "0");
  return `${mins}:${secs} left`;
}

function getLatestStep(req: ClaimantReleaseRequest | undefined): { step: number; failed: boolean } {
  if (!req) return { step: 0, failed: false };
  if (req.certificate_check_outcome === "FAILED") return { step: 1, failed: true };
  if (req.status === "PENDING") return { step: 2, failed: false };
  return { step: 3, failed: req.status === "CANCELLED_BY_VETO" };
}

export function ClaimantReleaseRequestsPage() {
  const [requests, setRequests] = useState<ClaimantReleaseRequest[]>([]);
  const [estates, setEstates] = useState<ClaimantEstateOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [estateId, setEstateId] = useState<string>("");
  const [certificate, setCertificate] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const loadAll = async () => {
    try {
      const [reqList, estList] = await Promise.all([
        api.getClaimantReleaseRequests(),
        api.getClaimantEstates(),
      ]);
      setRequests(reqList);
      setEstates(estList);
      if (!estateId && estList.length > 0) {
        const activeFirst = estList.find((e) => e.status === "ACTIVE") || estList[0];
        setEstateId(String(activeFirst.estate_id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load release requests");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certificate || !estateId) return;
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
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit release request");
    } finally {
      setSubmitting(false);
    }
  };

  const latest = requests[0];
  const { step, failed } = getLatestStep(latest);

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          ESTATE RELEASE REQUEST
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">File Release Request</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          Upload an estate owner&apos;s death certificate to start the release process. LegacyLedger verifies readability and the owner&apos;s name, then opens a 2-minute live-owner veto window before unlocking assets.
        </p>
      </div>

      <StepBar steps={RELEASE_STEPS} currentStep={step} failed={failed} />

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleSubmit} className="card-ledger p-5 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            Submit Death Certificate
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Select Estate
            </label>
            {estates.length > 0 ? (
              <select
                required
                value={estateId}
                onChange={(e) => setEstateId(e.target.value)}
                className="input-ledger text-xs"
              >
                {estates.map((est) => (
                  <option key={est.estate_id} value={est.estate_id}>
                    {est.owner_name} — Estate #{est.estate_id} ({humanLabel(est.status)})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                min={1}
                required
                value={estateId}
                onChange={(e) => setEstateId(e.target.value)}
                placeholder="Enter Estate ID"
                className="input-ledger font-mono text-xs"
              />
            )}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              Death Certificate (PDF, scan, or text)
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
            disabled={submitting || !certificate || !estateId}
            className="btn-primary w-full"
          >
            <Upload className="h-3.5 w-3.5" />
            {submitting ? "CHECKING CERTIFICATE..." : "SUBMIT RELEASE REQUEST"}
          </button>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
            Submitted Release Requests ({requests.length})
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
                    <th className="py-2.5 px-4">Estate Owner</th>
                    <th className="py-2.5 px-4">Certificate Check</th>
                    <th className="py-2.5 px-4">Request Status</th>
                    <th className="py-2.5 px-4">Veto Window</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {requests.map((r) => (
                    <tr key={r.request_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-3 px-4">
                        <div className="font-medium text-[#09090B]">{r.owner_name}</div>
                        <div className="font-mono text-[10px] text-[#71717A]">
                          Request #{r.request_id} · Estate #{r.estate_id}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.certificate_check_outcome} />
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={humanLabel(r.status)} />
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
