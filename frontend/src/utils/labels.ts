const LABEL_MAP: Record<string, string> = {
  BANK_ACCOUNT: "Bank Account",
  MUTUAL_FUND: "Mutual Fund",
  INSURANCE: "Insurance Policy",
  FIXED_DEPOSIT: "Fixed Deposit",
  DEMAT_EQUITY: "Demat / Equity",
  PPF_EPF: "PPF / EPF",
  SAVINGS_ACCOUNT: "Savings Account",
  BANK_STATEMENT: "Bank Statement",
  MUTUAL_FUND_CAS: "Mutual Fund CAS",
  INSURANCE_POLICY: "Insurance Policy",
  FD_RECEIPT: "FD Receipt",
  NOMINATION_FORM: "Nomination Form",
  IDENTITY_PROOF: "Identity Proof",
  DEATH_CERTIFICATE: "Death Certificate",
  STATUTORY_NOMINEE: "Statutory Nominee",
  JOINT_HOLDER: "Joint Holder",
  LEGAL_HEIR: "Legal Heir",
  NOMINEE: "Nominee",
  ACTIVE: "Active (Private)",
  PENDING_VERIFICATION: "Veto Window Open",
  RELEASE_APPROVED: "Released (Frozen)",
  DISPUTED: "Disputed (Vetoed)",
  ARCHIVED: "Archived",
  PENDING_OWNER_REVIEW: "Waiting for Your Review",
  IN_PROGRESS: "In Progress",
  SUBMITTED_TO_INSTITUTION: "Submitted to Bank",
  SETTLED: "Settled",
  WITHDRAWN: "Withdrawn",
  LAPSED: "Lapsed",
  CANCELLED_BY_VETO: "Cancelled by Veto",
  READ_WRITE: "Full Claim Access",
  READ_ONLY: "Read-Only",
  institution_name: "Detected Institution",
  account_mask: "Detected Account / Folio",
  nominee_name: "Detected Nominee",
  asset_type: "Detected Asset Type",
};

export function humanLabel(raw: string | null | undefined): string {
  if (!raw) return "—";
  if (LABEL_MAP[raw]) return LABEL_MAP[raw];
  return raw
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
