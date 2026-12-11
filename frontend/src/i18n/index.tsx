import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Globe } from "lucide-react";
import { WORKFLOW_LANGUAGES, type WorkflowLanguage } from "../utils/languages";
import { en, type TranslationCatalog, type TranslationKey } from "./translations/en";

const STORAGE_KEY = "legacyledger.ui_language";
const SUPPORTED_SET = new Set<string>(WORKFLOW_LANGUAGES.map((item) => item.value));

const CATALOG_LOADERS: Partial<Record<WorkflowLanguage, () => Promise<{ default: TranslationCatalog }>>> = {
  hindi: () => import("./translations/hi"),
  hinglish: () => import("./translations/hinglish"),
  marathi: () => import("./translations/mr"),
  tamil: () => import("./translations/ta"),
  telugu: () => import("./translations/te"),
  kannada: () => import("./translations/kn"),
  bengali: () => import("./translations/bn"),
  gujarati: () => import("./translations/gu"),
};

const LOADED_CATALOGS: Partial<Record<WorkflowLanguage, TranslationCatalog>> = {
  english: en,
};

const CHECKLIST_TITLE_KEYS: Record<string, TranslationKey> = {
  "Request the bank’s deceased-depositor claim form": "checklist.bankForm",
  "Confirm the term deposit payout or early withdrawal route": "checklist.fdPayout",
  "Get the current unit transmission form from the AMC or transfer agent": "checklist.mfForm",
  "Request transmission instructions from the depository participant": "checklist.dematInstructions",
  "Notify the insurer using the policy number and request its death claim form": "checklist.insurerNotify",
  "Identify whether the account is PPF or EPF before choosing a claim form": "checklist.ppfOrEpf",
  "Confirm your recorded nomination and identity documents": "checklist.confirmNomination",
  "Confirm the estate or heirship documents the institution needs": "checklist.confirmHeirship",
  "Confirm the succession or heirship documents the institution needs": "checklist.confirmHeirship",
  "Confirm your joint holding and survivorship instructions": "checklist.confirmJoint",
  "Prepare the death certificate and claimant identification": "checklist.deathCertId",
  "If this is EPF, use the EPFO death claim forms": "checklist.epfoForms",
  "Succession certificate or probate (waived for registered nominee)": "checklist.waivedSuccession",
};

function getInitialLanguage(): WorkflowLanguage {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && SUPPORTED_SET.has(saved)) {
      return saved as WorkflowLanguage;
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return "english";
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    vars[key] !== undefined ? String(vars[key]) : `{{${key}}}`
  );
}

interface I18nContextValue {
  language: WorkflowLanguage;
  setLanguage: (lang: WorkflowLanguage) => void;
  locale: string;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  label: (raw: string | null | undefined) => string;
  badge: (raw: string | null | undefined) => string;
  checklistTitle: (title: string) => string;
  formatDate: (value: string | null | undefined, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: string | null | undefined) => string;
  formatTime: (value: string | null | undefined) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<WorkflowLanguage>(getInitialLanguage);
  const [catalog, setCatalog] = useState<TranslationCatalog>(() => LOADED_CATALOGS[getInitialLanguage()] ?? en);

  const locale = WORKFLOW_LANGUAGES.find((item) => item.value === language)?.locale ?? "en-IN";

  const setLanguage = useCallback((next: WorkflowLanguage) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const cached = LOADED_CATALOGS[language];
    if (cached) {
      setCatalog(cached);
      return;
    }
    const loader = CATALOG_LOADERS[language];
    if (!loader) {
      setCatalog(en);
      return;
    }
    let cancelled = false;
    void loader()
      .then((mod) => {
        LOADED_CATALOGS[language] = mod.default;
        if (!cancelled) setCatalog(mod.default);
      })
      .catch(() => {
        if (!cancelled) setCatalog(en);
      });
    return () => {
      cancelled = true;
    };
  }, [language]);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>): string => {
      const raw = catalog[key] ?? en[key] ?? key;
      return interpolate(raw, vars);
    },
    [catalog]
  );

  const label = useCallback(
    (raw: string | null | undefined): string => {
      if (!raw) return "—";
      const directKey = `label.${raw}` as TranslationKey;
      if (directKey in en) return catalog[directKey] ?? en[directKey];
      const upperKey = `label.${raw.toUpperCase()}` as TranslationKey;
      if (upperKey in en) return catalog[upperKey] ?? en[upperKey];
      return raw
        .replace(/_/g, " ")
        .toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
    },
    [catalog]
  );

  const badge = useCallback(
    (raw: string | null | undefined): string => {
      const original = (raw || "None").trim();
      const upper = original.toUpperCase();
      const badgeKey = `badge.${upper}` as TranslationKey;
      if (badgeKey in en) return catalog[badgeKey] ?? en[badgeKey];
      const labelKey = `label.${upper}` as TranslationKey;
      if (labelKey in en) return catalog[labelKey] ?? en[labelKey];
      if (upper.includes("_")) {
        return upper
          .replace(/_/g, " ")
          .toLowerCase()
          .replace(/\b\w/g, (c) => c.toUpperCase());
      }
      return original;
    },
    [catalog]
  );

  const checklistTitle = useCallback(
    (title: string): string => {
      const mappedKey = CHECKLIST_TITLE_KEYS[title];
      return mappedKey ? (catalog[mappedKey] ?? en[mappedKey]) : title;
    },
    [catalog]
  );

  const formatDate = useCallback(
    (value: string | null | undefined, options?: Intl.DateTimeFormatOptions): string => {
      if (!value) return t("common.dateUnavailable");
      return new Date(value).toLocaleDateString(
        locale,
        options ?? { year: "numeric", month: "short", day: "numeric" }
      );
    },
    [locale, t]
  );

  const formatDateTime = useCallback(
    (value: string | null | undefined): string => {
      if (!value) return "—";
      return new Date(value).toLocaleString(locale);
    },
    [locale]
  );

  const formatTime = useCallback(
    (value: string | null | undefined): string => {
      if (!value) return "—";
      return new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    },
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage,
      locale,
      t,
      label,
      badge,
      checklistTitle,
      formatDate,
      formatDateTime,
      formatTime,
    }),
    [language, setLanguage, locale, t, label, badge, checklistTitle, formatDate, formatDateTime, formatTime]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, t } = useI18n();
  return (
    <label className={compact ? "inline-flex items-center gap-1.5 text-xs text-[#52525B]" : "block space-y-1 text-xs text-[#52525B]"}>
      <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
        <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {!compact && t("common.uiLanguage")}
      </span>
      <select
        aria-label={t("common.uiLanguage")}
        value={language}
        onChange={(event) => setLanguage(event.target.value as WorkflowLanguage)}
        className={compact ? "input-ledger !w-auto !py-1 text-xs" : "input-ledger !py-1.5 text-xs"}
      >
        {WORKFLOW_LANGUAGES.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
