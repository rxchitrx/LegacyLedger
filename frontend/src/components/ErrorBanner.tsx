import { AlertTriangle, X } from "lucide-react";
import { useI18n } from "../i18n";

interface ErrorBannerProps {
  message: string | null;
  onDismiss?: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  const { t } = useI18n();
  if (!message) return null;
  return (
    <div className="mb-4 flex items-start justify-between gap-3 border-2 border-[#09090B] bg-[#F8F8F9] px-4 py-3 text-sm text-[#09090B]">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 stroke-[1.75]" />
        <span className="font-mono text-xs leading-relaxed">{message}</span>
      </div>
      {onDismiss && (
        <button onClick={onDismiss} className="text-[#52525B] hover:text-[#09090B]" aria-label={t("common.dismiss")}>
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}