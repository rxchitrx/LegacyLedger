import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckSquare, Download, ExternalLink, Lock, Square } from "lucide-react";
import { api, downloadDocument } from "../../api/client";
import { ErrorBanner } from "../../components/ErrorBanner";
import { StatusBadge } from "../../components/StatusBadge";
import { StepBar } from "../../components/StepBar";
import { humanLabel } from "../../utils/labels";
import type { ChecklistItem, WorkflowDetail } from "../../types";

const WORKFLOW_STEPS = [
  { label: "Unlocked", hint: "Released to you" },
  { label: "Checklist", hint: "Gather forms & docs" },
  { label: "Submitted", hint: "Filed at branch / portal" },
  { label: "Settled", hint: "Funds or units transferred" },
];

function getWorkflowStep(status: string): number {
  if (status === "SETTLED") return 3;
  if (status === "SUBMITTED_TO_INSTITUTION") return 2;
  if (status === "IN_PROGRESS") return 1;
  return 1;
}

const TRANSITION_LABELS: Record<string, string> = {
  IN_PROGRESS: "Start claim",
  SUBMITTED_TO_INSTITUTION: "Mark as submitted",
  SETTLED: "Mark as settled",
  DISPUTED: "Pause — bank or family issue",
  RESUMED: "Resume claim",
  WITHDRAWN: "Close claim",
};

const OFFICIAL_FORMS: Record<string, { label: string; url: string }> = {
  BANK_ACCOUNT: {
    label: "Claim Form (PDF)",
    url: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
  },
  FIXED_DEPOSIT: {
    label: "Claim Form (PDF)",
    url: "https://www.hdfc.bank.in/tamil/content/dam/hdfcbankpws/in/en/personal-banking/discover-products/nri-banking/forms-centre/nominee-based-deceased-claim-settlement.pdf",
  },
  INSURANCE: {
    label: "Claim Form A (PDF)",
    url: "https://www.licindia.in/documents/d/guest/3783",
  },
  MUTUAL_FUND: {
    label: "AMFI Form-3 (PDF)",
    url: "https://www.amfiindia.com/uploads/FORM_3_Transmission_Request_Form_R_e7d0c07fb9.pdf",
  },
  DEMAT_EQUITY: {
    label: "SEBI Framework (PDF)",
    url: "https://www.sebi.gov.in/sebi_data/attachdocs/mar-2026/1773316942480.pdf",
  },
  PPF_EPF: {
    label: "PPF Form-11 (PDF)",
    url: "https://www.nsiindia.gov.in/writereaddata/FileUploads/FORM%2011.pdf",
  },
};

