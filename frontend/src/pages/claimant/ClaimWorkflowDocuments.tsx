import { useState, type FormEvent } from "react";
import { api } from "../../api/client";
import { DocumentActions } from "../../components/DocumentPreviewModal";
import { ErrorBanner } from "../../components/ErrorBanner";
import { useI18n } from "../../i18n";
import type { WorkflowDetail, WorkflowDocument } from "../../types";

const PROOF_TYPES = ["CLAIM_FORM", "BRANCH_RECEIPT", "NOC_INDEMNITY", "SETTLEMENT_PROOF", "OTHER_CLAIM_PROOF"];

export function ClaimWorkflowDocuments({ detail, onChange }: { detail: WorkflowDetail; onChange: () => Promise<void> }) {
  const { t, label } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(action: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await action();
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("workflowDocs.updateError"));
    } finally {
      setBusy(false);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || file.size === 0 || file.size > 10 * 1024 * 1024) {
      setError(t("workflowDocs.fileSizeError"));
      return;
    }
    void save(async () => {
      await api.uploadClaimProof(detail.workflow_id, data);
      form.reset();
    });
  }

  function renderFiles(files: WorkflowDocument[], empty: string) {
    if (!files.length) return <p className="text-xs text-zinc-600">{empty}</p>;
    return (
      <ul className="divide-y divide-zinc-200">
        {files.map((file) => (
          <li key={file.document_id} className="space-y-1 py-2 text-xs">
            <p className="break-all font-medium">{file.filename}</p>
            <p className="text-zinc-600">
              {label(file.document_type)}
              {file.uploader_name && ` · ${t("common.uploadedBy", { name: file.uploader_name })}`}
            </p>
            <div className="flex flex-wrap gap-1">
              <DocumentActions file={{ ...file, owner_name: detail.owner_name, released_at: detail.released_at }} />
              {file.can_delete && (
                <button type="button" className="btn-ghost px-2 py-1 text-xs text-red-700" disabled={busy}
                  onClick={() => {
                    if (window.confirm(t("workflowDocs.confirmDelete", { filename: file.filename || "" }))) {
                      void save(() => api.deleteClaimProof(detail.workflow_id, file.document_id));
                    }
                  }}>{t("common.delete")}</button>
              )}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <section className="card-ledger space-y-3 p-4">
        <h2 className="font-semibold">{t("workflowDocs.releasedHeading", { count: detail.documents.length })}</h2>
        <div className="border border-emerald-200 bg-emerald-50 p-3">
          <h3 className="text-sm font-semibold">{t("workflowDocs.fromOwnerVault", { owner: detail.owner_name })}</h3>
          <p className="mb-2 text-xs text-emerald-900">{t("workflowDocs.unlockedNote")}</p>
          {renderFiles(detail.documents.filter((file) => file.source_kind === "OWNER_VAULT"), t("workflowDocs.noVaultDocs"))}
        </div>
        <div>
          <h3 className="text-sm font-semibold">{t("workflowDocs.releaseCertificate")}</h3>
          {renderFiles(detail.documents.filter((file) => file.source_kind === "RELEASE_CERTIFICATE"), t("workflowDocs.noReleaseCert"))}
        </div>
      </section>
      <section className="card-ledger space-y-3 p-4">
        <h2 className="font-semibold">{t("workflowDocs.claimantProofs")}</h2>
        <ErrorBanner message={error} onDismiss={() => setError(null)} />
        {renderFiles(detail.claimant_documents, t("workflowDocs.noProofs"))}
        {detail.can_upload_documents && (
          <form className="space-y-2 border-t border-zinc-200 pt-3" onSubmit={upload}>
            <label className="block text-xs">{t("workflowDocs.proofType")}
              <select name="document_type" className="input-ledger mt-1">
                {PROOF_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
              </select>
            </label>
            <label className="block text-xs">{t("workflowDocs.fileLabel")}
              <input name="file" className="input-ledger mt-1" type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" required />
            </label>
            <button type="submit" disabled={busy} className="btn-primary text-xs">
              {busy ? t("common.working") : t("workflowDocs.uploadProof")}
            </button>
          </form>
        )}
      </section>
    </>
  );
}
