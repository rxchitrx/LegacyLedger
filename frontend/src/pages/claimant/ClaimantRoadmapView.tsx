import { AssetProvenance, AssetReleasedDocuments } from "./ClaimantDocumentsPage";
import { Link } from "react-router-dom";
import { ArrowRight, Download, ExternalLink } from "lucide-react";
import { StatusBadge } from "../../components/StatusBadge";
import { useI18n } from "../../i18n";
import type { TranslationKey } from "../../i18n/translations/en";
import type { ClaimantAssetRow } from "../../types";

interface Props {
  rows: ClaimantAssetRow[];
}

interface PlaybookRule {
  phase: 1 | 2 | 3 | 4;
  visitKey: TranslationKey;
  docsByRoute: Record<string, TranslationKey[]>;
  timelineKey: TranslationKey;
  formLabelKey: TranslationKey;
  formUrl: string;
  ruleLabelKey: TranslationKey;
  ruleUrl: string;
}

const ASSET_PLAYBOOK: Record<string, PlaybookRule> = {
  BANK_ACCOUNT: {
    phase: 1,
    visitKey: "roadmap.visitBank",
    docsByRoute: {
      NOMINEE: ["roadmap.docClaimFormA", "roadmap.docDeathCert", "roadmap.docNomineeKyc"],
      JOINT_HOLDER: ["roadmap.docSurvivorshipForm", "roadmap.docDeathCert", "roadmap.docSurvivorKyc"],
      LEGAL_HEIR: ["roadmap.docClaimFormB", "roadmap.docDeathCert", "roadmap.docPanAadhaar", "roadmap.docIndemnity15L"],
    },
    timelineKey: "roadmap.timeline15",
    formLabelKey: "roadmap.formBank",
    formUrl: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
    ruleLabelKey: "roadmap.ruleRbi",
    ruleUrl: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12901",
  },
  FIXED_DEPOSIT: {
    phase: 1,
    visitKey: "roadmap.visitBank",
    docsByRoute: {
      NOMINEE: ["roadmap.docClaimFormA", "roadmap.docFdReceipt", "roadmap.docDeathCert", "roadmap.docNomineeKyc"],
      JOINT_HOLDER: ["roadmap.docSurvivorshipForm", "roadmap.docFdReceipt", "roadmap.docDeathCert"],
      LEGAL_HEIR: ["roadmap.docClaimFormB", "roadmap.docFdReceipt", "roadmap.docDeathCert", "roadmap.docIndemnity15LShort"],
    },
    timelineKey: "roadmap.timeline15",
    formLabelKey: "roadmap.formBank",
    formUrl: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
    ruleLabelKey: "roadmap.ruleRbi",
    ruleUrl: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12901",
  },
  INSURANCE: {
    phase: 2,
    visitKey: "roadmap.visitInsurer",
    docsByRoute: {
      NOMINEE: ["roadmap.docForm3783", "roadmap.docPolicyBond", "roadmap.docDeathCert", "roadmap.docKycCheque"],
      LEGAL_HEIR: ["roadmap.docForm3783", "roadmap.docPolicyBond", "roadmap.docDeathCert", "roadmap.docTitleEvidence"],
    },
    timelineKey: "roadmap.timeline15to45",
    formLabelKey: "roadmap.formInsurance",
    formUrl: "https://www.licindia.in/documents/d/guest/3783",
    ruleLabelKey: "roadmap.ruleLicIrdai",
    ruleUrl: "https://licindia.in/claims-settlement-requirements",
  },
  MUTUAL_FUND: {
    phase: 2,
    visitKey: "roadmap.visitMf",
    docsByRoute: {
      NOMINEE: ["roadmap.docMfForm3Qtf", "roadmap.docDeathCert", "roadmap.docPanKyc", "roadmap.docBankAttestation"],
      JOINT_HOLDER: ["roadmap.docMfForm12", "roadmap.docDeathCert", "roadmap.docSurvivorPanKyc"],
      LEGAL_HEIR: ["roadmap.docMfForm3", "roadmap.docDeathCert", "roadmap.docPanKyc", "roadmap.docIndemnity5L"],
    },
    timelineKey: "roadmap.timeline21",
    formLabelKey: "roadmap.formMf",
    formUrl: "https://www.amfiindia.com/uploads/FORM_3_Transmission_Request_Form_R_e7d0c07fb9.pdf",
    ruleLabelKey: "roadmap.ruleAmfi",
    ruleUrl: "https://www.amfiindia.com/investor/become-mf-distributor?zoneName=downloadVariousForms",
  },
  DEMAT_EQUITY: {
    phase: 3,
    visitKey: "roadmap.visitDemat",
    docsByRoute: {
      NOMINEE: ["roadmap.docTrf", "roadmap.docCml", "roadmap.docDeathCert", "roadmap.docPanKyc"],
      JOINT_HOLDER: ["roadmap.docJointTrf", "roadmap.docDeathCert", "roadmap.docSurvivorCml"],
      LEGAL_HEIR: ["roadmap.docTrfShort", "roadmap.docCml", "roadmap.docDeathCert", "roadmap.docIndemnity15LShort"],
    },
    timelineKey: "roadmap.timeline21",
    formLabelKey: "roadmap.formDemat",
    formUrl: "https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf",
    ruleLabelKey: "roadmap.ruleSebi",
    ruleUrl: "https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf",
  },
  PPF_EPF: {
    phase: 4,
    visitKey: "roadmap.visitPpfEpf",
    docsByRoute: {
      NOMINEE: ["roadmap.docPpfNominee", "roadmap.docEpfForms", "roadmap.docDeathCert", "roadmap.docKycCheque"],
      LEGAL_HEIR: ["roadmap.docPpfHeir", "roadmap.docEpfForms", "roadmap.docLegalHeirCert"],
    },
    timelineKey: "roadmap.timeline7to30",
    formLabelKey: "roadmap.formPpf",
    formUrl: "https://www.nsiindia.gov.in/writereaddata/FileUploads/FORM%2011.pdf",
    ruleLabelKey: "roadmap.ruleEpfo",
    ruleUrl: "https://pmvbry.epfindia.gov.in/wp-content/uploads/2025/11/EDLI_Manual.pdf",
  },
};

