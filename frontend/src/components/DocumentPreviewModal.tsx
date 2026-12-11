import { useEffect, useId, useRef, useState } from "react";
import { downloadDocument, fetchDocument } from "../api/client";
import { useI18n } from "../i18n";
import type { PreviewDocument } from "../types";

type Preview =
  | { kind: "loading" | "unsupported" }
  | { kind: "pdf" | "image" | "text" | "error"; value: string };

export function releaseDate(date: string | null | undefined, locale?: string, unavailable = "Date unavailable") {
  return date ? new Date(date).toLocaleDateString(locale, {
    year: "numeric", month: "short", day: "numeric",
  }) : unavailable;
}

export function DocumentPreviewModal({ file, onClose }: { file: PreviewDocument; onClose: () => void }) {
  const { t, label, formatDate } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [preview, setPreview] = useState<Preview>({ kind: "loading" });
  const [downloadError, setDownloadError] = useState("");
  const filename = file.filename || t("common.documentNumber", { id: file.document_id });

  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setPreview({ kind: "loading" });
    async function load() {
      try {
        const response = await fetchDocument(file.document_id, true, controller.signal, file.version_id);
        const blob = await response.blob();
        const mime = blob.type.split(";")[0];
        if (mime === "text/plain") {
          const value = await blob.text();
          if (!controller.signal.aborted) setPreview({ kind: "text", value });
          return;
        }
        if (controller.signal.aborted) return;
        if (mime === "application/pdf" || ["image/png", "image/jpeg"].includes(mime)) {
          url = URL.createObjectURL(blob);
          setPreview({ kind: mime === "application/pdf" ? "pdf" : "image", value: url });
        } else {
          setPreview({ kind: "unsupported" });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setPreview({ kind: "error", value: error instanceof Error ? error.message : t("preview.loadError") });
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.document_id, file.version_id, t]);

  const download = async () => {
    setDownloadError("");
    try {
      await downloadDocument(file.document_id, filename, file.version_id);
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : t("preview.downloadError"));
    }
  };

  return (
    <dialog ref={dialog} aria-labelledby={heading} className="ledger-dialog"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-200 p-4">
        <div className="min-w-0 space-y-1">
          <h2 id={heading} className="break-all text-lg font-semibold">{filename}</h2>
          <p className="text-sm text-zinc-600">
            {label(file.document_type)}
            {file.source_kind && ` · ${label(file.source_kind)}`}
            {file.owner_name && ` · ${t("common.fromOwner", { owner: file.owner_name })}`}
            {file.released_at && ` · ${t("common.releasedOn", { date: formatDate(file.released_at) })}`}
          </p>
          {file.uploader_name && <p className="text-xs text-zinc-600">{t("common.uploadedBy", { name: file.uploader_name })}</p>}
        </div>
        <div className="flex gap-2">
          <button className="btn-secondary" type="button" onClick={download}>{t("common.download")}</button>
          <button className="btn-ghost" type="button" autoFocus onClick={onClose}>{t("common.close")}</button>
        </div>
      </header>
      {downloadError && <p role="alert" className="px-4 py-2 text-sm text-red-700">{downloadError}</p>}
      <div className="bg-zinc-50 p-4">
        {preview.kind === "loading" && <p role="status">{t("preview.loading")}</p>}
        {preview.kind === "pdf" && <iframe title={filename} src={preview.value} className="h-[65vh] w-full border-0" />}
        {preview.kind === "image" && <img src={preview.value} alt={filename} className="mx-auto max-h-[65vh] max-w-full object-contain" />}
        {preview.kind === "text" && <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap break-words text-sm">{preview.value}</pre>}
        {preview.kind === "unsupported" && <p>{t("preview.unsupported")}</p>}
        {preview.kind === "error" && <p role="alert">{preview.value}</p>}
      </div>
    </dialog>
  );
}

export function DocumentActions({ file, previewLabel }: { file: PreviewDocument; previewLabel?: string }) {
  const { t } = useI18n();
  const [showPreview, setShowPreview] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);

  async function download() {
    setDownloading(true);
    setError("");
    try {
      await downloadDocument(file.document_id, file.filename || undefined, file.version_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("preview.downloadError"));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-1">
        <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={() => setShowPreview(true)}>
          {previewLabel || t("common.preview")}
        </button>
        <button type="button" className="btn-ghost px-2 py-1 text-xs" disabled={downloading} onClick={download}>
          {t("common.download")}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {showPreview && <DocumentPreviewModal file={file} onClose={() => setShowPreview(false)} />}
    </div>
  );
}
