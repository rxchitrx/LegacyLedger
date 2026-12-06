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
}

export interface OwnerAsset {
  asset_id: number;
  estate_id: number;
  institution_id: number;
  institution_name?: string;
  asset_type: string;
  account_mask: string;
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
  uploaded_at: string | null;
}

export interface ExtractedFieldItem {
  field: string;
  value: string;
  confidence?: number;
  page?: number;
}

export interface ExtractionCandidate {
  extraction_id: string;
  pg_document_id: number;
  owner_person_id: number;
  engine: string;
  status: string;
  extracted_fields: Record<string, unknown> | ExtractedFieldItem[];
  created_at: string;
}

export interface ReleaseNotification {
  notification_id: number;
  channel: string;
  status: string;
}

export interface OwnerReleaseAlert {
  request_id: number;
  estate_id: number;
  status: string;
  certificate_check_outcome: string;
  veto_started_at: string | null;
  veto_deadline_at: string | null;
  claimant_name: string;
  notifications: ReleaseNotification[];
}

export interface ClaimantEstateOption {
  estate_id: number;
  owner_name: string;
  status: string;
}

export interface ClaimantReleaseRequest {
  request_id: number;
  estate_id: number;
  owner_name: string;
  status: string;
  certificate_check_outcome: string;
  veto_started_at: string | null;
  veto_deadline_at: string | null;
}

export interface ClaimantAssetRow {
  claimant_name: string;
  asset_id: number;
  asset_type: string;
  account_mask: string;
  institution_name: string;
  workflow_id: number;
  workflow_status: string;
  access_mode: string;
}

export interface ChecklistItem {
  item_id: number;
  status: "PENDING" | "COMPLETED" | "WAIVED" | string;
  title: string;
  description: string | null;
  required: boolean;
  waiver: boolean;
}

export interface WorkflowCorrection {
  correction_id: number;
  claimant_person_id: number;
  proposed_note: string;
  unverified: boolean;
}

export interface WorkflowDocument {
  document_id: number;
  document_type: string;
  is_optional: boolean;
  filename: string;
}

export interface WorkflowDetail {
  workflow_id: number;
  status: string;
  rule_version: string;
  asset_id: number;
  asset_type: string;
  account_mask: string;
  institution_name: string;
  checklist: ChecklistItem[];
  corrections: WorkflowCorrection[];
  documents: WorkflowDocument[];
}

export interface ReleaseSummaryItem {
  asset_id: number;
  asset_type: string;
  account_mask: string;
  institution_name: string;
  release_outcome: string | null;
  workflow_id: number | null;
  workflow_status: string | null;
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
  chunk_count: number;
}

export interface QACitation {
  chunk_id: number;
  source_id: number;
  source_version: string;
  asset_class: string;
  section_ref: string;
  content: string;
  similarity: number;
}

export interface QAResponse {
  question?: string;
  answer_summary: string;
  note?: string;
  citations: QACitation[];
}