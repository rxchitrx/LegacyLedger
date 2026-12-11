import React, { useEffect, useState } from "react";
import { BookOpen, ExternalLink, Search } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { FormattedMarkdown } from "../../components/FormattedMarkdown";
import { VoiceInputButton } from "../../components/VoiceInputButton";
import { useI18n } from "../../i18n";
import type { TranslationKey } from "../../i18n/translations/en";
import { REPLY_LANGUAGES, replyLanguageLabel } from "../../utils/languages";
import type { ResponseLanguage } from "../../utils/languages";
import type { QAResponse, QASource } from "../../types";

const ASSET_CLASSES: { value: string; labelKey: TranslationKey }[] = [
  { value: "", labelKey: "guidance.allAssetTypes" },
  { value: "BANK_ACCOUNT", labelKey: "guidance.bankAccounts" },
  { value: "FIXED_DEPOSIT", labelKey: "guidance.fixedDeposits" },
  { value: "MUTUAL_FUND", labelKey: "guidance.mutualFunds" },
  { value: "DEMAT_EQUITY", labelKey: "guidance.dematShares" },
  { value: "INSURANCE", labelKey: "guidance.lifeInsurance" },
  { value: "PPF_EPF", labelKey: "guidance.ppfEpf" },
];

const SAMPLE_KEYS: TranslationKey[] = [
  "guidance.sample1",
  "guidance.sample2",
  "guidance.sample3",
];

