import React, { useEffect, useState } from "react";
import { BookOpen, ExternalLink, Search } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import type { QAResponse, QASource } from "../../types";

const ASSET_CLASSES = [
  { value: "", label: "All asset types" },
  { value: "BANK_ACCOUNT", label: "Bank accounts" },
  { value: "FIXED_DEPOSIT", label: "Fixed deposits" },
  { value: "MUTUAL_FUND", label: "Mutual funds" },
  { value: "DEMAT_EQUITY", label: "Demat and shares" },
  { value: "INSURANCE", label: "Life insurance" },
  { value: "PPF_EPF", label: "PPF and EPF" },
];

const SAMPLE_QUESTIONS = [
  "What documents are required to settle a bank account claim with a registered nominee?",
  "How does mutual fund unit transmission work for a minor nominee?",
  "How long does an LIC death claim take if it needs investigation?",
];

export function ClaimantGuidancePage() {
  const [sources, setSources] = useState<QASource[]>([]);
  const [question, setQuestion] = useState("");
  const [assetClass, setAssetClass] = useState("");
  const [topK, setTopK] = useState(5);
  const [result, setResult] = useState<QAResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getQASources()
      .then(setSources)
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load guidance sources"));
  }, []);

  const runQuery = async (q: string) => {
    if (q.trim().length < 3) return;
    setLoading(true);
    setResult(null);
    setError(null);
    try {
      const res = await api.askQA({
        question: q.trim(),
        asset_class: assetClass || undefined,
        top_k: topK,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Guidance query failed");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runQuery(question);
  };

  return (
    <div>
      <div className="border-b border-[#E4E4E7] pb-4 mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Claim guidance</h1>
        <p className="mt-1 text-sm text-[#52525B]">
          Ask in English, Hindi, Hinglish, Marathi, Tamil, Telugu, Kannada, or Bengali.
        </p>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <form onSubmit={handleSubmit} className="card-ledger p-5 space-y-4">
            <div>
              <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1.5">
                Ask about a claim
              </label>
              <textarea
                required
                minLength={3}
                maxLength={500}
                rows={3}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about asset claim forms, documents, or deadlines…"
                className="input-ledger text-sm"
              />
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
                      {opt.label}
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
                      Top {k} Citations
                    </option>
                  ))}
                </select>
              </div>

              <button type="submit" disabled={loading} className="btn-primary">
                <Search className="h-3.5 w-3.5" />
                {loading ? "SEARCHING..." : "ASK GUIDANCE"}
              </button>
            </div>

            <div className="pt-2 border-t border-[#E4E4E7]">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mb-2">
                Sample Queries
              </div>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_QUESTIONS.map((sq) => (
                  <button
                    key={sq}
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
                ))}
              </div>
            </div>
          </form>

          {result && (
            <div className="space-y-4">
              {result.citations.length === 0 ? (
                <p className="card-ledger p-5 text-sm">{result.answer_summary}</p>
              ) : (
                <section aria-label="Matching guidance" className="space-y-3">
                  {result.retrieval_info?.backend && (
                    <p className="text-xs text-[#52525B]" title={result.retrieval_info.model ?? undefined}>
                      Query language · <span className="capitalize">{result.retrieval_info.detected_language}</span>
                      {result.retrieval_info.backend === "hash" && " · Offline search"}
                    </p>
                  )}
                  {result.citations.map((citation) => (
                    <article key={citation.chunk_id} className="card-ledger p-5 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold">{citation.section_ref}</h2>
                        {citation.match_type && (
                          <span className="border border-[#E4E4E7] px-1.5 py-0.5 text-[10px] capitalize text-[#52525B]">
                            {citation.match_type}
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
            Source library
          </div>
          {sources.length === 0 ? (
            <div className="p-4 text-xs text-[#71717A]">No guidance sources indexed.</div>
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
                    {src.chunk_count} topics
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
