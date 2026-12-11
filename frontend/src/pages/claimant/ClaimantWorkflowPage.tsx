import { AssetMetadataDetails } from "../../components/AssetDetails";
import { BranchClaimPacket, ClaimThresholdHint, OwnershipAndNominations } from "./BranchClaimPacket";
import { ClaimWalkthroughCard } from "./ClaimWalkthroughCard";
import { ClaimWorkflowDocuments } from "./ClaimWorkflowDocuments";
import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckSquare, Download, ExternalLink, Lock, Square } from "lucide-react";
import { api } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { useI18n } from "../../i18n";
import type { TranslationKey } from "../../i18n/translations/en";
import type { ChecklistItem, WorkflowDetail } from "../../types";

function getWorkflowStep(status: string): number {
  if (status === "SETTLED") return 3;
  if (status === "SUBMITTED_TO_INSTITUTION") return 2;
  if (status === "IN_PROGRESS") return 1;
  return 1;
}

const TRANSITION_KEYS: Record<string, TranslationKey> = {
  IN_PROGRESS: "workflow.transStart",
  SUBMITTED_TO_INSTITUTION: "workflow.transSubmitted",
  SETTLED: "workflow.transSettled",
  DISPUTED: "workflow.transDisputed",
  RESUMED: "workflow.transResumed",
  WITHDRAWN: "workflow.transWithdrawn",
};

const OFFICIAL_FORMS: Record<string, { labelKey: TranslationKey; url: string }> = {
  BANK_ACCOUNT: {
    labelKey: "roadmap.formBank",
    url: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
  },
  FIXED_DEPOSIT: {
    labelKey: "roadmap.formBank",
    url: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
  },
  INSURANCE: {
    labelKey: "roadmap.formInsurance",
    url: "https://www.licindia.in/documents/d/guest/3783",
  },
  MUTUAL_FUND: {
    labelKey: "roadmap.formMf",
    url: "https://www.amfiindia.com/uploads/FORM_3_Transmission_Request_Form_R_e7d0c07fb9.pdf",
  },
  DEMAT_EQUITY: {
    labelKey: "roadmap.formDemat",
    url: "https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf",
  },
  PPF_EPF: {
    labelKey: "roadmap.formPpf",
    url: "https://www.nsiindia.gov.in/writereaddata/FileUploads/FORM%2011.pdf",
  },
};

