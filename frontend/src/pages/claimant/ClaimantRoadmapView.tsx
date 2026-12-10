import { AssetProvenance, AssetReleasedDocuments } from "./ClaimantDocumentsPage";
import { Link } from "react-router-dom";
import { ArrowRight, Download, ExternalLink } from "lucide-react";
import { StatusBadge } from "../../components/StatusBadge";
import type { ClaimantAssetRow } from "../../types";
import { humanLabel } from "../../utils/labels";

interface Props {
  rows: ClaimantAssetRow[];
}

interface PlaybookRule {
  phase: 1 | 2 | 3 | 4;
  visit: string;
  docsByRoute: Record<string, string[]>;
  timeline: string;
  formLabel: string;
  formUrl: string;
  ruleLabel: string;
  ruleUrl: string;
}

const ASSET_PLAYBOOK: Record<string, PlaybookRule> = {
  BANK_ACCOUNT: {
    phase: 1,
    visit: "Home / servicing bank branch",
    docsByRoute: {
      NOMINEE: ["Claim Form (Annex I-A)", "Death Certificate", "Nominee PAN / Aadhaar"],
      JOINT_HOLDER: ["Survivorship Form (Annex I-A)", "Death Certificate", "Survivor PAN / Aadhaar"],
      LEGAL_HEIR: ["Claim Form (Annex I-B)", "Death Certificate", "PAN / Aadhaar", "Indemnity + NOC (≤ ₹15L) or Succession Cert"],
    },
    timeline: "≤ 15 days",
    formLabel: "Claim Form (PDF)",
    formUrl: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
    ruleLabel: "RBI Circular",
    ruleUrl: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12901",
  },
  FIXED_DEPOSIT: {
    phase: 1,
    visit: "Home / servicing bank branch",
    docsByRoute: {
      NOMINEE: ["Claim Form (Annex I-A)", "FD Receipt", "Death Certificate", "Nominee PAN / Aadhaar"],
      JOINT_HOLDER: ["Survivorship Form (Annex I-A)", "FD Receipt", "Death Certificate"],
      LEGAL_HEIR: ["Claim Form (Annex I-B)", "FD Receipt", "Death Certificate", "Indemnity + NOC (≤ ₹15L)"],
    },
    timeline: "≤ 15 days",
    formLabel: "Claim Form (PDF)",
    formUrl: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
    ruleLabel: "RBI Circular",
    ruleUrl: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12901",
  },
  INSURANCE: {
    phase: 2,
    visit: "Insurer servicing branch / portal",
    docsByRoute: {
      NOMINEE: ["Claim Form A (3783)", "Original Policy Bond", "Death Certificate", "KYC + Cancelled Cheque"],
      LEGAL_HEIR: ["Claim Form A (3783)", "Original Policy Bond", "Death Certificate", "Evidence of Title"],
    },
    timeline: "15–45 days",
    formLabel: "Claim Form A (PDF)",
    formUrl: "https://www.licindia.in/documents/d/guest/3783",
    ruleLabel: "LIC / IRDAI Rules",
    ruleUrl: "https://licindia.in/claims-settlement-requirements",
  },
  MUTUAL_FUND: {
    phase: 2,
    visit: "AMC branch or CAMS / KFintech RTA",
    docsByRoute: {
      NOMINEE: ["FORM-3 / QTP", "Death Certificate", "PAN / KYC", "Bank Attestation (Annexure-3)"],
      JOINT_HOLDER: ["FORM-1 / FORM-2", "Death Certificate", "Surviving Holder PAN / KYC"],
      LEGAL_HEIR: ["FORM-3", "Death Certificate", "PAN / KYC", "Indemnity + NOC (≤ ₹5L)"],
    },
    timeline: "≤ 21 days",
    formLabel: "AMFI Form-3 (PDF)",
    formUrl: "https://www.amfiindia.com/uploads/FORM_3_Transmission_Request_Form_R_e7d0c07fb9.pdf",
    ruleLabel: "AMFI Forms Hub",
    ruleUrl: "https://www.amfiindia.com/investor/become-mf-distributor?zoneName=downloadVariousForms",
  },
  DEMAT_EQUITY: {
    phase: 3,
    visit: "Depository Participant (CDSL / NSDL)",
    docsByRoute: {
      NOMINEE: ["Transmission Request Form (TRF)", "Claimant CML (< 2 months)", "Death Certificate", "PAN / KYC"],
      JOINT_HOLDER: ["Joint-Holder Deletion TRF", "Death Certificate", "Survivor CML & KYC"],
      LEGAL_HEIR: ["TRF", "Claimant CML (< 2 months)", "Death Certificate", "Indemnity + NOC (≤ ₹15L)"],
    },
    timeline: "≤ 21 days",
    formLabel: "SEBI Framework (PDF)",
    formUrl: "https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf",
    ruleLabel: "SEBI Circular",
    ruleUrl: "https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf",
  },
  PPF_EPF: {
    phase: 4,
    visit: "PPF: Post Office / Bank · EPF: Employer HR → EPFO",
    docsByRoute: {
      NOMINEE: ["PPF: Form-11 + Passbook", "EPF: Forms 20, 10D & 5IF", "Death Certificate", "KYC + Cancelled Cheque"],
      LEGAL_HEIR: ["PPF: Form-11 + Affidavits (≤ ₹5L)", "EPF: Forms 20, 10D & 5IF", "Legal Heir / Succession Cert"],
    },
    timeline: "7–30 days",
    formLabel: "PPF Form-11 (PDF)",
    formUrl: "https://www.nsiindia.gov.in/writereaddata/FileUploads/FORM%2011.pdf",
    ruleLabel: "EPFO Death Manual",
    ruleUrl: "https://pmvbry.epfindia.gov.in/wp-content/uploads/2025/11/EDLI_Manual.pdf",
  },
};

