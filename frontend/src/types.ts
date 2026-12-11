import type { WorkflowLanguage } from "./utils/languages";

export type UserRole = "OWNER" | "CLAIMANT";

export interface AuthUser {
  account_id: number;
  person_id: number;
  username: string;
  display_name: string;
  role: UserRole;
}

export interface EstateProfile {
  estate_id: number;
  owner_person_id: number;
  status: string;
  can_edit: boolean;
  created_at?: string;
}

export interface Institution {
  institution_id: number;
  name: string;
  category?: string;
}

export interface Person {
  person_id: number;
  display_name: string;
  email?: string;
  role?: UserRole | null;
}

export type ValueBand = "UNDER_5L" | "BETWEEN_5L_15L" | "OVER_15L" | "UNKNOWN";

export interface AssetMetadata {
  branch_name: string | null;
  value_band: ValueBand | null;
  maturity_date: string | null;
}

export interface OwnerAsset extends AssetMetadata {
  asset_id: number;
  estate_id: number;
  institution_id: number;
  institution_name?: string;
  asset_type: string;
  account_mask: string;
  documentation_status: string;
  handoff_note: string | null;
  has_documents: boolean;
  has_claimant: boolean;
  missing_nomination_detail: boolean;
  missing_checklist: boolean;
}

export interface OwnershipShare {
  ownership_id?: number;
  asset_id: number;
  person_id: number;
  display_name?: string;
  person_name?: string;
  ownership_share: number;
}

export interface Nomination {
  nomination_id?: number;
  asset_id: number;
  nominee_person_id: number;
  nominee_name?: string;
  appointee_person_id?: number | null;
  appointee_name?: string | null;
  allocation_pct: number;
  is_minor: boolean;
}

export interface Designation {
  designation_id?: number;
  asset_id: number;
  claimant_person_id: number;
  claimant_name?: string;
  claim_route: string;
}

export interface OwnerEstateResponse {
  estate: EstateProfile | null;
  assets: OwnerAsset[];
  nominations: Nomination[];
  designations: Designation[];
  ownership_shares: OwnershipShare[];
  institutions: Institution[];
  people: Person[];
}

export interface OwnerDocument {
  document_id: number;
  document_type: string;
  is_optional: boolean;
  asset_ids: number[];
  filename: string | null;
  version_id: string | null;
  version_count: number;
  uploaded_at: string | null;
}

export interface DocumentVersion {
  version_id: string;
  version_number: number;
  filename: string | null;
  uploaded_at: string | null;
  size_bytes: number | null;
  sha256: string | null;
  is_latest: boolean;
}

export interface ExtractedFieldItem {
  field: string;
  value: string;
  confidence?: number;
  page?: number;
}

export interface ExtractionCandidate {
  extraction_id: string;
  asset_type?: string;
  detected_document_type?: string;
  classification_confidence?: number;
  pg_document_id: number;
  owner_person_id: number;
  engine: string;
  status: string;
  extracted_fields: Record<string, unknown> | ExtractedFieldItem[];
  created_at: string;
}

export interface AlertOutcome {
  channel: string;
  status: string;
  delivery_detail: string | null;
}

export interface AlertSettings {
  contact_email: string | null;
  contact_phone: string | null;
  smtp_configured: boolean;
  webhook_configured: boolean;
}

export interface ReleaseNotification extends AlertOutcome {
  notification_id: number;
  attempted_at: string;
}

export interface OwnerReleaseAlert {
  can_veto: boolean;
  request_id: number;
  estate_id: number;
  status: string;
  certificate_check_outcome: string;
  veto_started_at: string | null;
  veto_deadline_at: string | null;
  claimant_name: string;
  certificate_document_id: number;
  certificate_filename: string | null;
  check_reason: string | null;
  notifications: ReleaseNotification[];
}

export interface ClaimantEstateOption {
  estate_id: number;
  owner_name: string;
  status: string;
  demo_release_enabled: boolean;
}

export interface ClaimantReleaseRequest {
  request_id: number;
  estate_id: number;
  owner_name: string;
  status: string;
  certificate_check_outcome: string;
  veto_started_at: string | null;
  veto_deadline_at: string | null;
  verified_at: string | null;
  check_reason: string | null;
  has_current_certificate: boolean;
}

