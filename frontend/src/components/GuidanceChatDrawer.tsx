import React, { useEffect, useRef, useState } from "react";
import { BookOpen, ExternalLink, Globe, MessageSquare, Send, X } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import type { TranslationKey } from "../i18n/translations/en";
import type { QAResponse } from "../types";
import { FormattedMarkdown } from "./FormattedMarkdown";
import { VoiceInputButton } from "./VoiceInputButton";
import { REPLY_LANGUAGES, replyLanguageLabel } from "../utils/languages";
import type { ResponseLanguage } from "../utils/languages";

const ASSET_CLASSES: { value: string; labelKey: TranslationKey }[] = [
  { value: "", labelKey: "assistant.topicAll" },
  { value: "BANK_ACCOUNT", labelKey: "assistant.topicBank" },
  { value: "FIXED_DEPOSIT", labelKey: "assistant.topicFd" },
  { value: "MUTUAL_FUND", labelKey: "assistant.topicMf" },
  { value: "DEMAT_EQUITY", labelKey: "assistant.topicDemat" },
  { value: "INSURANCE", labelKey: "assistant.topicInsurance" },
  { value: "PPF_EPF", labelKey: "assistant.topicPpfEpf" },
];

const STARTER_KEYS: TranslationKey[] = [
  "assistant.starter1",
  "assistant.starter2",
  "assistant.starter3",
  "assistant.starter4",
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

export function GuidanceChatDrawer() {
  const { t, language: uiLanguage } = useI18n();
  const [open, setOpen] = useState(false);
  const [assetClass, setAssetClass] = useState("");
  const [useWebSearch, setUseWebSearch] = useState(true);
  const [input, setInput] = useState("");
  const [voiceStatus, setVoiceStatus] = useState("");
  const [replyLanguage, setReplyLanguage] = useState<ResponseLanguage>(
    uiLanguage === "english" ? "auto" : uiLanguage
  );
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReplyLanguage(uiLanguage === "english" ? "auto" : uiLanguage);
  }, [uiLanguage]);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, open, loading]);

  const matchTypeLabel = (matchType: string) => {
    if (matchType === "hybrid") return t("assistant.matchHybrid");
    if (matchType === "semantic") return t("assistant.matchSemantic");
    if (matchType === "keyword") return t("assistant.matchKeyword");
    return matchType;
  };

  const sendQuestion = async (raw: string) => {
    const q = raw.trim();
    if (q.length < 3 || loading || voiceStatus) return;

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
        response_language: replyLanguage,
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
          text: err instanceof Error ? err.message : t("assistant.fetchError"),
          error: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!voiceStatus) sendQuestion(input);
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2 bg-[#09090B] text-white px-4 py-2.5 text-xs font-mono uppercase tracking-wider shadow-lg hover:bg-[#27272A] transition-colors"
          aria-label={t("assistant.openAria")}
        >
          <MessageSquare className="h-4 w-4" />
          {t("assistant.openButton")}
        </button>
      )}

      {open && (
        <aside
          className="fixed bottom-6 right-6 z-50 w-[min(430px,calc(100vw-2rem))] h-[min(620px,calc(100vh-5rem))] bg-white border-2 border-[#09090B] shadow-2xl flex flex-col"
          aria-label={t("assistant.title")}
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#09090B] text-white flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold tracking-tight">{t("assistant.title")}</div>
                <div className="font-mono text-[10px] text-white/70 truncate">
                  {t("assistant.subtitle")}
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
                title={t("assistant.webToggleTitle")}
              >
                <Globe className="h-3 w-3" />
                {useWebSearch ? t("assistant.webOn") : t("assistant.webOff")}
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMessages([])}
                  className="font-mono text-[10px] uppercase text-white/70 hover:text-white underline"
                >
                  {t("common.clear")}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setVoiceStatus("");
                  setOpen(false);
                }}
                className="p-1 text-white/80 hover:text-white"
                aria-label={t("assistant.closeAria")}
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
                {t(opt.labelKey)}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 border-b border-[#E4E4E7] px-3 py-1.5 text-xs">
            {t("assistant.replyLanguage")}
            <select
              className="input-ledger !w-auto !py-1 text-xs"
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

          {/* Message history */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.length === 0 ? (
              <div className="space-y-3">
                <p className="text-xs text-[#52525B] leading-relaxed">
                  {t("assistant.supportedLanguagesHint")}
                </p>
                <div className="space-y-1.5">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    {t("assistant.tryAsking")}
                  </div>
                  {STARTER_KEYS.map((key) => {
                    const q = t(key);
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={loading}
                        onClick={() => sendQuestion(q)}
                        className="w-full text-left text-xs px-3 py-2 border border-[#E4E4E7] bg-[#F8F8F9] hover:border-[#09090B] text-[#09090B] transition-colors"
                      >
                        {q}
                      </button>
                    );
                  })}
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

                      {m.retrievalInfo && (
                        m.retrievalInfo.detected_language !== "english" || m.retrievalInfo.response_language !== "english"
                      ) && (
                        <p className="text-[11px] text-[#52525B]">
                          {t("assistant.detectedReply", {
                            detected: replyLanguageLabel(m.retrievalInfo.detected_language),
                            reply: replyLanguageLabel(m.retrievalInfo.response_language),
                          })}
                        </p>
                      )}

                      {m.citations && m.citations.length > 0 && (
                        <div className="pt-2 border-t border-[#E4E4E7] space-y-1.5">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                            {t("assistant.regulatoryLibrary", { count: m.citations.length })}
                          </div>
                          {m.citations.map((c) => (
                            <div key={c.chunk_id} className="bg-white border border-[#E4E4E7] p-2 space-y-0.5">
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-medium text-[11px] text-[#09090B]">
                                  {c.section_ref}
                                  {c.match_type && (
                                    <span className="ml-1.5 inline-block border border-[#E4E4E7] px-1 text-[9px] font-normal text-[#52525B]">
                                      {matchTypeLabel(c.match_type)}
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
                                    {t("common.source")}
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
                            {t("assistant.webSources", { count: m.webSources.length })}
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
                                  {t("common.open")}
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {((m.citations && m.citations.length > 0) || (m.webSources && m.webSources.length > 0)) && (
                        <p className="pt-2 border-t border-[#E4E4E7] text-[10px] text-[#71717A] leading-snug">
                          {t("assistant.disclaimer")}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="font-mono text-[11px] text-[#71717A]">{t("assistant.thinking")}</div>
            )}
          </div>

          <p role="status" className="px-3 text-xs text-[#52525B]">{voiceStatus}</p>
          {/* Input form */}
          <form onSubmit={handleSubmit} className="p-3 border-t border-[#E4E4E7] bg-white flex gap-2">
            <input
              type="text"
              aria-label={t("assistant.questionAria")}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t("assistant.placeholder")}
              maxLength={500}
              className="input-ledger text-xs py-2 flex-1"
            />
            <VoiceInputButton
              language={replyLanguage}
              disabled={loading}
              onStatusChange={setVoiceStatus}
              onFinalTranscript={(text) => setInput(text.slice(0, 500))}
            />
            <button
              type="submit"
              disabled={loading || Boolean(voiceStatus) || input.trim().length < 3}
              className="btn-primary px-3 py-2"
              aria-label={t("assistant.sendAria")}
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
