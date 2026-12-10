import { DocumentActions } from "../../components/DocumentPreviewModal";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { api, OWNER_RELEASE_VETOED } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { humanLabel } from "../../utils/labels";
import type { AlertOutcome, AlertSettings, AuditEvent, OwnerReleaseAlert, ReleaseSummaryResponse } from "../../types";

const RELEASE_STEPS = [
  { label: "Certificate Filed", hint: "Claimant uploads proof" },
  { label: "Automated Check", hint: "Readability & owner name" },
  { label: "2-Min Veto Window", hint: "Owner can cancel" },
  { label: "Released / Vetoed", hint: "Final release outcome" },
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

function SafetyAlertContacts({ locked }: { locked: boolean }) {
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
      setNotice("Safety alert contacts saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save alert contacts.");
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
      setError(err instanceof Error ? err.message : "Could not send test alert.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card-ledger p-5">
      <h2 className="mb-3 text-sm font-semibold">Safety Alert Contacts</h2>
      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      {settings && (
        <>
          <div className="mb-4 flex flex-wrap gap-2 text-xs">
            <span className="rounded border border-zinc-200 px-2 py-1">Email · {settings.smtp_configured ? "Live SMTP" : "Simulated"}</span>
            <span className="rounded border border-zinc-200 px-2 py-1">WhatsApp / Webhook · {settings.webhook_configured ? "Live Webhook" : "Simulated"}</span>
          </div>
          <form onSubmit={save} className="space-y-3">
            <div className="grid gap-3 text-xs sm:grid-cols-2">
              <label>Alert email
                <input className="input-ledger mt-1" type="email" autoComplete="email" maxLength={254}
                  value={email} onChange={(event) => setEmail(event.target.value)} disabled={locked || busy !== null} />
              </label>
              <label>Alert phone
                <input className="input-ledger mt-1" type="tel" autoComplete="tel" maxLength={30}
                  value={phone} onChange={(event) => setPhone(event.target.value)} disabled={locked || busy !== null} />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-primary" type="submit" disabled={locked || busy !== null || !changed}>
                {busy === "save" ? "Saving…" : "Save Contacts"}
              </button>
              <button className="btn-secondary" type="button" disabled={busy !== null || changed} onClick={test}>
                {busy === "test" ? "Sending…" : "Send Test Alert"}
              </button>
              {changed && <span className="text-xs text-zinc-600">Save your contacts before testing.</span>}
              {locked && <span className="text-xs text-zinc-600">Contacts are locked after asset release.</span>}
            </div>
          </form>
          {notice && <p role="status" className="mt-3 text-sm">{notice}</p>}
          {results.length > 0 && (
            <ul aria-label="Test alert results" aria-live="polite" className="mt-4 divide-y divide-zinc-200 border-y border-zinc-200 text-xs">
              {results.map((outcome) => (
                <li key={outcome.channel} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{humanLabel(outcome.channel)}</span>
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
      setNotice("Release blocked. You can edit your asset vault again.");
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
      setNotice("Asset vault restored to Active. Future release requests can be filed when needed.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reactivate the asset vault");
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
          ASSET SAFETY &amp; RELEASE
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Asset Release</h1>
        <p className="mt-1 text-xs text-[#71717A]">
          If someone submits a death certificate for your asset vault, you’ll be alerted here with a 2-minute window to block it.
        </p>
      </div>

      {estateStatus === "DISPUTED" ? (
        <div className="card-ledger p-4 mb-6 flex flex-wrap items-center justify-between gap-4 text-sm">
          <div>
            <strong>Release blocked.</strong> The veto window is closed and you can edit your asset vault. Restore Active status whenever you want future claims to be eligible again.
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
              Release Requests Against Your Assets ({alerts.length})
            </h2>
            {alerts.length === 0 ? (
              <div className="card-ledger p-6 text-sm text-[#71717A]">
                Your asset vault is active and private. No release requests have been filed.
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
                          <StatusBadge status={alert.status} />
                          <span className="font-mono text-[11px] text-[#52525B]">
                            Certificate: {humanLabel(alert.certificate_check_outcome)}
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
                            {busyId === alert.request_id ? "Blocking…" : "I’m alive. Block release"}
                          </button>
                        )}
                      </div>

                      <div className="space-y-2 border-b border-zinc-200 px-5 py-3 text-sm">
                        <p className="break-all font-medium">{alert.certificate_filename || "Death certificate"}</p>
                        {alert.check_reason && <p className="text-xs text-zinc-600">{alert.check_reason}</p>}
                        <DocumentActions previewLabel="Preview Certificate" file={{
                          document_id: alert.certificate_document_id, filename: alert.certificate_filename,
                          document_type: "DEATH_CERTIFICATE", source_kind: "RELEASE_CERTIFICATE",
                          uploader_name: alert.claimant_name,
                          released_at: alert.status === "APPROVED" ? alert.veto_deadline_at : null,
                        }} />
                      </div>
                      <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                        <div className="space-y-2">
                          <div className="flex justify-between border-b border-[#E4E4E7] pb-1.5">
                            <span className="text-[#71717A]">Safety Window Started</span>
                            <span className="font-mono tabular-nums">
                              {alert.veto_started_at ? new Date(alert.veto_started_at).toLocaleString() : "—"}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#71717A]">Safety Window Ends</span>
                            <span className="font-mono tabular-nums">
                              {alert.status === "CANCELLED_BY_VETO" ? "Closed by veto"
                                : alert.veto_deadline_at ? new Date(alert.veto_deadline_at).toLocaleString()
                                : alert.status === "PENDING" && alert.certificate_check_outcome === "PASSED"
                                ? "Not started yet" : "—"}
                            </span>
                          </div>
                        </div>

                        <div>
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#52525B] mb-2">
                            Alerts Sent
                          </div>
                          {alert.notifications.length === 0 ? (
                            <p className="text-[#71717A]">No alerts sent.</p>
                          ) : (
                            <div className="border border-[#E4E4E7] divide-y divide-[#E4E4E7]">
                              {alert.notifications.map((n) => (
                                <div key={n.notification_id} className="px-3 py-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-[#09090B]">{humanLabel(n.channel)}</span>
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

          {/* Merged Asset Release Summary Table */}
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

          {/* Compact Recent Asset Activity Timeline */}
          {recentEvents.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-mono text-xs uppercase tracking-wider font-semibold">
                  Recent Asset Activity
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
