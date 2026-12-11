import type { AssetMetadata, ValueBand } from "../types";
import { useI18n } from "../i18n";

const valueBands: ValueBand[] = ["UNDER_5L", "BETWEEN_5L_15L", "OVER_15L", "UNKNOWN"];

export const emptyAssetMetadata: AssetMetadata = { branch_name: null, value_band: null, maturity_date: null };

export function AssetMetadataInputs({ value, onChange }: {
  value: AssetMetadata;
  onChange: (value: AssetMetadata) => void;
}) {
  const { t, label } = useI18n();
  return (
    <div className="grid w-full gap-3 text-xs sm:grid-cols-3">
      <label className="min-w-0">{t("assetDetails.branch")}
        <input className="input-ledger mt-1" value={value.branch_name ?? ""} maxLength={160}
          onChange={(event) => onChange({ ...value, branch_name: event.target.value || null })} />
      </label>
      <label className="min-w-0">{t("assetDetails.valueBand")}
        <select className="input-ledger mt-1" value={value.value_band ?? ""}
          onChange={(event) => onChange({ ...value, value_band: (event.target.value || null) as ValueBand | null })}>
          <option value="">{t("assetDetails.selectValueBand")}</option>
          {valueBands.map((band) => <option key={band} value={band}>{label(band)}</option>)}
        </select>
      </label>
      <label className="min-w-0">{t("assetDetails.maturityDate")}
        <input className="input-ledger mt-1" type="date" value={value.maturity_date ?? ""}
          onChange={(event) => onChange({ ...value, maturity_date: event.target.value || null })} />
      </label>
    </div>
  );
}

export function AssetMetadataDetails({ asset, showEmpty = false }: { asset: AssetMetadata; showEmpty?: boolean }) {
  const { t, label, locale } = useI18n();
  const fields = [
    [t("assetDetails.branch"), asset.branch_name],
    [t("assetDetails.valueBand"), asset.value_band && label(asset.value_band)],
    [t("assetDetails.maturityDate"), asset.maturity_date && new Date(`${asset.maturity_date}T00:00:00`).toLocaleDateString(locale)],
  ].filter(([, value]) => value || showEmpty);
  if (!fields.length) return null;
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
      {fields.map(([fieldLabel, value]) => (
        <div key={fieldLabel}>
          <dt className="font-medium">{fieldLabel}</dt>
          <dd className="break-words text-zinc-600">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
