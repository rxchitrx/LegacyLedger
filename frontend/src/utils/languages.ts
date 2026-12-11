export const WORKFLOW_LANGUAGES = [
  { value: "english", label: "English", locale: "en-IN" },
  { value: "hindi", label: "हिंदी (Hindi)", locale: "hi-IN" },
  { value: "hinglish", label: "Hinglish", locale: "hi-IN" },
  { value: "marathi", label: "मराठी (Marathi)", locale: "mr-IN" },
  { value: "tamil", label: "தமிழ் (Tamil)", locale: "ta-IN" },
  { value: "telugu", label: "తెలుగు (Telugu)", locale: "te-IN" },
  { value: "kannada", label: "ಕನ್ನಡ (Kannada)", locale: "kn-IN" },
  { value: "bengali", label: "বাংলা (Bengali)", locale: "bn-IN" },
  { value: "gujarati", label: "ગુજરાતી (Gujarati)", locale: "gu-IN" },
] as const;

export const REPLY_LANGUAGES = [
  { value: "auto", label: "Auto", locale: "en-IN" },
  ...WORKFLOW_LANGUAGES,
] as const;

export type WorkflowLanguage = (typeof WORKFLOW_LANGUAGES)[number]["value"];
export type ResponseLanguage = (typeof REPLY_LANGUAGES)[number]["value"];

export const replyLanguageLabel = (language: string) =>
  REPLY_LANGUAGES.find((option) => option.value === language)?.label ?? language;
