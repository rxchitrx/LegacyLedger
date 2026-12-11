import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { useI18n } from "../../i18n";
import type { AuditLogResponse } from "../../types";

export function PrivacyAuditPage() {
  const { t, label, formatDateTime } = useI18n();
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
      setError(err instanceof Error ? err.message : t("privacy.loadError"));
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
        setNotice(t("privacy.exportDownloaded"));
      } else {
        setNotice(t("privacy.requestRecorded"));
      }
      setReason("");
      await loadAudit();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("privacy.requestError"));
      await loadAudit();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          {t("privacy.kicker")}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">{t("privacy.title")}</h1>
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
            {t("privacy.rightsHeading")}
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              {t("privacy.requestType")}
            </label>
            <select
              value={requestType}
              onChange={(e) => {
                setRequestType(e.target.value as "DATA_EXPORT" | "DATA_ERASURE");
                setConfirmed(false);
              }}
              className="input-ledger text-xs"
            >
              <option value="DATA_EXPORT">{t("privacy.exportOption")}</option>
              <option value="DATA_ERASURE">{t("privacy.erasureOption")}</option>
            </select>
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1">
              {t("privacy.reason")}
            </label>
            <textarea
              required
              minLength={3}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("privacy.reasonPlaceholder")}
              className="input-ledger text-sm"
            />
          </div>

          {requestType === "DATA_ERASURE" && (
            <div className="space-y-3 border border-amber-200 bg-amber-50 p-3 text-xs text-zinc-800">
              <p>{t("privacy.erasureWarning1")}</p>
              <p>{user?.role === "OWNER" ? t("privacy.erasureWarningOwner") : t("privacy.erasureWarningClaimant")}{" "}{t("privacy.erasureAuditRetained")}</p>
              <label className="flex items-start gap-2 font-medium">
                <input type="checkbox" required checked={confirmed} disabled={submitting}
                  onChange={(event) => setConfirmed(event.target.checked)} />
                {t("privacy.erasureConfirm")}
              </label>
            </div>
          )}
          <button type="submit" disabled={submitting || (requestType === "DATA_ERASURE" && !confirmed)} className="btn-primary w-full">
            {submitting
              ? t("privacy.submitting")
              : requestType === "DATA_EXPORT"
              ? t("privacy.downloadExport")
              : t("privacy.submitErasure")}
          </button>
          <p className="text-[11px] text-[#71717A] leading-relaxed">
            {t("privacy.retentionNote")}
          </p>
        </form>

        <div className="card-ledger lg:col-span-2 overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider font-semibold">
              {t("privacy.recentActivityHeading", { count: audit?.events.length ?? 0 })}
            </span>
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[#71717A]">{t("privacy.loadingActivity")}</div>
          ) : !audit || audit.events.length === 0 ? (
            <div className="p-6 text-sm text-[#71717A]">{t("privacy.noActivity")}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <th className="py-2.5 px-4">{t("privacy.colActivity")}</th>
                    <th className="py-2.5 px-4">{t("privacy.colItem")}</th>
                    <th className="py-2.5 px-4">{t("privacy.colWhen")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7] text-xs">
                  {audit.events.map((ev) => (
                    <tr key={ev.event_id} className="hover:bg-[#F8F8F9]">
                      <td className="py-2.5 px-4 font-medium text-[#09090B]">{label(ev.action)}</td>
                      <td className="py-2.5 px-4 text-[#52525B]">
                        {label(ev.target_type)} #{ev.target_ref}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[#71717A] tabular-nums">
                        {formatDateTime(ev.occurred_at)}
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