const PHASE_KEYS: Record<1 | 2 | 3 | 4, TranslationKey> = {
  1: "roadmap.phase1",
  2: "roadmap.phase2",
  3: "roadmap.phase3",
  4: "roadmap.phase4",
};

export function ClaimantRoadmapView({ rows }: Props) {
  const { t, label } = useI18n();
  const hasDemat = rows.some((r) => r.asset_type === "DEMAT_EQUITY");
  const recommendedCopies = Math.max(4, rows.length + 2);

  const phases = ([1, 2, 3, 4] as const)
    .map((phaseNum) => ({
      phaseNum,
      title: t(PHASE_KEYS[phaseNum]),
      items: rows.filter((r) => (ASSET_PLAYBOOK[r.asset_type]?.phase ?? 4) === phaseNum),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <div className="space-y-6">
      <div className="card-ledger px-4 py-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#09090B] mr-1">
          {t("roadmap.bringEverywhere")}
        </span>
        <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#09090B]">
          {t("roadmap.deathCertCopies", { count: recommendedCopies })}
        </span>
        <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#09090B]">{t("roadmap.panAadhaar")}</span>
        <span className="px-2 py-0.5 bg-[#F4F4F5] text-[#09090B]">{t("roadmap.cancelledCheque")}</span>
        {hasDemat && (
          <span className="px-2 py-0.5 border border-[#09090B] text-[#09090B]">
            {t("roadmap.dematCml")}
          </span>
        )}
      </div>

      {phases.map((group, idx) => (
        <section key={group.phaseNum} className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#09090B]">
              <span className="font-mono text-xs text-[#71717A] mr-2">{t("roadmap.stepPrefix", { step: idx + 1 })}</span>
              {group.title}
            </h2>
          </div>

          <div className="space-y-3">
            {group.items.map((row) => {
              const rule = ASSET_PLAYBOOK[row.asset_type] || ASSET_PLAYBOOK.BANK_ACCOUNT;
              const routeKey = row.claim_route === "STATUTORY_NOMINEE" ? "NOMINEE" : row.claim_route || "NOMINEE";
              const docKeys = rule.docsByRoute[routeKey] || Object.values(rule.docsByRoute)[0];
              const resolved = row.resolved_items ?? 0;
              const total = row.total_items ?? 0;

              return (
                <div key={row.workflow_id} className="card-ledger p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#09090B]">{row.institution_name}</span>
                      <span className="font-mono text-[11px] text-[#71717A]">{row.account_mask}</span>
                      <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[#F4F4F5] text-[#52525B]">
                        {label(row.asset_type)}
                      </span>
                      <StatusBadge status={row.workflow_status} />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={rule.formUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-secondary py-1 px-2.5 text-xs"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {t(rule.formLabelKey)}
                      </a>
                      <Link
                        to={`/claimant/workflows/${row.workflow_id}`}
                        className="btn-primary py-1 px-3 text-xs"
                      >
                        {t("roadmap.openProgress", { resolved, total })}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>

                  <AssetProvenance asset={row} />
                  <AssetReleasedDocuments asset={row} />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52525B] pt-2 border-t border-[#E4E4E7]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-[#09090B]">{t(rule.visitKey)}</span>
                      <span className="text-[#D4D4D8]">·</span>
                      {docKeys.map((docKey) => (
                        <span key={docKey} className="px-2 py-0.5 bg-[#FAFAFA] border border-[#E4E4E7] text-[11px] text-[#09090B]">
                          {t(docKey)}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-3 font-mono text-[11px] shrink-0">
                      <span className="text-[#09090B]">{t(rule.timelineKey)}</span>
                      <a
                        href={rule.ruleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 underline text-[#52525B] hover:text-[#09090B]"
                      >
                        {t(rule.ruleLabelKey)}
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
