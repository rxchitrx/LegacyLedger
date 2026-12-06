import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { api } from "../api/client";
import type { OwnerReleaseAlert } from "../types";

export function VetoBanner() {
  const [activeAlert, setActiveAlert] = useState<OwnerReleaseAlert | null>(null);
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadAlerts = async () => {
    try {
      const alerts = await api.getOwnerReleaseAlerts();
      const now = Date.now();
      const active = alerts.find(
        (a) =>
          a.status === "PENDING" &&
          a.veto_deadline_at &&
          new Date(a.veto_deadline_at).getTime() > now
      );
      setActiveAlert(active || null);
      if (active?.veto_deadline_at) {
        setRemainingSec(
          Math.max(0, Math.floor((new Date(active.veto_deadline_at).getTime() - now) / 1000))
        );
      }
    } catch {
      // silent background check
    }
  };

  useEffect(() => {
    loadAlerts();
    const poll = setInterval(loadAlerts, 10000);
    return () => clearInterval(poll);
  }, []);

  useEffect(() => {
    if (!activeAlert?.veto_deadline_at) return;
    const tick = setInterval(() => {
      const diff = Math.max(
        0,
        Math.floor((new Date(activeAlert.veto_deadline_at!).getTime() - Date.now()) / 1000)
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
      setFeedback("Veto exercised. Release request cancelled and estate marked DISPUTED.");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Failed to exercise veto");
    } finally {
      setBusy(false);
    }
  };

  if (feedback && !activeAlert) {
    return (
      <div className="bg-[#09090B] text-white px-6 py-2.5 flex items-center justify-between text-xs font-mono">
        <span>{feedback}</span>
        <button onClick={() => setFeedback(null)} className="underline">
          DISMISS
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
            ACTIVE RELEASE REQUEST #{activeAlert.request_id}
          </span>
          <span className="mx-2 text-white/50">|</span>
          <span>Filed by {activeAlert.claimant_name}</span>
          <span className="mx-2 text-white/50">|</span>
          <span className="font-mono tabular-nums font-semibold">
            VETO WINDOW: {mins}:{secs}
          </span>
        </div>
      </div>
      <button
        onClick={handleVeto}
        disabled={busy}
        className="bg-white text-[#09090B] px-4 py-1.5 text-xs font-mono font-semibold uppercase tracking-wider hover:bg-[#E4E4E7] disabled:opacity-50"
      >
        {busy ? "EXERCISING VETO..." : "EXERCISE VETO — I AM ALIVE"}
      </button>
    </div>
  );
}