export interface ClaimantAssetRow extends AssetMetadata {
  claimant_name: string;
  asset_id: number;
  asset_type: string;
  account_mask: string;
  institution_name: string;
  workflow_id: number;
  workflow_status: string;
  access_mode: string;
  claim_route?: string | null;
  resolved_items?: number;
  total_items?: number;
  next_step_title?: string | null;
  pending_steps?: string[];
  linked_doc_count: number;
  owner_name: string;
  released_at: string | null;
  handoff_note: string | null;
  released_documents: WorkflowDocument[];
}

export interface ChecklistItem {
  item_id: number;
  status: "PENDING" | "COMPLETED" | "WAIVED" | string;
  title: string;
  description: string | null;
  required: boolean;
  waiver: string | null;
  source_url: string | null;
}

export interface WorkflowCorrection {
  correction_id: number;
  claimant_person_id: number;
  proposed_note: string;
  unverified: boolean;
}

export type DocumentSource = "OWNER_VAULT" | "RELEASE_CERTIFICATE" | "CLAIMANT_PROOF";

export interface PreviewDocument {
  version_id?: string | null;
  document_id: number;
  document_type: string;
  filename: string | null;
  source_kind?: DocumentSource;
  uploaded_at?: string | null;
  owner_name?: string | null;
  uploader_name?: string | null;
  released_at?: string | null;
}

export interface WorkflowDocument extends PreviewDocument {
  source_kind: DocumentSource;
  can_delete?: boolean;
}

export interface ClaimantDocument extends WorkflowDocument {
  assets: Pick<ClaimantAssetRow, "asset_id" | "workflow_id" | "institution_name" | "asset_type" | "account_mask">[];
}

export interface WorkflowDetail extends AssetMetadata {
  workflow_id: number;
  status: string;
  rule_version: string;
  claim_route: string | null;
  allowed_transitions: string[];
  can_edit_checklist: boolean;
  next_item: ChecklistItem | null;
  dispute_note: string | null;
  resolution_note: string | null;
  lapse_reason: string | null;
  asset_id: number;
  asset_type: string;
  account_mask: string;
  institution_name: string;
  checklist: ChecklistItem[];
  corrections: WorkflowCorrection[];
  owner_name: string;
  released_at: string | null;
  release_request_id: number;
  handoff_note: string | null;
  nominations: Omit<Nomination, "asset_id">[];
  ownership_shares: Omit<OwnershipShare, "asset_id">[];
  documents: WorkflowDocument[];
  claimant_documents: WorkflowDocument[];
  can_upload_documents: boolean;
  recent_activity?: AuditEvent[];
}

export interface ReleaseSummaryItem {
  asset_id: number;
  asset_type: string;
  account_mask: string;
  institution_name: string;
  release_outcome: string | null;
  deferred_reason: string | null;
  workflow_id: number | null;
  workflow_status: string | null;
  claimant_name?: string | null;
}

export interface ReleaseSummaryResponse {
  scope: "OWNER_FULL_ESTATE" | "CLAIMANT_ASSIGNED_ONLY" | string;
  items: ReleaseSummaryItem[];
}

export interface AuditEvent {
  event_id: number;
  action: string;
  occurred_at: string;
  target_type: string;
  target_ref: string;
}

export interface AuditLogResponse {
  actor_ref: string;
  events: AuditEvent[];
}

export interface QASource {
  source_id: number;
  version: string;
  url: string;
  chunk_count: number;
}

export interface QACitation {
  chunk_id: number;
  source_id: number;
  source_version: string;
  source_url: string;
  asset_class: string;
  section_ref: string;
  content: string;
  similarity: number;
  match_type?: "hybrid" | "semantic" | "keyword";
}

export interface QARetrievalInfo {
  backend: "onnx" | "hash" | null;
  model: string | null;
  hybrid_rrf: boolean;
  detected_language: string;
  response_language: WorkflowLanguage;
  script: string;
  is_hinglish: boolean;
}

export interface QAWebSource {
  title: string;
  url: string;
  media?: string;
}

export interface QAResponse {
  question?: string;
  answer_summary: string;
  note?: string;
  mode?: "llm_grounded" | "pgvector_only" | "guardrail_refusal";
  citations: QACitation[];
  web_sources?: QAWebSource[];
  retrieval_info?: QARetrievalInfo;
}


export interface WorkflowExplanation {
  workflow_id: number;
  language: WorkflowLanguage;
  mode: "llm_grounded" | "template_fallback";
  explanation: string;
  citations: QACitation[];
  disclaimer: string;
}
