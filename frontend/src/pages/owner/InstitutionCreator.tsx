import { useState } from "react";
import { api } from "../../api/client";
import { useI18n } from "../../i18n";
import type { Institution } from "../../types";

export function InstitutionCreator({ onCreated, disabled, suggestedName }: {
  onCreated: (institution: Institution) => void;
  disabled?: boolean;
  suggestedName?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function create() {
    setSaving(true);
    setError("");
    try {
      onCreated(await api.createInstitution(name.trim()));
      setOpen(false);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("creator.institutionError"));
    } finally {
      setSaving(false);
    }
  }

  return open ? (
    <div className="space-y-1 border border-zinc-200 bg-zinc-50 p-2">
      <label className="block text-xs">{t("creator.institutionName")}
        <input className="input-ledger mt-1" value={name} maxLength={160} autoFocus onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
      </label>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary text-xs" disabled={disabled || saving || !name.trim()} onClick={create}>
          {t("creator.saveInstitution")}
        </button>
        <button type="button" className="btn-ghost text-xs" disabled={saving} onClick={() => { setOpen(false); setError(""); }}>
          {t("common.cancel")}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  ) : (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <button type="button" className="btn-ghost text-xs" disabled={disabled}
        onClick={() => { setName(suggestedName ?? ""); setOpen(true); }}>
        {t("creator.addInstitution")}
      </button>
      {suggestedName && <span className="text-[11px] text-zinc-600">{t("creator.detectedInstitution", { name: suggestedName })}</span>}
    </div>
  );
}
