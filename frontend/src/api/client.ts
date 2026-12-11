import type {
  AlertOutcome,
  AlertSettings,
  AssetMetadata,
  AuditLogResponse,
  AuthUser,
  ClaimantAssetRow,
  ClaimantDocument,
  Institution,
  Person,
  ClaimantEstateOption,
  ClaimantReleaseRequest,
  DocumentVersion,
  ExtractionCandidate,
  OwnerDocument,
  OwnerEstateResponse,
  OwnerReleaseAlert,
  QAResponse,
  QASource,
  ReleaseSummaryResponse,
  WorkflowDetail,
  WorkflowExplanation,
} from "../types";
import type { ResponseLanguage, WorkflowLanguage } from "../utils/languages";

export const OWNER_RELEASE_VETOED = "legacyledger:owner-release-vetoed";

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") || "/api";

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isFormData = init.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    ...(init.headers as Record<string, string>),
  };

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") {
        detail = body.detail;
      } else if (Array.isArray(body?.detail)) {
        detail = body.detail.map((d: { msg?: string }) => d.msg).filter(Boolean).join("; ");
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new ApiError(res.status, detail);
  }

  return res.json() as Promise<T>;
}

export async function fetchDocument(documentId: number, inline = false, signal?: AbortSignal, versionId?: string | null) {
  const params = new URLSearchParams();
  if (inline) params.set("inline", "true");
  if (versionId) params.set("version_id", versionId);
  const query = params.size ? `?${params}` : "";
  const res = await fetch(`${API_BASE_URL}/documents/${documentId}/download${query}`, {
    credentials: "include",
    signal,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, typeof body?.detail === "string" ? body.detail : "Could not open the file.");
  }
  return res;
}