export function ClaimantWorkflowPage() {
  const { t, label, checklistTitle, formatDate, formatTime } = useI18n();
  const { workflowId } = useParams<{ workflowId: string }>();
  const numericId = Number(workflowId);

  const [detail, setDetail] = useState<WorkflowDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedStatus, setSelectedStatus] = useState<string>("");
  const [statusNote, setStatusNote] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const [proposedNote, setProposedNote] = useState<string>("");
  const [submittingNote, setSubmittingNote] = useState(false);

  const workflowSteps = [
    { label: t("workflow.step1Label"), hint: t("workflow.step1Hint") },
    { label: t("workflow.step2Label"), hint: t("workflow.step2Hint") },
    { label: t("workflow.step3Label"), hint: t("workflow.step3Hint") },
    { label: t("workflow.step4Label"), hint: t("workflow.step4Hint") },
  ];

  const loadWorkflow = async () => {
    if (!numericId) {
      setDetail(null);
      setLoading(false);
      return;
    }
    try {
      const res = await api.getWorkflowDetail(numericId);
      setDetail(res);
      setSelectedStatus((current) =>
        res.allowed_transitions.includes(current) ? current : res.allowed_transitions[0] ?? ""
      );
    } catch (err) {
      setDetail(null);
      setError(err instanceof Error ? err.message : t("workflow.loadError"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkflow();
  }, [numericId]);

  const handleToggleItem = async (item: ChecklistItem) => {
    if (item.status === "WAIVED" || !detail?.can_edit_checklist) return;
    setError(null);
    setNotice(null);
    const nextStatus = item.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    try {
      await api.updateChecklistItem(numericId, item.item_id, nextStatus);
      await loadWorkflow();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("workflow.checklistError"));
    }
  };

  const handleStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setUpdatingStatus(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateWorkflowStatus(numericId, selectedStatus, statusNote.trim() || undefined);
      setStatusNote("");
      setNotice(t("workflow.stageUpdated"));
      await loadWorkflow();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("workflow.stageUpdateError"));
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleAppendCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingNote(true);
    setError(null);
    setNotice(null);
    try {
      await api.appendCorrection(numericId, proposedNote.trim());
      setProposedNote("");
      setNotice(t("workflow.noteSaved"));
      await loadWorkflow();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("workflow.noteError"));
    } finally {
      setSubmittingNote(false);
    }
  };

  if (loading) {
    return <div className="font-mono text-xs text-[#71717A]">{t("workflow.loading")}</div>;
  }

  const officialForm = detail ? OFFICIAL_FORMS[detail.asset_type] : undefined;

  return (
    <div>
      <Link
        to="/claimant/assets"
        className="inline-flex items-center gap-1.5 font-mono text-xs text-[#71717A] hover:text-[#09090B] mb-4"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {t("workflow.backToClaims")}
      </Link>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      {!detail ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          {t("workflow.unavailable")}
        </div>
      ) : (
        <>
          <StepBar
            steps={workflowSteps}
            currentStep={getWorkflowStep(detail.status)}
            failed={["DISPUTED", "WITHDRAWN", "LAPSED"].includes(detail.status)}
          />

          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-4 mb-6">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
                {t("workflow.kicker")}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-semibold tracking-tight">
                  {detail.institution_name} — {label(detail.asset_type)}
                </h1>
                <StatusBadge status={detail.status} />
              </div>
              <div className="mt-1 font-mono text-xs text-[#71717A] tabular-nums">
                {detail.account_mask}
                {detail.claim_route && ` · ${label(detail.claim_route)}`}
              </div>
              <p className="mt-2 text-sm text-zinc-600">
                {t("common.fromOwner", { owner: detail.owner_name })} · {t("common.releasedOn", { date: formatDate(detail.released_at) })}
              </p>
            </div>

            <button type="button" onClick={() => window.print()} className="btn-secondary text-xs">
              {t("workflow.printPacket")}
            </button>
            {officialForm && (
              <a
                href={officialForm.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                {t(officialForm.labelKey)}
              </a>
            )}
          </div>

          <ClaimWalkthroughCard key={detail.workflow_id} workflowId={detail.workflow_id} />
          <BranchClaimPacket detail={detail} />
          {(detail.branch_name || detail.value_band || detail.maturity_date || detail.claim_route === "LEGAL_HEIR") && (
            <section className="card-ledger mb-4 space-y-2 p-4">
              <h2 className="font-semibold">{t("workflow.assetDetails")}</h2>
              <AssetMetadataDetails asset={detail} />
              <ClaimThresholdHint detail={detail} />
            </section>
          )}
          {detail.handoff_note && (
            <section className="mb-4 border border-emerald-200 bg-emerald-50 p-4">
              <h2 className="font-semibold">{t("workflow.handoffInstructions")}</h2>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm">{detail.handoff_note}</p>
            </section>
          )}
          <section className="card-ledger mb-6 p-4">
            <h2 className="mb-2 font-semibold">{t("workflow.ownershipAndNominations")}</h2>
            <div className="grid gap-3 text-sm sm:grid-cols-2"><OwnershipAndNominations detail={detail} /></div>
          </section>

          <section className="card-ledger p-4 mb-6 space-y-3 text-sm">
            {detail.status === "SUBMITTED_TO_INSTITUTION" ? (
              <p>
                <strong>{t("workflow.waitingOn", { institution: detail.institution_name })}</strong>{" "}
                {t("workflow.waitingOnHint")}
              </p>
            ) : detail.status === "DISPUTED" ? (
              <p>
                <strong>{t("workflow.claimPaused")}</strong>{" "}
                {detail.dispute_note && <span>{t("workflow.reasonPrefix", { reason: detail.dispute_note })} </span>}
                {t("workflow.resumeHint")}
              </p>
            ) : detail.status === "LAPSED" ? (
              <p>
                <strong>{t("workflow.claimClosed")}</strong> {detail.lapse_reason}
              </p>
            ) : detail.allowed_transitions.length === 0 ? (
              <p>{t("workflow.readOnlyComplete")}</p>
            ) : detail.next_item ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  <strong>{t("workflow.nextStepLabel")}</strong> {checklistTitle(detail.next_item.title)}
                </p>
                {detail.next_item.source_url && (
                  <a
                    href={detail.next_item.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs underline text-[#52525B] hover:text-[#09090B]"
                  >
                    {t("workflow.officialCircular")}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            ) : (
              <p>{t("workflow.allRequiredReady", { institution: detail.institution_name })}</p>
            )}

            {detail.resolution_note && (
              <p className="text-xs text-[#52525B]">{t("workflow.lastResolution", { note: detail.resolution_note })}</p>
            )}

            {detail.allowed_transitions.length > 0 && (
              <div className="space-y-2 pt-1">
                <form onSubmit={handleStatusUpdate} className="flex flex-wrap items-end gap-2">
                  <label className="text-xs text-[#52525B]">
                    {t("workflow.updateStage")}
                    <select
                      value={selectedStatus}
                      onChange={(e) => {
                        setSelectedStatus(e.target.value);
                        setStatusNote("");
                      }}
                      className="input-ledger mt-1 text-xs"
                    >
                      {detail.allowed_transitions.map((status) => (
                        <option key={status} value={status}>
                          {TRANSITION_KEYS[status] ? t(TRANSITION_KEYS[status]) : label(status)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(selectedStatus === "DISPUTED" || selectedStatus === "RESUMED") && (
                    <label className="text-xs text-[#52525B] flex-1 min-w-[220px]">
                      {selectedStatus === "DISPUTED"
                        ? t("workflow.blockingPrompt")
                        : t("workflow.resolutionPrompt")}
                      <input
                        required
                        minLength={3}
                        maxLength={500}
                        value={statusNote}
                        onChange={(e) => setStatusNote(e.target.value)}
                        placeholder={
                          selectedStatus === "DISPUTED"
                            ? t("workflow.blockingPlaceholder")
                            : t("workflow.resolutionPlaceholder")
                        }
                        className="input-ledger mt-1 text-xs"
                      />
                    </label>
                  )}
                  <button type="submit" disabled={updatingStatus} className="btn-primary text-xs">
                    {updatingStatus ? t("common.saving") : t("common.update")}
                  </button>
                </form>

                {selectedStatus === "DISPUTED" && (
                  <p className="text-[11px] text-[#71717A]">
                    {t("workflow.disputeHelp")}
                  </p>
                )}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="card-ledger lg:col-span-2 overflow-hidden">
              <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center justify-between">
                <span className="font-mono text-xs uppercase tracking-wider font-semibold">
                  {t("workflow.checklistHeading")}
                </span>
                <span className="font-mono text-[11px] text-[#71717A]">
                  {t("workflow.doneCount", {
                    done: detail.checklist.filter((c) => c.status === "COMPLETED" || c.status === "WAIVED").length,
                    total: detail.checklist.length,
                  })}
                </span>
              </div>

              {detail.checklist.length === 0 ? (
                <div className="p-6 text-sm text-[#71717A]">{t("workflow.noChecklistItems")}</div>
              ) : (
                <ul className="divide-y divide-[#E4E4E7]">
                  {detail.checklist.map((item) => {
                    const isWaived = item.status === "WAIVED";
                    const isDone = item.status === "COMPLETED";
                    const translatedTitle = checklistTitle(item.title);
                    return (
                      <li
                        key={item.item_id}
                        className="p-4 flex items-start justify-between gap-4 hover:bg-[#F8F8F9]/60"
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            disabled={isWaived || !detail.can_edit_checklist}
                            aria-label={isDone
                              ? t("workflow.reopenItem", { title: translatedTitle })
                              : t("workflow.completeItem", { title: translatedTitle })}
                            onClick={() => handleToggleItem(item)}
                            className="mt-0.5 text-[#09090B] disabled:opacity-40 disabled:cursor-not-allowed"
                            title={
                              isWaived
                                ? t("workflow.waivedTitle")
                                : !detail.can_edit_checklist
                                ? t("workflow.lockedTitle", { status: label(detail.status) })
                                : t("workflow.toggleTitle")
                            }
                          >
                            {isWaived ? (
                              <Lock className="h-4 w-4 text-[#71717A]" />
                            ) : isDone ? (
                              <CheckSquare className="h-4 w-4" />
                            ) : (
                              <Square className="h-4 w-4 text-[#71717A]" />
                            )}
                          </button>

                          <div>
                            <div
                              className={`text-sm font-medium ${
                                isDone || isWaived ? "line-through text-[#71717A]" : "text-[#09090B]"
                              }`}
                            >
                              {translatedTitle}
                            </div>
                            {isWaived ? (
                              <p className="mt-0.5 text-xs text-[#71717A]">
                                {t("workflow.waivedNote")}
                              </p>
                            ) : (
                              item.description && (
                                <p className="mt-0.5 text-xs text-[#52525B] leading-relaxed">
                                  {item.description}
                                </p>
                              )
                            )}
                            {item.source_url && (
                              <a
                                href={item.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-1 inline-flex items-center gap-1 text-xs underline text-[#52525B] hover:text-[#09090B]"
                              >
                                {t("workflow.officialCircular")}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        <StatusBadge status={item.status} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="space-y-6">
              <ClaimWorkflowDocuments key={detail.workflow_id} detail={detail} onChange={loadWorkflow} />

              <div className="card-ledger p-4 space-y-3">
                <div>
                  <div className="font-mono text-xs uppercase tracking-wider font-semibold">
                    {t("workflow.branchNotesHeading")}
                  </div>
                  <p className="mt-1 text-[11px] text-[#71717A]">
                    {t("workflow.branchNotesHint")}
                  </p>
                </div>

                {detail.corrections.length > 0 && (
                  <ul className="divide-y divide-[#E4E4E7] border-t border-b border-[#E4E4E7]">
                    {detail.corrections.map((c) => (
                      <li key={c.correction_id} className="py-2.5">
                        <p className="text-xs text-[#09090B] leading-relaxed">{c.proposed_note}</p>
                      </li>
                    ))}
                  </ul>
                )}

                {detail.allowed_transitions.length > 0 && (
                  <form onSubmit={handleAppendCorrection} className="space-y-2.5">
                    <textarea
                      required
                      minLength={3}
                      rows={3}
                      value={proposedNote}
                      onChange={(e) => setProposedNote(e.target.value)}
                      placeholder={t("workflow.branchNotesPlaceholder")}
                      className="input-ledger text-xs"
                    />
                    <button
                      type="submit"
                      disabled={submittingNote}
                      className="btn-secondary w-full text-xs"
                    >
                      {submittingNote ? t("common.saving") : t("workflow.saveNote")}
                    </button>
                  </form>
                )}
              </div>

              {detail.recent_activity && detail.recent_activity.length > 0 && (
                <div className="card-ledger overflow-hidden">
                  <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
                    {t("workflow.activityHeading", { count: detail.recent_activity.length })}
                  </div>
                  <ul className="divide-y divide-[#E4E4E7]">
                    {detail.recent_activity.map((ev) => (
                      <li key={ev.event_id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#09090B]">{label(ev.action)}</span>
                        <span className="font-mono text-[10px] text-[#71717A] tabular-nums shrink-0">
                          {formatTime(ev.occurred_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
