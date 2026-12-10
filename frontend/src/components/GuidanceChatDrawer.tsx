import React, { useEffect, useRef, useState } from "react";
import { BookOpen, ExternalLink, Globe, MessageSquare, Send, X } from "lucide-react";
import { api } from "../api/client";
import type { QAResponse } from "../types";

const ASSET_CLASSES = [
  { value: "", label: "All topics" },
  { value: "BANK_ACCOUNT", label: "Bank" },
  { value: "FIXED_DEPOSIT", label: "FD" },
  { value: "MUTUAL_FUND", label: "Mutual Fund" },
  { value: "DEMAT_EQUITY", label: "Demat" },
  { value: "INSURANCE", label: "Insurance" },
  { value: "PPF_EPF", label: "PPF / EPF" },
];

const STARTER_QUESTIONS = [
  "What is missing on my assets or claims right now?",
  "What documents are needed for a bank account nominee claim?",
  "How long does a bank have to settle a deceased claim?",
  "How does mutual fund transmission work for a minor nominee?",
];

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  mode?: QAResponse["mode"];
  citations?: QAResponse["citations"];
  webSources?: QAResponse["web_sources"];
  retrievalInfo?: QAResponse["retrieval_info"];
  note?: string;
  error?: boolean;
}

function renderInline(text: string): React.ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  const parts = text.split(pattern);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx} className="font-semibold text-[#09090B]">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={idx} className="font-mono text-[11px] bg-[#F4F4F5] px-1 py-0.5">
          {part.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (linkMatch) {
      return (
        <a
          key={idx}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="underline text-[#09090B] hover:text-[#52525B]"
        >
          {linkMatch[1]}
        </a>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedMarkdown({ text }: { text: string }) {
  const rawLines = text.trim().split("\n");
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < rawLines.length && /^[-*•]\s+/.test(rawLines[i].trim())) {
        items.push(rawLines[i].trim().replace(/^[-*•]\s+/, ""));
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${i}`} className="list-disc pl-4 space-y-1">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < rawLines.length && /^\d+\.\s+/.test(rawLines[i].trim())) {
        items.push(rawLines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      nodes.push(
        <ol key={`ol-${i}`} className="list-decimal pl-4 space-y-1">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < rawLines.length &&
      rawLines[i].trim() &&
      !/^[-*•]\s+/.test(rawLines[i].trim()) &&
      !/^\d+\.\s+/.test(rawLines[i].trim())
    ) {
      paraLines.push(rawLines[i].trim());
      i += 1;
    }
    nodes.push(
      <p key={`p-${i}`}>
        {paraLines.map((l, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInline(l)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className="space-y-2 leading-relaxed">{nodes}</div>;
}

export function GuidanceChatDrawer() {
  const [open, setOpen] = useState(false);
  const [assetClass, setAssetClass] = useState("");
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, loading]);

  const sendQuestion = async (raw: string) => {
    const q = raw.trim();
    if (q.length < 3 || loading) return;

    const history = messages
      .filter((m) => !m.error)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.text }));

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      text: q,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await api.askQA({
        question: q,
        asset_class: assetClass || undefined,
        top_k: 3,
        history,
        use_web_search: useWebSearch,
      });
      const reply: ChatMessage = {
        id: `a-${Date.now()}`,
        role: "assistant",
        text: res.answer_summary,
        mode: res.mode,
        citations: res.citations,
        webSources: res.web_sources,
        retrievalInfo: res.retrieval_info,
        note: res.note,
      };
      setMessages((prev) => [...prev, reply]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          text: err instanceof Error ? err.message : "Could not fetch guidance right now.",
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendQuestion(input);
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2 bg-[#09090B] text-white px-4 py-2.5 text-xs font-mono uppercase tracking-wider shadow-lg hover:bg-[#27272A] transition-colors"
          aria-label="Open LegacyLedger Assistant"
        >
          <MessageSquare className="h-4 w-4" />
          Ask Assistant
        </button>
      )}

      {open && (
        <aside
          className="fixed bottom-6 right-6 z-50 w-[min(430px,calc(100vw-2rem))] h-[min(620px,calc(100vh-5rem))] bg-white border-2 border-[#09090B] shadow-2xl flex flex-col"
          aria-label="LegacyLedger Assistant"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#09090B] text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold tracking-tight">LegacyLedger Assistant</div>
                <div className="font-mono text-[10px] text-white/70 truncate">
                  Asset vault and claim guidance
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setUseWebSearch((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[10px] border transition-colors ${
                  useWebSearch
                    ? "bg-white text-[#09090B] border-white"
                    : "bg-transparent text-white/70 border-white/30 hover:text-white"
                }`}
                title="Toggle live Z.AI web search"
              >
                <Globe className="h-3 w-3" />
                Web {useWebSearch ? "ON" : "OFF"}
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  className="font-mono text-[10px] uppercase text-white/70 hover:text-white underline"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 text-white/80 hover:text-white"
                aria-label="Close assistant"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Topic filter strip */}
          <div className="px-3 py-2 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center gap-1.5 overflow-x-auto">
            {ASSET_CLASSES.map((opt) => (
              <button
                key={opt.value || "all"}
                type="button"
                onClick={() => setAssetClass(opt.value)}
                className={`px-2 py-0.5 text-[10px] font-mono whitespace-nowrap border transition-colors ${
                  assetClass === opt.value
                    ? "bg-[#09090B] text-white border-[#09090B]"
                    : "bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#09090B]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Message history */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-3">
                <p className="text-xs text-[#52525B] leading-relaxed">
                  Ask in English, Hindi, Hinglish, Marathi, Tamil, Telugu, Kannada, or Bengali.
                </p>
                <div className="space-y-1.5">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Try asking
                  </div>
                  {STARTER_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={loading}
                      onClick={() => sendQuestion(q)}
                      className="w-full text-left text-xs px-3 py-2 border border-[#E4E4E7] bg-[#F8F8F9] hover:border-[#09090B] text-[#09090B] transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={m.role === "user" ? "flex justify-end" : "space-y-2"}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] bg-[#09090B] text-white px-3 py-2 text-xs leading-relaxed">
                      {m.text}
                    </div>
                  ) : (
                    <div
                      className={`border p-3 space-y-2.5 text-xs ${
                        m.error
                          ? "border-[#09090B] bg-[#F8F8F9] text-[#09090B]"
                          : "border-[#E4E4E7] bg-[#FAFAFA] text-[#09090B]"
                      }`}
                    >
                      <FormattedMarkdown text={m.text} />

                      {m.citations && m.citations.length > 0 && (
                        <div className="pt-2 border-t border-[#E4E4E7] space-y-1.5">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                            Regulatory Library ({m.citations.length})
                            {m.retrievalInfo?.backend && (
                              <span className="normal-case tracking-normal capitalize" title={m.retrievalInfo.model ?? undefined}>
                                {" · "}{m.retrievalInfo.detected_language}
                                {m.retrievalInfo.backend === "hash" && " · Offline search"}
                              </span>
                            )}
                          </div>
                          {m.citations.map((c) => (
                            <div key={c.chunk_id} className="bg-white border border-[#E4E4E7] p-2 space-y-0.5">
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-medium text-[11px] text-[#09090B]">
                                  {c.section_ref}
                                  {c.match_type && (
                                    <span className="ml-1.5 inline-block border border-[#E4E4E7] px-1 text-[9px] font-normal capitalize text-[#52525B]">
                                      {c.match_type}
                                    </span>
                                  )}
                                </span>
                                {c.source_url && (
                                  <a
                                    href={c.source_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-mono text-[10px] underline shrink-0 text-[#52525B] hover:text-[#09090B]"
                                  >
                                    Source
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                )}
                              </div>
                              <div className="font-mono text-[10px] text-[#71717A]">
                                {c.source_version}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {m.webSources && m.webSources.length > 0 && (
                        <div className="pt-2 border-t border-[#E4E4E7] space-y-1.5">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                            Web Sources ({m.webSources.length})
                          </div>
                          <ul className="space-y-1">
                            {m.webSources.map((w, idx) => (
                              <li key={`${w.url}-${idx}`} className="bg-white border border-[#E4E4E7] px-2 py-1.5 flex items-center justify-between gap-2">
                                <span className="text-[11px] text-[#09090B] truncate">{w.title}</span>
                                <a
                                  href={w.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[10px] underline shrink-0 text-[#52525B] hover:text-[#09090B]"
                                >
                                  Open
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {((m.citations && m.citations.length > 0) || (m.webSources && m.webSources.length > 0)) && (
                        <p className="pt-2 border-t border-[#E4E4E7] text-[10px] text-[#71717A] leading-snug">
                          General procedural guidance only — confirm with your institution or legal counsel; does not alter checklist rules.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="font-mono text-[11px] text-[#71717A]">Thinking &amp; searching…</div>
            )}
          </div>

          {/* Input form */}
          <form onSubmit={handleSubmit} className="p-3 border-t border-[#E4E4E7] bg-white flex gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about an asset, claim, or release…"
              maxLength={500}
              className="input-ledger text-xs py-2 flex-1"
            />
            <button
              type="submit"
              disabled={loading || input.trim().length < 3}
              className="btn-primary px-3 py-2"
              aria-label="Send question"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
