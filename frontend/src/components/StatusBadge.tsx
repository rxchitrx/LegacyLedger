import { useI18n } from "../i18n";

interface StatusBadgeProps {
  status: string | null | undefined;
}

const SOLID_STATUSES = new Set([
  "RELEASED",
  "RELEASE_APPROVED",
  "SETTLED",
  "PASSED",
  "COMPLETED",
  "DELIVERED",
  "ACTIVE",
  "APPROVED",
  "READY",
]);

const ALERT_STATUSES = new Set([
  "DISPUTED",
  "FAILED",
  "CANCELLED_BY_VETO",
  "BLOCKED",
]);

const DASHED_STATUSES = new Set([
  "PENDING",
  "PENDING_VERIFICATION",
  "PENDING_OWNER_REVIEW",
  "INCOMPLETE_DOCUMENTATION",
  "NOT_STARTED",
  "WAIVED",
  "WITHDRAWN",
  "ARCHIVED",
  "SIMULATED_LOGGED",
]);

export function StatusBadge({ status }: StatusBadgeProps) {
  const { badge } = useI18n();
  const original = (status || "None").trim();
  const raw = original.toUpperCase();
  const text = badge(status);

  if (SOLID_STATUSES.has(raw)) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider bg-[#09090B] text-white border border-[#09090B]">
        {text}
      </span>
    );
  }

  if (ALERT_STATUSES.has(raw)) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider bg-white text-[#09090B] border-2 border-[#09090B]">
        {text}
      </span>
    );
  }

  if (DASHED_STATUSES.has(raw)) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider bg-[#F8F8F9] text-[#52525B] border border-dashed border-[#A1A1AA]">
        {text}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider bg-white text-[#09090B] border border-[#09090B]">
      {text}
    </span>
  );
}
