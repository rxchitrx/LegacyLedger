import React, { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, ChevronUp, Lock } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { ErrorBanner } from "../components/ErrorBanner";
import { LanguageSwitcher, useI18n } from "../i18n";

export function LoginPage() {
  const { login } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDemo, setShowDemo] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = await login(username.trim(), password);
      navigate(user.role === "OWNER" ? "/owner/estate" : "/claimant/assets", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("login.authFailed"));
    } finally {
      setBusy(false);
    }
  };

  const quickFill = (u: string, p: string) => {
    setUsername(u);
    setPassword(p);
  };

  return (
    <div className="min-h-screen bg-[#F8F8F9] flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white border border-[#E4E4E7] p-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-[#71717A]">
            <Lock className="h-3.5 w-3.5" />
            {t("login.kicker")}
          </div>
          <LanguageSwitcher compact />
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[#09090B]">
          LegacyLedger
        </h1>
        <p className="mt-1 text-sm text-[#52525B]">
          {t("login.subtitle")}
        </p>

        {searchParams.get("erased") === "1" && (
          <p role="status" className="mt-4 border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
            {t("login.erasedNotice")}
          </p>
        )}

        <div className="mt-6">
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#52525B] mb-1.5">
              {t("login.username")}
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="priya.owner"
              className="input-ledger font-mono"
            />
          </div>

          <div>
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[#52525B] mb-1.5">
              {t("login.password")}
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="input-ledger font-mono"
            />
          </div>

          <button type="submit" disabled={busy} className="btn-primary w-full py-2.5">
            {busy ? t("login.signingIn") : t("login.signIn")}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-[#E4E4E7]">
          <button
            type="button"
            onClick={() => setShowDemo((v) => !v)}
            className="flex items-center justify-between w-full text-xs font-mono text-[#71717A] hover:text-[#09090B]"
          >
            <span>{t("login.quickDemoAccounts")}</span>
            {showDemo ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showDemo && (
            <div className="mt-3 space-y-2 text-xs">
              <button
                type="button"
                onClick={() => quickFill("priya.owner", "owner_demo_pass")}
                className="w-full text-left px-3 py-2 border border-[#E4E4E7] hover:border-[#09090B] flex items-center justify-between"
              >
                <span className="font-medium text-[#09090B]">Priya Nair</span>
                <span className="font-mono text-[10px] uppercase text-[#71717A]">{t("login.demoOwnerActive")}</span>
              </button>
              <button
                type="button"
                onClick={() => quickFill("arjun.owner", "owner_demo_pass")}
                className="w-full text-left px-3 py-2 border border-[#E4E4E7] hover:border-[#09090B] flex items-center justify-between"
              >
                <span className="font-medium text-[#09090B]">Arjun Rao</span>
                <span className="font-mono text-[10px] uppercase text-[#71717A]">{t("login.demoOwnerReleased")}</span>
              </button>
              <button
                type="button"
                onClick={() => quickFill("meera.claimant", "claimant_demo_pass")}
                className="w-full text-left px-3 py-2 border border-[#E4E4E7] hover:border-[#09090B] flex items-center justify-between"
              >
                <span className="font-medium text-[#09090B]">Meera Rao</span>
                <span className="font-mono text-[10px] uppercase text-[#71717A]">{t("login.demoClaimantClaims")}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
