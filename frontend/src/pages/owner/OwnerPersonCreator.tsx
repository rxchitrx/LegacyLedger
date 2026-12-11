import { useState, type FormEvent } from "react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n";
import type { Person } from "../../types";

export function OwnerPersonCreator({ requireLogin, onCreated }: {
  requireLogin: boolean;
  onCreated: (person: Person) => Promise<void>;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [createLogin, setCreateLogin] = useState(requireLogin);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const person = await api.createPerson({
        display_name: String(values.get("display_name") || ""),
        create_claimant_account: createLogin,
        username: createLogin ? String(values.get("username") || "") : undefined,
        password: createLogin ? String(values.get("password") || "") : undefined,
      });
      await onCreated(person);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("creator.personError"));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button type="button" className="btn-secondary text-xs" onClick={() => setOpen(true)}>{t("creator.addPerson")}</button>;
  return (
    <form className="max-w-md space-y-2 border border-zinc-200 bg-white p-3 text-sm" onSubmit={submit}>
      <label className="block">{t("creator.displayName")}
        <input className="input-ledger mt-1" name="display_name" autoFocus required maxLength={120} />
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={createLogin} disabled={requireLogin} onChange={(event) => setCreateLogin(event.target.checked)} />
        {t("creator.createClaimantLogin")}
      </label>
      {createLogin && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label>{t("login.username")}<input className="input-ledger mt-1" name="username" required maxLength={100} autoComplete="off" /></label>
          <label>{t("login.password")}<input className="input-ledger mt-1" name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" /></label>
        </div>
      )}
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary text-xs" disabled={busy}>{t("creator.savePerson")}</button>
        <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={() => { setOpen(false); setError(""); }}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}