export function ClaimantWorkflowPage() {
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

  const loadWorkflow = async () => {
    if (!numericId) return;
    try {
      const res = await api.getWorkflowDetail(numericId);
      setDetail(res);
      setSelectedStatus((current) =>
        res.allowed_transitions.includes(current) ? current : res.allowed_transitions[0] ?? ""
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load claim");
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
      setError(err instanceof Error ? err.message : "Failed to update checklist item");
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
      setNotice("Claim stage updated.");
      await loadWorkflow();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update claim stage");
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
      setNotice("Saved note to this claim.");
      await loadWorkflow();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleDownload = async (documentId: number, filename: string) => {
    setError(null);
    try {
      await downloadDocument(documentId, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Document download failed");
    }
  };

  if (loading) {
    return <div className="font-mono text-xs text-[#71717A]">LOADING CLAIM...</div>;
  }

  const officialForm = detail ? OFFICIAL_FORMS[detail.asset_type] : undefined;

  return (
    <div>
      <Link
        to="/claimant/assets"
        className="inline-flex items-center gap-1.5 font-mono text-xs text-[#71717A] hover:text-[#09090B] mb-4"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        BACK TO MY CLAIMS
      </Link>

      <ErrorBanner message={error} onDismiss={() => setError(null)} />

      {notice && (
        <div className="mb-6 border border-[#09090B] bg-[#F8F8F9] px-4 py-3 font-mono text-xs">
          {notice}
        </div>
      )}

      {!detail ? (
        <div className="card-ledger p-8 text-center text-sm text-[#71717A]">
          Claim unavailable or access denied.
        </div>
      ) : (
        <>
          <StepBar
            steps={WORKFLOW_STEPS}
            currentStep={getWorkflowStep(detail.status)}
            failed={["DISPUTED", "WITHDRAWN", "LAPSED"].includes(detail.status)}
          />

          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-4 mb-6">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
                CLAIM CHECKLIST
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-semibold tracking-tight">
                  {detail.institution_name} — {humanLabel(detail.asset_type)}
                </h1>
                <StatusBadge status={detail.status} />
              </div>
              <div className="mt-1 font-mono text-xs text-[#71717A] tabular-nums">
                {detail.account_mask}
                {detail.claim_route && ` · ${humanLabel(detail.claim_route)}`}
              </div>
            </div>

            {officialForm && (
              <a
                href={officialForm.url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                {officialForm.label}
              </a>
            )}
          </div>

          <section className="card-ledger p-4 mb-6 space-y-3 text-sm">
            {detail.status === "SUBMITTED_TO_INSTITUTION" ? (
              <p>
                <strong>Waiting on {detail.institution_name}.</strong> Once they transfer the funds or units, mark this claim as settled below.
              </p>
            ) : detail.status === "DISPUTED" ? (
              <p>
                <strong>Claim paused.</strong>{" "}
                {detail.dispute_note && <span>Reason: {detail.dispute_note}. </span>}
                Resume below whenever the issue is resolved.
              </p>
            ) : detail.status === "LAPSED" ? (
              <p>
                <strong>Claim closed.</strong> {detail.lapse_reason}
              </p>
            ) : detail.allowed_transitions.length === 0 ? (
              <p>This claim is complete and kept as read-only history.</p>
            ) : detail.next_item ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  <strong>Next step:</strong> {detail.next_item.title}
                </p>
                {detail.next_item.source_url && (
                  <a
                    href={detail.next_item.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs underline text-[#52525B] hover:text-[#09090B]"
                  >
                    Official circular
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            ) : (
              <p>
                All required items are ready. Submit your packet to <strong>{detail.institution_name}</strong> and update the stage below.
              </p>
            )}

            {detail.resolution_note && (
              <p className="text-xs text-[#52525B]">Last resolution: {detail.resolution_note}</p>
            )}

            {detail.allowed_transitions.length > 0 && (
              <div className="space-y-2 pt-1">
                <form onSubmit={handleStatusUpdate} className="flex flex-wrap items-end gap-2">
                  <label className="text-xs text-[#52525B]">
                    Update stage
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
                          {TRANSITION_LABELS[status] || humanLabel(status)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {(selectedStatus === "DISPUTED" || selectedStatus === "RESUMED") && (
                    <label className="text-xs text-[#52525B] flex-1 min-w-[220px]">
                      {selectedStatus === "DISPUTED"
                        ? "What is blocking the claim?"
                        : "How was the issue resolved?"}
                      <input
                        required
                        minLength={3}
                        maxLength={500}
                        value={statusNote}
                        onChange={(e) => setStatusNote(e.target.value)}
                        placeholder={
                          selectedStatus === "DISPUTED"
                            ? "e.g., Bank requested a witness signature"
                            : "e.g., Submitted updated form"
                        }
                        className="input-ledger mt-1 text-xs"
                      />
                    </label>
                  )}
                  <button type="submit" disabled={updatingStatus} className="btn-primary text-xs">
                    {updatingStatus ? "Saving…" : "Update"}
                  </button>
                </form>

                {selectedStatus === "DISPUTED" && (
                  <p className="text-[11px] text-[#71717A]">
                    Pauses this claim and records what is blocking it (for example, a bank rejection or family objection). You can resume anytime.
                  </p>
                )}
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Claim Checklist */}
            <div className="card-ledger lg:col-span-2 overflow-hidden">
              <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] flex items-center justify-between">
                <span className="font-mono text-xs uppercase tracking-wider font-semibold">
                  Claim Checklist
                </span>
                <span className="font-mono text-[11px] text-[#71717A]">
                  {detail.checklist.filter((c) => c.status === "COMPLETED" || c.status === "WAIVED").length}/
                  {detail.checklist.length} done
                </span>
              </div>

              {detail.checklist.length === 0 ? (
                <div className="p-6 text-sm text-[#71717A]">No checklist items found.</div>
              ) : (
                <ul className="divide-y divide-[#E4E4E7]">
                  {detail.checklist.map((item) => {
                    const isWaived = item.status === "WAIVED";
                    const isDone = item.status === "COMPLETED";
                    return (
                      <li
                        key={item.item_id}
                        className="p-4 flex items-start justify-between gap-4 hover:bg-[#F8F8F9]/60"
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            disabled={isWaived || !detail.can_edit_checklist}
                            aria-label={`${isDone ? "Reopen" : "Complete"} ${item.title}`}
                            onClick={() => handleToggleItem(item)}
                            className="mt-0.5 text-[#09090B] disabled:opacity-40 disabled:cursor-not-allowed"
                            title={
                              isWaived
                                ? "Automatically skipped for your claim route"
                                : !detail.can_edit_checklist
                                ? `Checklist is locked while claim is ${humanLabel(detail.status)}`
                                : "Toggle completion"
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
                              {item.title}
                            </div>
                            {isWaived ? (
                              <p className="mt-0.5 text-xs text-[#71717A]">
                                Not needed for your claim route — automatically skipped.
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
                                Official circular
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

            {/* Right column: Documents + Branch Notes + Activity */}
            <div className="space-y-6">
              <div className="card-ledger overflow-hidden">
                <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
                  Released Documents ({detail.documents.length})
                </div>
                {detail.documents.length === 0 ? (
                  <div className="p-4 text-xs text-[#71717A]">
                    No documents linked to this account.
                  </div>
                ) : (
                  <ul className="divide-y divide-[#E4E4E7]">
                    {detail.documents.map((doc) => (
                      <li
                        key={doc.document_id}
                        className="px-4 py-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{doc.filename}</div>
                          <div className="font-mono text-[10px] text-[#71717A]">
                            {humanLabel(doc.document_type)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc.document_id, doc.filename)}
                          className="btn-secondary py-1 px-2.5 shrink-0"
                          title="Download document"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card-ledger p-4 space-y-3">
                <div>
                  <div className="font-mono text-xs uppercase tracking-wider font-semibold">
                    Branch Notes &amp; Discrepancies
                  </div>
                  <p className="mt-1 text-[11px] text-[#71717A]">
                    Log bank visit updates or wrong account details. The owner's original record stays unchanged.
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
                      placeholder="e.g., Branch moved to Indiranagar, or folio number mismatch..."
                      className="input-ledger text-xs"
                    />
                    <button
                      type="submit"
                      disabled={submittingNote}
                      className="btn-secondary w-full text-xs"
                    >
                      {submittingNote ? "Saving…" : "Save Note"}
                    </button>
                  </form>
                )}
              </div>

              {detail.recent_activity && detail.recent_activity.length > 0 && (
                <div className="card-ledger overflow-hidden">
                  <div className="px-4 py-3 bg-[#F8F8F9] border-b border-[#E4E4E7] font-mono text-xs uppercase tracking-wider font-semibold">
                    Claim Activity ({detail.recent_activity.length})
                  </div>
                  <ul className="divide-y divide-[#E4E4E7]">
                    {detail.recent_activity.map((ev) => (
                      <li key={ev.event_id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#09090B]">{humanLabel(ev.action)}</span>
                        <span className="font-mono text-[10px] text-[#71717A] tabular-nums shrink-0">
                          {new Date(ev.occurred_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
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
