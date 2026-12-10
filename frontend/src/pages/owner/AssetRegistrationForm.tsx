import { AssetMetadataInputs, emptyAssetMetadata } from "../../components/AssetDetails";
import { InstitutionCreator } from "./InstitutionCreator";
import { useId, useState, type FormEvent } from "react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import type { Institution } from "../../types";
import { humanLabel } from "../../utils/labels";

export const ASSET_TYPES = [
  "BANK_ACCOUNT",
  "MUTUAL_FUND",
  "INSURANCE",
  "FIXED_DEPOSIT",
  "DEMAT_EQUITY",
  "PPF_EPF",
];

const NUMBER_LABELS: Record<string, string> = {
  BANK_ACCOUNT: "Account number",
  MUTUAL_FUND: "Folio number",
  INSURANCE: "Policy number",
  FIXED_DEPOSIT: "Deposit or receipt number",
  DEMAT_EQUITY: "Demat account number",
  PPF_EPF: "PPF or EPF account identifier",
};

interface Props {
  institutions: Institution[];
  onSaved: (assetId: number) => Promise<void>;
  onCancel: () => void;
}

export function AssetRegistrationForm({ institutions, onSaved, onCancel }: Props) {
  const fieldId = useId();
  const [currentStep, setCurrentStep] = useState(0);
  const [assetType, setAssetType] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [addedInstitutions, setAddedInstitutions] = useState<Institution[]>([]);
  const [metadata, setMetadata] = useState(emptyAssetMetadata);
  const [handoffNote, setHandoffNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const institutionOptions = [...new Map([...institutions, ...addedInstitutions]
    .map((item) => [item.institution_id, item] as const)).values()];
  const institution = institutionOptions.find((item) => String(item.institution_id) === institutionId);
  const ready = [Boolean(assetType), Boolean(institution), identifier.trim().length >= 4, true][currentStep];

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || saving) return;
    if (currentStep < 3) {
      setCurrentStep(currentStep + 1);
      return;
    }
    if (!institution) return;

    setSaving(true);
    setError(null);
    try {
      const asset = await api.createAsset({
        asset_type: assetType,
        institution_id: institution.institution_id,
        raw_identifier: identifier.trim(),
        ...metadata,
        handoff_note: handoffNote.trim() || null,
      });
      await onSaved(asset.asset_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this asset.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="card-ledger mb-6 max-w-xl p-5 sm:p-6 space-y-4">
      <div className="text-xs text-[#52525B]">Register asset · Step {currentStep + 1} of 4</div>
      {currentStep > 0 && (
        <p className="text-xs text-[#52525B]">
          {humanLabel(assetType)}{currentStep >= 2 && institution ? ` · ${institution.name}` : ""}
        </p>
      )}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div key={currentStep} className="space-y-2">
        {currentStep === 0 && (
          <>
            <label htmlFor={fieldId} className="block text-lg font-semibold">What are you registering?</label>
            <select id={fieldId} autoFocus required value={assetType} className="input-ledger text-sm"
              onChange={(event) => setAssetType(event.target.value)}>
              <option value="" disabled>Choose an asset type</option>
              {ASSET_TYPES.map((type) => <option key={type} value={type}>{humanLabel(type)}</option>)}
            </select>
          </>
        )}
        {currentStep === 1 && (
          <>
            <label htmlFor={fieldId} className="block text-lg font-semibold">Which institution holds it?</label>
            <select id={fieldId} autoFocus required value={institutionId} className="input-ledger text-sm"
              onChange={(event) => setInstitutionId(event.target.value)}>
              <option value="" disabled>Choose an institution</option>
              {institutionOptions.map((item) => (
                <option key={item.institution_id} value={item.institution_id}>{item.name}</option>
              ))}
            </select>
            <InstitutionCreator onCreated={(item) => {
              setAddedInstitutions((current) => [...current, item]);
              setInstitutionId(String(item.institution_id));
            }} />
          </>
        )}
        {currentStep === 2 && (
          <>
            <label htmlFor={fieldId} className="block text-lg font-semibold">
              {NUMBER_LABELS[assetType] ?? "Asset identifier"}
            </label>
            <input id={fieldId} autoFocus type="text" autoComplete="off" spellCheck={false} required minLength={4}
              value={identifier} disabled={saving} aria-describedby={`${fieldId}-hint`}
              onChange={(event) => setIdentifier(event.target.value)} className="input-ledger font-mono text-sm" />
            <p id={`${fieldId}-hint`} className="text-xs text-[#52525B]">Your asset vault shows only the last four characters.</p>
          </>
        )}
        {currentStep === 3 && (
          <>
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">Optional asset details</legend>
              <AssetMetadataInputs value={metadata} onChange={setMetadata} />
            </fieldset>
            <label htmlFor={fieldId} className="block text-lg font-semibold">Handoff instructions for your claimant</label>
            <p className="text-xs text-zinc-600">Optional. Include who to contact or what to bring after release.</p>
            <textarea id={fieldId} autoFocus className="input-ledger text-sm" maxLength={1000} rows={4}
              value={handoffNote} onChange={(event) => setHandoffNote(event.target.value)} />
          </>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        <button type="button" disabled={saving} className="btn-ghost" onClick={() => {
          setError(null);
          if (currentStep === 0) onCancel();
          else setCurrentStep(currentStep - 1);
        }}>
          {currentStep === 0 ? "Cancel" : "Back"}
        </button>
        <button type="submit" disabled={!ready || saving} className="btn-primary">
          {currentStep < 3 ? "Continue" : saving ? "Saving…" : "Save to My Assets"}
        </button>
      </div>
    </form>
  );
}
