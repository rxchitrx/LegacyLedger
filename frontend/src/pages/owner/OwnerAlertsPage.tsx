import { DocumentActions } from "../../components/DocumentPreviewModal";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { api, OWNER_RELEASE_VETOED } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { useI18n } from "../../i18n";
import type { AlertOutcome, AlertSettings, AuditEvent, OwnerReleaseAlert, ReleaseSummaryResponse } from "../../types";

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

function SafetyAlertContacts({ locked }: { locked: boolean }) {
  const { t, label } = useI18n();
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [results, setResults] = useState<AlertOutcome[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  function showSettings(saved: AlertSettings) {
    setSettings(saved);
    setEmail(saved.contact_email ?? "");
    setPhone(saved.contact_phone ?? "");
  }

  useEffect(() => {
    api.getAlertSettings().then(showSettings).catch((err: Error) => setError(err.message));
  }, []);

  const changed = email.trim() !== (settings?.contact_email ?? "") || phone.trim() !== (settings?.contact_phone ?? "");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("save");
    setNotice("");
    setError(null);
    setResults([]);
    try {
      showSettings(await api.saveAlertSettings({ contact_email: email.trim() || null, contact_phone: phone.trim() || null }));
      setNotice(t("ownerAlerts.contactsSaved"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAlerts.contactsSaveError"));
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("test");
    setError(null);
    setNotice("");
    setResults([]);
    try {
      setResults((await api.testSafetyAlert()).results);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAlerts.testAlertError"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card-ledger p-5">
      <h2 className="mb-3 text-sm font-semibold">{t("ownerAlerts.contactsTitle")}</h2>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      {settings && (
        <>
          <div className="mb-4 flex flex-wrap gap-2 text-xs">
            <span className="rounded border border-zinc-200 px-2 py-1">
              {label("EMAIL")} · {settings.smtp_configured ? t("ownerAlerts.liveSmtp") : t("ownerAlerts.simulated")}
            </span>
            <span className="rounded border border-zinc-200 px-2 py-1">
              {label("WHATSAPP")} · {settings.webhook_configured ? t("ownerAlerts.liveWebhook") : t("ownerAlerts.simulated")}
            </span>
          </div>
          <form onSubmit={save} className="space-y-3">
            <div className="grid gap-3 text-xs sm:grid-cols-2">
              <label>{t("ownerAlerts.alertEmail")}
                <input className="input-ledger mt-1" type="email" autoComplete="email" maxLength={254}
                  value={email} onChange={(event) => setEmail(event.target.value)} disabled={locked || busy !== null} />
              </label>
              <label>{t("ownerAlerts.alertPhone")}
                <input className="input-ledger mt-1" type="tel" autoComplete="tel" maxLength={30}
                  value={phone} onChange={(event) => setPhone(event.target.value)} disabled={locked || busy !== null} />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-primary" type="submit" disabled={locked || busy !== null || !changed}>
                {busy === "save" ? t("common.saving") : t("ownerAlerts.saveContacts")}
              </button>
              <button className="btn-secondary" type="button" disabled={busy !== null || changed} onClick={test}>
                {busy === "test" ? t("ownerAlerts.sending") : t("ownerAlerts.sendTestAlert")}
              </button>
              {changed && <span className="text-xs text-zinc-600">{t("ownerAlerts.saveBeforeTesting")}</span>}
              {locked && <span className="text-xs text-zinc-600">{t("ownerAlerts.contactsLocked")}</span>}
            </div>
          </form>
          {notice && <p role="status" className="mt-3 text-sm">{notice}</p>}
          {results.length > 0 && (
            <ul aria-label={t("ownerAlerts.testAlertResults")} aria-live="polite" className="mt-4 divide-y divide-zinc-200 border-y border-zinc-200 text-xs">
              {results.map((outcome) => (
                <li key={outcome.channel} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{label(outcome.channel)}</span>
                    <StatusBadge status={outcome.status} />
                  </div>
                  <p className="mt-1 break-words text-zinc-600">{outcome.delivery_detail}</p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

export function OwnerAlertsPage() {
  const { t, label, formatDateTime } = useI18n();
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

  const releaseSteps = [
    { label: t("ownerAlerts.step1Label"), hint: t("ownerAlerts.step1Hint") },
    { label: t("ownerAlerts.step2Label"), hint: t("ownerAlerts.step2Hint") },
    { label: t("ownerAlerts.step3Label"), hint: t("ownerAlerts.step3Hint") },
    { label: t("ownerAlerts.step4Label"), hint: t("ownerAlerts.step4Hint") },
  ];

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
      setError(err instanceof Error ? err.message : t("ownerAlerts.loadError"));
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
      setNotice(t("veto.blockedFeedback"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("veto.failed"));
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
      setNotice(t("ownerAlerts.restoredNotice"));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("ownerAlerts.reactivateError"));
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
          {t("ownerAlerts.kicker")}
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">{t("ownerAlerts.title")}</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          {t("ownerAlerts.subtitle")}
        </p>
      </div>

      {estateStatus === "DISPUTED" ? (
        <div className="card-ledger p-4 mb-6 flex flex-wrap items-center justify-between gap-4 text-sm">
          <div>
            <strong>{t("ownerAssets.releaseBlocked")}.</strong> {t("ownerAlerts.disputedNotice")}
          </div>
          <button
            type="button"
            disabled={reactivating}
            onClick={handleReactivate}
            className="btn-secondary shrink-0"
          >
            {reactivating ? t("ownerAlerts.restoring") : t("ownerAlerts.restoreActive")}
          </button>
        </div>
      ) : latest && <StepBar steps={releaseSteps} currentStep={step} failed={failed} />}

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="font-mono text-xs text-[#71717A]">{t("ownerAlerts.loading")}</div>
      ) : (
        <div className="space-y-8">
          <div>
            <h2 className="font-mono text-xs uppercase tracking-wider font-semibold mb-3">
              {t("ownerAlerts.requestsHeading", { count: alerts.length })}
            </h2>
            {alerts.length === 0 ? (
              <div className="card-ledger p-6 text-sm text-[#71717A]">
                {t("ownerAlerts.noRequests")}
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
                            {t("veto.filedBy", { name: alert.claimant_name })}
                          </span>
                          <StatusBadge status={alert.status} />
                          <span className="font-mono text-[11px] text-[#52525B]">
                            {t("ownerAlerts.certificateOutcome", { outcome: label(alert.certificate_check_outcome) })}
                          </span>
                        </div>

                        {canVeto && (
                          <button
                            type="button"
                            disabled={busyId === alert.request_id}
                            onClick={() => handleVeto(alert.request_id)}
                            className="btn-primary"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            {busyId === alert.request_id ? t("veto.blocking") : t("veto.blockRelease")}
                          </button>
                        )}
                      </div>

                      <div className="space-y-2 border-b border-zinc-200 px-5 py-3 text-sm">
                        <p className="break-all font-medium">{alert.certificate_filename || label("DEATH_CERTIFICATE")}</p>
                        {alert.check_reason && <p className="text-xs text-zinc-600">{alert.check_reason}</p>}
                        <DocumentActions previewLabel={t("ownerAlerts.previewCertificate")} file={{
                          document_id: alert.certificate_document_id, filename: alert.certificate_filename,
                          document_type: "DEATH_CERTIFICATE", source_kind: "RELEASE_CERTIFICATE",
                          uploader_name: alert.claimant_name,
                          released_at: alert.status === "APPROVED" ? alert.veto_deadline_at : null,
                        }} />
                      </div>
                      <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                        <div className="space-y-2">
                          <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                            <span className="text-[#71717A]">{t("ownerAlerts.windowStarted")}</span>
                            <span className="font-mono tabular-nums">
                              {formatDateTime(alert.veto_started_at)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#71717A]">{t("ownerAlerts.windowEnds")}</span>
                            <span className="font-mono tabular-nums">
                              {alert.status === "CANCELLED_BY_VETO" ? t("ownerAlerts.closedByVeto")
                                : alert.veto_deadline_at ? formatDateTime(alert.veto_deadline_at)
                                : alert.status === "PENDING" && alert.certificate_check_outcome === "PASSED"
                                ? t("ownerAlerts.notStartedYet") : "—"}
                            </span>
                          </div>
                        </div>

                        <div>
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#52525B] mb-2">
                            {t("ownerAlerts.alertsSent")}
                          </div>
                          {alert.notifications.length === 0 ? (
                            <p className="text-[#71717A]">{t("ownerAlerts.noAlertsSent")}</p>
                          ) : (
                            <div className="border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {alert.notifications.map((n) => (
                                <div key={n.notification_id} className="px-3 py-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-[#09090B]">{label(n.channel)}</span>
                                    <StatusBadge status={n.status} />
                                  </div>
                                  {n.delivery_detail && <p className="mt-1 break-words text-zinc-600">{n.delivery_detail}</p>}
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

          <SafetyAlertContacts locked={estateStatus === "RELEASE_APPROVED" || estateStatus === "ARCHIVED"} />

          {summary && summary.items.length > 0 && (
            <div>
              <h2 className="font-mono text-xs uppercase tracking-wider font-semibold mb-3">
                {t("ownerAlerts.breakdownHeading", { count: summary.items.length })}
              </h2>
              <div className="card-ledger overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-[10px] uppercase tracking-wider text-[#52525B]">
                      <th className="py-3 px-4">{t("summary.colAsset")}</th>
                      <th className="py-3 px-4">{t("summary.colInstitution")}</th>
                      <th className="py-3 px-4">{t("summary.colAccountMask")}</th>
                      <th className="py-3 px-4">{t("summary.colOutcome")}</th>
                      <th className="py-3 px-4">{t("summary.colClaimStatus")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E4E4E7] text-xs">
                    {summary.items.map((item) => (
                      <tr key={`${item.asset_id}-${item.workflow_id ?? "none"}`} className="hover:bg-[#F8F8F9]">
                        <td className="py-3 px-4 font-medium">
                          <div>{label(item.asset_type)}</div>
                          {item.claimant_name && (
                            <div className="text-[11px] font-normal text-[#71717A]">
                              {t("ownerAlerts.claimantPrefix", { name: item.claimant_name })}
                            </div>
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
                            <span className="text-[#71717A]">{t("ownerAlerts.notReleasedYet")}</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {item.workflow_status ? (
                            <StatusBadge status={item.workflow_status} />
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

          {recentEvents.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-mono text-xs uppercase tracking-wider font-semibold">
                  {t("ownerAlerts.recentActivity")}
                </h2>
                <Link to="/owner/privacy" className="font-mono text-[11px] underline text-[#52525B] hover:text-[#09090B]">
                  {t("ownerAlerts.fullAuditLog")}
                </Link>
              </div>
              <div className="card-ledger divide-y divide-[#E4E4E7]">
                {recentEvents.map((ev) => (
                  <div key={ev.event_id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-medium text-[#09090B]">{label(ev.action)}</span>
                      <span className="font-mono text-[10px] text-[#71717A] truncate">
                        {label(ev.target_type)} #{ev.target_ref}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-[#71717A] tabular-nums shrink-0">
                      {formatDateTime(ev.occurred_at)}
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
