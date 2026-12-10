import { useState } from "react";
import { api } from "../../api/client";
import type { Institution } from "../../types";

export function InstitutionCreator({ onCreated, disabled, suggestedName }: {
  onCreated: (institution: Institution) => void;
  disabled?: boolean;
  suggestedName?: string;
}) {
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
      setError(err instanceof Error ? err.message : "Could not save the institution.");
    } finally {
      setSaving(false);
    }
  }

  return open ? (
    <div className="space-y-1 border border-zinc-200 bg-zinc-50 p-2">
      <label className="block text-xs">Institution name
        <input className="input-ledger mt-1" value={name} maxLength={160} autoFocus onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
      </label>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary text-xs" disabled={disabled || saving || !name.trim()} onClick={create}>Save institution</button>
        <button type="button" className="btn-ghost text-xs" disabled={saving} onClick={() => { setOpen(false); setError(""); }}>Cancel</button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  ) : (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <button type="button" className="btn-ghost text-xs" disabled={disabled}
        onClick={() => { setName(suggestedName ?? ""); setOpen(true); }}>+ Add new institution</button>
      {suggestedName && <span className="text-[11px] text-zinc-600">Detected {suggestedName}</span>}
    </div>
  );
}
