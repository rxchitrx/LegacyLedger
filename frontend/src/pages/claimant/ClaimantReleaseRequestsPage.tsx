import React, { useEffect, useState } from "react";
import { Upload } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { useI18n } from "../../i18n";
import type { ClaimantEstateOption, ClaimantReleaseRequest } from "../../types";

function getLatestStep(req: ClaimantReleaseRequest | undefined): { step: number; failed: boolean } {
  if (!req) return { step: 0, failed: false };
  if (req.status === "SUPERSEDED") return { step: 1, failed: true };
  if (req.certificate_check_outcome === "FAILED") return { step: 1, failed: true };
  if (req.status === "PENDING") return { step: req.veto_deadline_at ? 2 : 1, failed: false };
  return { step: 3, failed: req.status === "CANCELLED_BY_VETO" };
}

export function ClaimantReleaseRequestsPage() {
  const { t, label, formatDateTime } = useI18n();
  const [requests, setRequests] = useState<ClaimantReleaseRequest[]>([]);
  const [estates, setEstates] = useState<ClaimantEstateOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [estateId, setEstateId] = useState<string>("");
  const [certificate, setCertificate] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState<number>(Date.now());

  const releaseSteps = [
    { label: t("claimantRelease.step1Label"), hint: t("claimantRelease.step1Hint") },
    { label: t("claimantRelease.step2Label"), hint: t("claimantRelease.step2Hint") },
    { label: t("claimantRelease.step3Label"), hint: t("claimantRelease.step3Hint") },
    { label: t("claimantRelease.step4Label"), hint: t("claimantRelease.step4Hint") },
  ];

  const formatRemaining = (deadlineIso: string | null): string => {
    if (!deadlineIso) return "—";
    const diffSec = Math.floor((new Date(deadlineIso).getTime() - nowMs) / 1000);
    if (diffSec <= 0) return t("claimantRelease.finishingUnlock");
    const mins = String(Math.floor(diffSec / 60)).padStart(2, "0");
    const secs = String(diffSec % 60).padStart(2, "0");
    return t("claimantRelease.timeLeft", { time: `${mins}:${secs}` });
  };

  const loadAll = async () => {
    try {
      const [reqList, estList] = await Promise.all([
        api.getClaimantReleaseRequests(),
        api.getClaimantEstates(),
      ]);
      setRequests(reqList);
      setEstates(estList);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("claimantRelease.loadError"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    const refresh = setInterval(loadAll, 10000);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certificate || !selectedEstateId) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("estate_id", selectedEstateId);
      fd.append("certificate", certificate);

      const res = await api.submitReleaseRequest(fd);
      setCertificate(null);
      if (res.certificate_check_outcome === "FAILED") {
        setError(res.reason);
      } else {
        setNotice(t("claimantRelease.submittedNotice", { reason: res.reason }));
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("claimantRelease.submitError"));
    } finally {
      setSubmitting(false);
    }
  };

  const eligibleEstates = estates.filter(
    (estate) =>
      estate.demo_release_enabled &&
      (estate.status === "ACTIVE" ||
        (estate.status === "PENDING_VERIFICATION" &&
          requests.some(
            (request) =>
              request.estate_id === estate.estate_id &&
              request.status === "PENDING" &&
              !request.veto_deadline_at
          )))
  );
  const selectedEstateId = eligibleEstates.some((estate) => estate.estate_id === Number(estateId))
    ? estateId
    : String(eligibleEstates[0]?.estate_id ?? "");
  const isReplacement = requests.some(
    (request) =>
      request.estate_id === Number(selectedEstateId) &&
      request.status === "PENDING" &&
      (request.certificate_check_outcome === "FAILED" || !request.has_current_certificate)
  );
  const isDemoRetry = requests.some(
    (request) =>
      request.estate_id === Number(selectedEstateId) &&
      request.status === "PENDING" &&
      request.certificate_check_outcome === "PASSED" &&
      !request.veto_deadline_at
  );
  const latest = requests[0];
  const { step, failed } = getLatestStep(latest);

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          {t("claimantRelease.kicker")}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">{t("claimantRelease.title")}</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          {t("claimantRelease.subtitle")}
        </p>
      </div>

      <StepBar steps={releaseSteps} currentStep={step} failed={failed} />

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleSubmit} className="card-ledger p-5 space-y-4 h-fit">
          <div className="font-mono text-xs uppercase tracking-wider font-semibold">
            {t("claimantRelease.formHeading")}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              {t("claimantRelease.assetOwner")}
            </label>
            {eligibleEstates.length > 0 ? (
              <select
                required
                value={selectedEstateId}
                onChange={(e) => setEstateId(e.target.value)}
                className="input-ledger text-xs"
              >
                {eligibleEstates.map((est) => (
                  <option key={est.estate_id} value={est.estate_id}>
                    {est.owner_name} ({label(est.status)})
                  </option>
                ))}
              </select>
            ) : estates.length > 0 ? (
              <div className="border border-[#E4E4E7] bg-[#F8F8F9] p-3 text-xs text-[#52525B] space-y-1">
                <div className="font-medium text-[#09090B]">
                  {t("claimantRelease.noEligibleOwners")}
                </div>
                {estates.map((est) => (
                  <div key={est.estate_id}>
                    {est.owner_name} — {label(est.status)}
                    {!est.demo_release_enabled ? ` ${t("claimantRelease.notOnlineEligible")}` : ""}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[#52525B]">{t("claimantRelease.noAssignedOwner")}</p>
            )}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              {t("claimantRelease.fileLabel")}
            </label>
            <input
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg"
              onChange={(e) => setCertificate(e.target.files?.[0] || null)}
              className="input-ledger text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !certificate || !selectedEstateId}
            className="btn-primary w-full"
          >
            <Upload className="h-3.5 w-3.5" />
            {submitting
              ? t("claimantRelease.checkingCert")
              : isDemoRetry
              ? t("claimantRelease.startWindow")
              : isReplacement
              ? t("claimantRelease.uploadReplacement")
              : t("claimantRelease.submitRequest")}
          </button>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
            {t("claimantRelease.submittedHeading", { count: requests.length })}
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">{t("claimantRelease.loadingRequests")}</div>
          ) : requests.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#71717A]">
              {t("claimantRelease.emptyRequests")}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">{t("claimantRelease.colOwner")}</th>
                    <th className="py-2.5 px-4">{t("claimantRelease.colCertCheck")}</th>
                    <th className="py-2.5 px-4">{t("claimantRelease.colStatus")}</th>
                    <th className="py-2.5 px-4">{t("claimantRelease.colSafetyWindow")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {requests.map((r) => (
                    <tr key={r.request_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-3 px-4 font-medium text-[#09090B]">
                        {r.owner_name}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.certificate_check_outcome} />
                        {r.status === "PENDING" && r.certificate_check_outcome === "FAILED" && (
                          <p className="mt-1 text-[#52525B]">
                            {r.check_reason || t("claimantRelease.uploadClearerCopy")}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#52525B]">
                        {r.status === "PENDING"
                          ? r.veto_deadline_at
                            ? formatRemaining(r.veto_deadline_at)
                            : r.certificate_check_outcome === "PASSED"
                            ? t("claimantRelease.windowNotStarted")
                            : t("claimantRelease.needsNewCert")
                          : r.veto_deadline_at
                          ? formatDateTime(r.veto_deadline_at)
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
