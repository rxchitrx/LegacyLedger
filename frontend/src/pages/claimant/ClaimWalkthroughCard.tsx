import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { FormattedMarkdown } from "../../components/FormattedMarkdown";
import { useI18n } from "../../i18n";
import type { WorkflowExplanation } from "../../types";
import { WORKFLOW_LANGUAGES } from "../../utils/languages";
import type { WorkflowLanguage } from "../../utils/languages";

export function ClaimWalkthroughCard({ workflowId }: { workflowId: number }) {
  const { t, language: uiLanguage } = useI18n();
  const [language, setLanguage] = useState<WorkflowLanguage>(uiLanguage);
  const [result, setResult] = useState<WorkflowExplanation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resultLocale = WORKFLOW_LANGUAGES.find((option) => option.value === result?.language)?.locale;

  useEffect(() => {
    setLanguage(uiLanguage);
    setResult(null);
  }, [uiLanguage]);

  const explain = async () => {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.explainWorkflow(workflowId, language));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("walkthrough.error"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="card-ledger mb-6 space-y-4 p-4">
      <h2 className="font-semibold">{t("walkthrough.title")}</h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void explain();
        }}
      >
        <label className="text-xs text-[#52525B]">
          {t("walkthrough.languageLabel")}
          <select
            className="input-ledger mt-1 text-xs"
            value={language}
            disabled={loading}
            onChange={(event) => {
              setLanguage(event.target.value as WorkflowLanguage);
              setResult(null);
            }}
          >
            {WORKFLOW_LANGUAGES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button type="submit" className="btn-primary text-xs" disabled={loading}>
          {loading ? t("walkthrough.explaining") : t("walkthrough.explainButton")}
        </button>
      </form>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />
      <div aria-live="polite" aria-busy={loading}>
        {result && (
          <div className="space-y-3 border-t border-[#E4E4E7] pt-4 text-sm">
            <span className="inline-flex border border-[#E4E4E7] bg-[#F8F8F9] px-2 py-1 text-xs">
              {result.mode === "llm_grounded" ? t("walkthrough.assistantBadge") : t("walkthrough.offlineBadge")}
            </span>
            <div lang={resultLocale}>
              <FormattedMarkdown text={result.explanation} />
            </div>
            {result.citations.length > 0 && (
              <ul aria-label={t("walkthrough.officialCirculars")} className="space-y-1">
                {result.citations.map((citation) => (
                  <li key={citation.chunk_id}>
                    <a
                      href={citation.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs underline underline-offset-2"
                    >
                      {citation.source_version} · {citation.section_ref}
                      <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <p lang={resultLocale} className="text-xs text-[#52525B]">{result.disclaimer}</p>
          </div>
        )}
      </div>
    </section>
  );
}