export function ClaimantGuidancePage() {
  const { t, language: uiLanguage } = useI18n();
  const [sources, setSources] = useState<QASource[]>([]);
  const [question, setQuestion] = useState("");
  const [voiceStatus, setVoiceStatus] = useState("");
  const [replyLanguage, setReplyLanguage] = useState<ResponseLanguage>(
    uiLanguage === "english" ? "auto" : uiLanguage
  );
  const [assetClass, setAssetClass] = useState("");
  const [topK, setTopK] = useState(5);
  const [result, setResult] = useState<QAResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReplyLanguage(uiLanguage === "english" ? "auto" : uiLanguage);
  }, [uiLanguage]);

  useEffect(() => {
    api
      .getQASources()
      .then(setSources)
      .catch((err) => setError(err instanceof Error ? err.message : t("guidance.loadError")));
  }, [t]);

  const matchTypeLabel = (matchType: string) => {
    if (matchType === "hybrid") return t("assistant.matchHybrid");
    if (matchType === "semantic") return t("assistant.matchSemantic");
    if (matchType === "keyword") return t("assistant.matchKeyword");
    return matchType;
  };

  const runQuery = async (q: string) => {
    if (q.trim().length < 3 || loading || voiceStatus) return;
    setLoading(true);
    setResult(null);
    setError(null);
    try {
      const res = await api.askQA({
        question: q.trim(),
        asset_class: assetClass || undefined,
        top_k: topK,
        response_language: replyLanguage,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("guidance.queryError"));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voiceStatus) await runQuery(question);
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("guidance.title")}</h1>
        <p className="mt-1 text-sm text-[#52525B]">
          {t("assistant.supportedLanguagesHint")}
        </p>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <form onSubmit={handleSubmit} className="card-ledger p-5 space-y-4">
            <div>
              <label htmlFor="claim-question" className="block font-mono text-[11px] uppercase text-[#52525B] mb-1.5">
                {t("guidance.askLabel")}
              </label>
              <div className="flex items-start gap-2">
                <textarea
                  id="claim-question"
                  required
                  minLength={3}
                  maxLength={500}
                  rows={3}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder={t("guidance.placeholder")}
                  className="input-ledger text-sm"
                />
                <VoiceInputButton
                  language={replyLanguage}
                  disabled={loading}
                  onStatusChange={setVoiceStatus}
                  onFinalTranscript={(text) => setQuestion(text.slice(0, 500))}
                />
              </div>
              <p role="status" className="text-xs text-[#52525B]">{voiceStatus}</p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={assetClass}
                  onChange={(e) => setAssetClass(e.target.value)}
                  className="input-ledger font-mono text-xs w-auto"
                >
                  {ASSET_CLASSES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </select>

                <select
                  value={topK}
                  onChange={(e) => setTopK(Number(e.target.value))}
                  className="input-ledger font-mono text-xs w-auto"
                >
                  {[1, 2, 3, 4, 5].map((k) => (
                    <option key={k} value={k}>
                      {t("guidance.topCitations", { count: k })}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs">
                {t("assistant.replyLanguage")}
                <select
                  className="input-ledger !w-auto text-xs"
                  value={replyLanguage}
                  onChange={(event) => setReplyLanguage(event.target.value as ResponseLanguage)}
                >
                  {REPLY_LANGUAGES.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {value === "auto" ? t("assistant.languageAuto") : label}
                    </option>
                  ))}
                </select>
              </label>

              <button type="submit" disabled={loading || Boolean(voiceStatus)} className="btn-primary">
                <Search className="h-3.5 w-3.5" />
                {loading ? t("guidance.searching") : t("guidance.askButton")}
              </button>
            </div>

            <div className="pt-2 border-t border-[#E4E4E7]">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mb-2">
                {t("guidance.sampleQueries")}
              </div>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_KEYS.map((key) => {
                  const sq = t(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setQuestion(sq);
                        runQuery(sq);
                      }}
                      className="text-left text-xs px-2.5 py-1.5 border border-[#E4E4E7] hover:border-[#09090B] text-[#52525B] hover:text-[#09090B]"
                    >
                      {sq}
                    </button>
                  );
                })}
              </div>
            </div>
          </form>

          {result && (
            <div className="space-y-4">
              <div className="card-ledger space-y-3 p-5 text-sm">
                <FormattedMarkdown text={result.answer_summary} />
                {result.retrieval_info && (
                  result.retrieval_info.detected_language !== "english" ||
                  result.retrieval_info.response_language !== "english" ||
                  result.retrieval_info.backend === "hash"
                ) && (
                  <p className="text-xs text-[#52525B]" title={result.retrieval_info.model ?? undefined}>
                    {t("assistant.detectedReply", {
                      detected: replyLanguageLabel(result.retrieval_info.detected_language),
                      reply: replyLanguageLabel(result.retrieval_info.response_language),
                    })}
                    {result.retrieval_info.backend === "hash" && ` · ${t("guidance.offlineSearch")}`}
                  </p>
                )}
              </div>
              {result.citations.length > 0 && (
                <section aria-label={t("guidance.title")} className="space-y-3">
                  {result.citations.map((citation) => (
                    <article key={citation.chunk_id} className="card-ledger p-5 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold">{citation.section_ref}</h2>
                        {citation.match_type && (
                          <span className="border border-[#E4E4E7] px-1.5 py-0.5 text-[10px] text-[#52525B]">
                            {matchTypeLabel(citation.match_type)}
                          </span>
                        )}
                      </div>
                      <p className="text-sm leading-relaxed text-[#3F3F46]">{citation.content}</p>
                      <a
                        href={citation.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-medium underline underline-offset-2"
                      >
                        {citation.source_version}
                        <ExternalLink aria-hidden="true" className="h-3 w-3 shrink-0" />
                      </a>
                    </article>
                  ))}
                  {result.note && <p className="text-xs text-[#52525B]">{result.note}</p>}
                </section>
              )}
            </div>
          )}
        </div>

        <div className="card-ledger h-fit overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center gap-2 font-mono text-xs uppercase tracking-wider font-semibold">
            <BookOpen className="h-3.5 w-3.5" />
            {t("guidance.sourceLibrary")}
          </div>
          {sources.length === 0 ? (
            <div className="p-4 text-xs text-[#71717A]">{t("guidance.noSources")}</div>
          ) : (
            <ul className="divide-y divide-[#E4E4E7] text-xs">
              {sources.map((src) => (
                <li
                  key={src.source_id}
                  className="px-4 py-3 flex items-center justify-between gap-2"
                >
                  <div>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-[#09090B] underline underline-offset-2"
                    >
                      {src.version}
                    </a>
                  </div>
                  <span className="font-mono text-[11px] text-[#52525B] tabular-nums">
                    {t("guidance.topicsCount", { count: src.chunk_count })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