export async function downloadDocument(documentId: number, fallbackFilename?: string, versionId?: string | null): Promise<void> {
  const res = await fetchDocument(documentId, false, undefined, versionId);
  const disposition = res.headers.get("Content-Disposition") || "";
  const match = disposition.match(/(?:^|;)\s*filename="([^"]*)"/i);
  const extended = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const filename = extended ? decodeURIComponent(extended[1]) : match?.[1] || fallbackFilename || `document_${documentId}`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  // Auth
  login: (username: string, password: string) =>
    request<{ status: string; user: AuthUser }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  me: () => request<AuthUser>("/auth/me"),
  logout: () => request<{ status: string }>("/auth/logout", { method: "POST" }),

  // Owner Estate
  getOwnerEstate: () => request<OwnerEstateResponse>("/owner/estate"),
  setupEstate: () => request<OwnerEstateResponse>("/owner/estate", { method: "POST" }),
  removeDesignation: (assetId: number, claimantId: number) =>
    request(`/owner/assets/${assetId}/designations/${claimantId}`, { method: "DELETE" }),
  createAsset: (payload: { institution_id: number; asset_type: string; raw_identifier: string; handoff_note?: string | null } & Partial<AssetMetadata>) =>
    request<{ asset_id: number }>("/owner/assets", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateAsset: (assetId: number, payload: { asset_type?: string; account_mask?: string; handoff_note?: string | null } & Partial<AssetMetadata>) =>
    request(`/owner/assets/${assetId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  addOwnership: (assetId: number, payload: { person_id: number; ownership_share: number }) =>
    request(`/owner/assets/${assetId}/ownership`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  addNomination: (
    assetId: number,
    payload: {
      nominee_person_id: number;
      appointee_person_id?: number | null;
      allocation_pct: number;
      is_minor: boolean;
    }
  ) =>
    request(`/owner/assets/${assetId}/nominations`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  addDesignation: (assetId: number, payload: { claimant_person_id: number; claim_route: string }) =>
    request(`/owner/assets/${assetId}/designations`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteAsset: (assetId: number) => request(`/owner/assets/${assetId}`, { method: "DELETE" }),
  removeNomination: (assetId: number, personId: number) =>
    request(`/owner/assets/${assetId}/nominations/${personId}`, { method: "DELETE" }),
  removeOwnership: (assetId: number, personId: number) =>
    request(`/owner/assets/${assetId}/ownership/${personId}`, { method: "DELETE" }),
  createInstitution: (name: string) =>
    request<Institution>("/owner/institutions", { method: "POST", body: JSON.stringify({ name }) }),
  createPerson: (payload: { display_name: string; create_claimant_account: boolean; username?: string; password?: string }) =>
    request<Person>("/owner/people", { method: "POST", body: JSON.stringify(payload) }),

  // Documents & Extractions
  setDocumentLink: (documentId: number, assetId: number, link: boolean) =>
    request(`/owner/documents/${documentId}/assets/${assetId}`, { method: link ? "POST" : "DELETE" }),
  dismissExtraction: (id: string) => request(`/owner/extractions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listOwnerDocuments: () => request<OwnerDocument[]>("/owner/documents"),
  uploadDocument: (formData: FormData) =>
    request<{
      document_id: number;
      version_id: string;
      extraction_id: string | null;
      engine: string;
      extracted_fields: unknown;
      detected_document_type: string;
      classification_confidence: number;
      consistency_warnings: string[];
    }>("/owner/documents", {
      method: "POST",
      body: formData,
    }),
  deleteOwnerDocument: (documentId: number) =>
    request<{ status: string; document_id: number }>(`/owner/documents/${documentId}`, {
      method: "DELETE",
    }),
  listExtractions: () => request<ExtractionCandidate[]>("/owner/extractions"),
  confirmExtraction: (
    extractionId: string,
    payload: { institution_id: number; asset_type: string; raw_identifier: string; handoff_note?: string | null } & Partial<AssetMetadata>
  ) =>
    request(`/owner/extractions/${extractionId}/confirm`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Release & Veto
  listDocumentVersions: (documentId: number) =>
    request<DocumentVersion[]>(`/owner/documents/${documentId}/versions`),
  uploadDocumentVersion: (documentId: number, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<DocumentVersion>(`/owner/documents/${documentId}/versions`, { method: "POST", body });
  },
  getAlertSettings: () => request<AlertSettings>("/owner/alert-settings"),
  saveAlertSettings: (payload: Pick<AlertSettings, "contact_email" | "contact_phone">) =>
    request<AlertSettings>("/owner/alert-settings", { method: "PATCH", body: JSON.stringify(payload) }),
  testSafetyAlert: () => request<{ results: AlertOutcome[] }>("/owner/alert-settings/test", { method: "POST" }),
  getOwnerReleaseAlerts: () => request<OwnerReleaseAlert[]>("/owner/release-alerts"),
  vetoReleaseRequest: async (requestId: number) => {
    const result = await request<{ status: string; request_id: number; estate_status: string }>(
      `/owner/release-requests/${requestId}/veto`,
      { method: "POST" }
    );
    window.dispatchEvent(new CustomEvent<number>(OWNER_RELEASE_VETOED, { detail: result.request_id }));
    return result;
  },
  reactivateEstate: async () => {
    const result = await request<{ status: string; estate_id: number; estate_status: string }>(
      "/owner/estate/reactivate",
      { method: "POST" }
    );
    window.dispatchEvent(new CustomEvent<number>(OWNER_RELEASE_VETOED, { detail: result.estate_id }));
    return result;
  },
  getClaimantEstates: () => request<ClaimantEstateOption[]>("/claimant/estates"),
  getClaimantReleaseRequests: () => request<ClaimantReleaseRequest[]>("/claimant/release-requests"),
  submitReleaseRequest: (formData: FormData) =>
    request<{
      request_id: number;
      certificate_check_outcome: string;
      reason: string;
      veto_started_at: string | null;
      veto_deadline_at: string | null;
    }>("/claimant/release-requests", {
      method: "POST",
      body: formData,
    }),

  // Claimant Workflows, Summary & Privacy
  getMyClaimantAssets: () => request<ClaimantAssetRow[]>("/claimants/me/assets"),
  getMyClaimantDocuments: () => request<ClaimantDocument[]>("/claimants/me/documents"),
  uploadClaimProof: (workflowId: number, formData: FormData) =>
    request(`/workflows/${workflowId}/documents`, { method: "POST", body: formData }),
  deleteClaimProof: (workflowId: number, documentId: number) =>
    request(`/workflows/${workflowId}/documents/${documentId}`, { method: "DELETE" }),
  explainWorkflow: (workflowId: number, language: WorkflowLanguage) =>
    request<WorkflowExplanation>(`/workflows/${workflowId}/explain`, {
      method: "POST",
      body: JSON.stringify({ language }),
    }),
  getWorkflowDetail: (workflowId: number) => request<WorkflowDetail>(`/workflows/${workflowId}`),
  updateChecklistItem: (workflowId: number, itemId: number, status: "PENDING" | "COMPLETED") =>
    request(`/workflows/${workflowId}/checklist/${itemId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  updateWorkflowStatus: (workflowId: number, status: string, note?: string) =>
    request(`/workflows/${workflowId}/status`, {
      method: "POST",
      body: JSON.stringify({ status, note }),
    }),
  appendCorrection: (workflowId: number, proposed_note: string) =>
    request(`/workflows/${workflowId}/corrections`, {
      method: "POST",
      body: JSON.stringify({ proposed_note }),
    }),
  getReleaseSummary: () => request<ReleaseSummaryResponse>("/release-summary"),
  getPrivacyAudit: () => request<AuditLogResponse>("/privacy/audit"),
  submitPrivacyRequest: (payload: { request_type: "DATA_ERASURE" | "DATA_EXPORT"; reason: string }) =>
    request<{
      status: string;
      erased?: boolean;
      request_type: string;
      actor_ref: string;
      recent_audit_log: unknown[];
      export_bundle?: Record<string, unknown> | null;
    }>("/privacy/requests", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Guidance Q&A
  getQASources: () => request<QASource[]>("/qa/sources"),
  transcribeVoice: (audioBlob: Blob, filename: string, language: ResponseLanguage, signal?: AbortSignal) => {
    const body = new FormData();
    body.append("audio", audioBlob, filename);
    body.append("language", language);
    return request<{
      text: string;
      detected_language: string;
      language_probability: number;
      duration_seconds: number;
    }>("/qa/transcribe", { method: "POST", body, signal });
  },
  askQA: (payload: {
    question: string;
    asset_class?: string;
    top_k?: number;
    history?: { role: "user" | "assistant"; content: string }[];
    use_web_search?: boolean;
    response_language?: ResponseLanguage;
  }) =>
    request<QAResponse>("/qa/ask", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};