const PHASE_TITLES: Record<1 | 2 | 3 | 4, string> = {
  1: "Bank & Fixed Deposits (Visit First · Fastest)",
  2: "Insurance & Mutual Funds",
  3: "Demat & Shares",
  4: "PPF / EPF & Legal-Heir Claims",
};

export function ClaimantRoadmapView({ rows }: Props) {
  const hasDemat = rows.some((r) => r.asset_type === "DEMAT_EQUITY");
  const recommendedCopies = Math.max(4, rows.length + 2);

  const phases = ([1, 2, 3, 4] as const)
    .map((phaseNum) => ({
      phaseNum,
      title: PHASE_TITLES[phaseNum],
      items: rows.filter((r) => (ASSET_PLAYBOOK[r.asset_type]?.phase ?? 4) === phaseNum),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="space-y-6">
      {/* Compact Shared Packet Strip */}
      <div className="card-ledger px-4 py-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#09090B] mr-1">
          Bring Everywhere:
        </span>
        <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#09090B]">
          Death Certificate ({recommendedCopies} copies)
        </span>
        <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#09090B]">PAN + Aadhaar</span>
        <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#09090B]">Cancelled Cheque</span>
        {hasDemat && (
          <span className="px-2 py-0.5 border border-[#09090B] text-[#09090B]">
            Demat CML (&lt; 2 mos)
          </span>
        )}
      </div>

      {/* Ordered Phases */}
      {phases.map((group, idx) => (
        <section key={group.phaseNum} className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#09090B]">
              <span className="font-mono text-xs text-[#71717A] mr-2">STEP {idx + 1}</span>
              {group.title}
            </h2>
          </div>

          <div className="space-y-3">
            {group.items.map((row) => {
              const rule = ASSET_PLAYBOOK[row.asset_type] || ASSET_PLAYBOOK.BANK_ACCOUNT;
              const routeKey = row.claim_route === "STATUTORY_NOMINEE" ? "NOMINEE" : row.claim_route || "NOMINEE";
              const docs = rule.docsByRoute[routeKey] || Object.values(rule.docsByRoute)[0];
              const resolved = row.resolved_items ?? 0;
              const total = row.total_items ?? 0;

              return (
                <div key={row.workflow_id} className="card-ledger p-4 space-y-3">
                  {/* Top Row: Institution + Route + Stage + CTA */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#09090B]">{row.institution_name}</span>
                      <span className="font-mono text-[11px] text-[#71717A]">{row.account_mask}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F4F4F5] text-[#52525B]">
                        {humanLabel(row.asset_type)}
                      </span>
                      <StatusBadge status={humanLabel(row.workflow_status)} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={rule.formUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-secondary py-1 px-2.5 text-xs"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {rule.formLabel}
                      </a>
                      <Link
                        to={`/claimant/workflows/${row.workflow_id}`}
                        className="btn-primary py-1 px-3 text-xs"
                      >
                        Open ({resolved}/{total})
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>

                  <AssetProvenance asset={row} />
                  <AssetReleasedDocuments asset={row} />

                  {/* Middle Row: Where + Docs + Timeline */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52525B] pt-2 border-t border-[#E4E4E7]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[#09090B]">{rule.visit}</span>
                      <span className="text-[#D4D4D8]">·</span>
                      {docs.map((doc) => (
                        <span key={doc} className="px-2 py-0.5 bg-[#FAFAFA] border border-[#E4E4E7] text-[11px] text-[#09090B]">
                          {doc}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-3 font-mono text-[11px] shrink-0">
                      <span className="text-[#09090B]">{rule.timeline}</span>
                      <a
                        href={rule.ruleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 underline text-[#52525B] hover:text-[#09090B]"
                      >
                        {rule.ruleLabel}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
