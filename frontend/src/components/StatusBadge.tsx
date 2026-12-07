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

const BADGE_LABELS: Record<string, string> = {
  RELEASE_APPROVED: "Released",
  PENDING_VERIFICATION: "Verifying",
  INCOMPLETE_DOCUMENTATION: "Needs Docs",
  PENDING_OWNER_REVIEW: "Needs Review",
  SUBMITTED_TO_INSTITUTION: "Submitted",
  CANCELLED_BY_VETO: "Blocked",
  SIMULATED_LOGGED: "Sent",
  NOT_RELEASED: "Locked",
  NOT_STARTED: "Not Started",
  IN_PROGRESS: "In Progress",
  WAIVED: "Not Needed",
  UNVERIFIED: "Note",
  ACTIVE: "Active",
  DISPUTED: "Paused",
  SETTLED: "Settled",
  PASSED: "Passed",
  FAILED: "Failed",
  PENDING: "Pending",
  COMPLETED: "Done",
  READY: "Ready",
  DEFERRED: "Held",
  BLOCKED: "Blocked",
  RELEASED: "Released",
  WITHDRAWN: "Closed",
  LAPSED: "Closed",
  SUPERSEDED: "Replaced",
  DELIVERED: "Sent",
};

function formatBadgeText(raw: string, original: string): string {
  if (BADGE_LABELS[raw]) return BADGE_LABELS[raw];
  if (raw.includes("_")) {
    return raw
      .replace(/_/g, " ")
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return original;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const original = (status || "None").trim();
  const raw = original.toUpperCase();
  const label = formatBadgeText(raw, original);

  if (SOLID_STATUSES.has(raw)) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider bg-[#09090B] text-white border border-[#09090B]">
        {label}
      </span>
    );
  }

  if (ALERT_STATUSES.has(raw)) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wider bg-white text-[#09090B] border-2 border-[#09090B]">
        {label}
      </span>
    );
  }

  if (DASHED_STATUSES.has(raw)) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider bg-[#F8F8F9] text-[#52525B] border border-dashed border-[#A1A1AA]">
        {label}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider bg-white text-[#09090B] border border-[#09090B]">
      {label}
    </span>
  );
}
