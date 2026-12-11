import { useEffect, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { api, OWNER_RELEASE_VETOED } from "../api/client";
import { useI18n } from "../i18n";
import type { OwnerReleaseAlert } from "../types";

export function VetoBanner() {
  const { t } = useI18n();
  const [activeAlert, setActiveAlert] = useState<OwnerReleaseAlert | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const vetoedRequests = useRef(new Set<number>());

  const loadAlerts = async () => {
    try {
      const alerts = await api.getOwnerReleaseAlerts();
      const now = Date.now();
      const active = alerts.find((alert) => alert.can_veto && !vetoedRequests.current.has(alert.request_id));
      setActiveAlert(active || null);
      setRemainingSec(active?.veto_deadline_at
        ? Math.max(0, Math.ceil((new Date(active.veto_deadline_at).getTime() - now) / 1000))
        : 0);
    } catch {
      // silent background check
    }
  };

  useEffect(() => {
    loadAlerts();
    const poll = setInterval(loadAlerts, 10000);
    const clearVetoedAlert = (event: Event) => {
      const requestId = (event as CustomEvent<number>).detail;
      vetoedRequests.current.add(requestId);
      setActiveAlert((current) => current?.request_id === requestId ? null : current);
    };
    window.addEventListener(OWNER_RELEASE_VETOED, clearVetoedAlert);
    return () => {
      clearInterval(poll);
      window.removeEventListener(OWNER_RELEASE_VETOED, clearVetoedAlert);
    };
  }, []);

  useEffect(() => {
    if (!activeAlert?.veto_deadline_at) return;
    const tick = setInterval(() => {
      const diff = Math.max(
        0,
        Math.ceil((new Date(activeAlert.veto_deadline_at!).getTime() - Date.now()) / 1000)
      );
      setRemainingSec(diff);
      if (diff === 0) setActiveAlert(null);
    }, 1000);
    return () => clearInterval(tick);
  }, [activeAlert]);

  const handleVeto = async () => {
    if (!activeAlert) return;
    setBusy(true);
    setFeedback(null);
    try {
      await api.vetoReleaseRequest(activeAlert.request_id);
      setActiveAlert(null);
      setFeedback(t("veto.blockedFeedback"));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : t("veto.failed"));
    } finally {
      setBusy(false);
    }
  };

  if (feedback && !activeAlert) {
    return (
      <div className="bg-[#09090B] text-white px-6 py-2.5 flex items-center justify-between text-xs font-mono">
        <span>{feedback}</span>
        <button onClick={() => setFeedback(null)} className="underline">
          {t("common.dismiss")}
        </button>
      </div>
    );
  }

  if (!activeAlert) return null;

  const mins = String(Math.floor(remainingSec / 60)).padStart(2, "0");
  const secs = String(remainingSec % 60).padStart(2, "0");

  return (
    <div className="bg-[#09090B] text-white px-6 py-3 flex flex-wrap items-center justify-between gap-4 border-b border-white/20">
      <div className="flex items-center gap-3">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <div className="text-xs">
          <span className="font-mono uppercase tracking-wider font-semibold">
            {t("veto.activeRequest", { id: activeAlert.request_id })}
          </span>
          <span className="mx-2 text-white/50">|</span>
          <span>{t("veto.filedBy", { name: activeAlert.claimant_name })}</span>
          <span className="mx-2 text-white/50">|</span>
          <span className="font-mono tabular-nums font-semibold">
            {activeAlert.veto_deadline_at
              ? t("veto.windowRemaining", { time: `${mins}:${secs}` })
              : t("veto.windowNotStarted")}
          </span>
        </div>
      </div>
      <button
        onClick={handleVeto}
        disabled={busy}
        className="bg-white text-[#09090B] px-4 py-1.5 text-xs font-mono font-semibold uppercase tracking-wider hover:bg-[#E4E4E7] disabled:opacity-50"
      >
        {busy ? t("veto.blocking") : t("veto.blockRelease")}
      </button>
    </div>
  );
}
