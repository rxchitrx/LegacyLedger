import React, { useEffect, useState } from "react";
import { BookOpen, Search } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import type { QAResponse, QASource } from "../../types";

const ASSET_CLASSES = [
  { value: "", label: "All Asset Classes" },
  { value: "BANK_ACCOUNT", label: "BANK_ACCOUNT (RBI)" },
  { value: "MUTUAL_FUND", label: "MUTUAL_FUND (SEBI)" },
  { value: "INSURANCE", label: "INSURANCE (IRDAI)" },
];

const SAMPLE_QUESTIONS = [
  "What documents are required to settle a bank account claim with a registered nominee?",
  "How does mutual fund unit transmission work for a minor nominee?",
  "What is the IRDAI claim settlement timeline for a life insurance policy?",
];

export function ClaimantGuidancePage() {
  const [sources, setSources] = useState<QASource[]>([]);
  const [question, setQuestion] = useState("");
  const [assetClass, setAssetClass] = useState("");
  const [topK, setTopK] = useState(3);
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
        <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
          PGVECTOR SOURCE-ANCHORED RETRIEVAL (ADR 0003)
        </div>
        <h1 className="text-2xl font-semibold tracking-tight mt-1">Cited Guidance Q&A</h1>
      </div>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <form onSubmit={handleSubmit} className="card-ledger p-5 space-y-4">
            <div>
              <label className="block font-mono text-[11px] uppercase text-[#52525B] mb-1.5">
                Ask Regulatory Claim Guidance
              </label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about RBI, SEBI, or IRDAI settlement procedures..."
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
              <div className="card-ledger p-5 border-[#09090B]">
                <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A] mb-2">
                  Top Cited Answer
                </div>
                <p className="text-sm leading-relaxed text-[#09090B]">
                  {result.answer_summary}
                </p>
                {result.note && (
                  <p className="mt-3 pt-3 border-t border-[#E4E4E7] font-mono text-[11px] text-[#71717A]">
                    {result.note}
                  </p>
                )}
              </div>

              <div className="space-y-3">
                <div className="font-mono text-xs uppercase tracking-wider font-semibold">
                  Source Citations ({result.citations.length})
                </div>
                {result.citations.map((c) => (
                  <div key={c.chunk_id} className="card-ledger p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono text-xs font-semibold">
                        {c.source_version} · {c.section_ref}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] text-[#52525B]">
                        <span>{c.asset_class}</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          SIM {(c.similarity * 100).toFixed(1)}%
                        </span>
                      </div>
                    </div>
                    <p className="text-xs leading-relaxed text-[#52525B]">{c.content}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="card-ledger h-fit overflow-hidden">
          <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center gap-2 font-mono text-xs uppercase tracking-wider font-semibold">
            <BookOpen className="h-3.5 w-3.5" />
            Indexed Guidance Sources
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
                    <div className="font-medium text-[#09090B]">{src.version}</div>
                    <div className="font-mono text-[10px] text-[#71717A]">
                      SOURCE #{src.source_id}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-[#52525B] tabular-nums">
                    {src.chunk_count} chunks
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