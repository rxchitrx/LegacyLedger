import { AssetMetadataInputs, emptyAssetMetadata } from "../../components/AssetDetails";
import { InstitutionCreator } from "./InstitutionCreator";
import { useId, useState, type FormEvent } from "react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { useI18n } from "../../i18n";
import type { TranslationKey } from "../../i18n/translations/en";
import type { Institution } from "../../types";

export const ASSET_TYPES = [
  "BANK_ACCOUNT",
  "MUTUAL_FUND",
  "INSURANCE",
  "FIXED_DEPOSIT",
  "DEMAT_EQUITY",
  "PPF_EPF",
];

const NUMBER_LABEL_KEYS: Record<string, TranslationKey> = {
  BANK_ACCOUNT: "assetForm.numberBank",
  MUTUAL_FUND: "assetForm.numberMf",
  INSURANCE: "assetForm.numberInsurance",
  FIXED_DEPOSIT: "assetForm.numberFd",
  DEMAT_EQUITY: "assetForm.numberDemat",
  PPF_EPF: "assetForm.numberPpfEpf",
};

interface Props {
  institutions: Institution[];
  onSaved: (assetId: number) => Promise<void>;
  onCancel: () => void;
}

export function AssetRegistrationForm({ institutions, onSaved, onCancel }: Props) {
  const { t, label } = useI18n();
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
      setError(err instanceof Error ? err.message : t("assetForm.saveError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="card-ledger mb-6 max-w-xl p-5 sm:p-6 space-y-4">
      <div className="text-xs text-[#52525B]">{t("assetForm.stepProgress", { step: currentStep + 1 })}</div>
      {currentStep > 0 && (
        <p className="text-xs text-[#52525B]">
          {label(assetType)}{currentStep >= 2 && institution ? ` · ${institution.name}` : ""}
        </p>
      )}
      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div key={currentStep} className="space-y-2">
        {currentStep === 0 && (
          <>
            <label htmlFor={fieldId} className="block text-lg font-semibold">{t("assetForm.whatRegistering")}</label>
            <select id={fieldId} autoFocus required value={assetType} className="input-ledger text-sm"
              onChange={(event) => setAssetType(event.target.value)}>
              <option value="" disabled>{t("assetForm.chooseAssetType")}</option>
              {ASSET_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
            </select>
          </>
        )}
        {currentStep === 1 && (
          <>
            <label htmlFor={fieldId} className="block text-lg font-semibold">{t("assetForm.whichInstitution")}</label>
            <select id={fieldId} autoFocus required value={institutionId} className="input-ledger text-sm"
              onChange={(event) => setInstitutionId(event.target.value)}>
              <option value="" disabled>{t("assetForm.chooseInstitution")}</option>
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
              {t(NUMBER_LABEL_KEYS[assetType] ?? "assetForm.numberDefault")}
            </label>
            <input id={fieldId} autoFocus type="text" autoComplete="off" spellCheck={false} required minLength={4}
              value={identifier} disabled={saving} aria-describedby={`${fieldId}-hint`}
              onChange={(event) => setIdentifier(event.target.value)} className="input-ledger font-mono text-sm" />
            <p id={`${fieldId}-hint`} className="text-xs text-[#52525B]">{t("assetForm.lastFourHint")}</p>
          </>
        )}
        {currentStep === 3 && (
          <>
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{t("assetForm.optionalDetails")}</legend>
              <AssetMetadataInputs value={metadata} onChange={setMetadata} />
            </fieldset>
            <label htmlFor={fieldId} className="block text-lg font-semibold">{t("assetForm.handoffLabel")}</label>
            <p className="text-xs text-zinc-600">{t("assetForm.handoffHint")}</p>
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
          {currentStep === 0 ? t("common.cancel") : t("common.back")}
        </button>
        <button type="submit" disabled={!ready || saving} className="btn-primary">
          {currentStep < 3 ? t("common.continue") : saving ? t("common.saving") : t("assetForm.saveToAssets")}
        </button>
      </div>
    </form>
  );
}
