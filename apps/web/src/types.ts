import type { MembershipRole, Organization, Project } from "@klados/shared"

export type Org = { role: MembershipRole; organization: Organization }
export type Member = { user_id: string; display_name: string | null; role: MembershipRole }
export type { Project }
export type Page<T> = { items: T[]; nextOffset: number | null }
export type Task = {
  id: string; organization_id: string; project_id: string; title: string; description: string; acceptance_criteria: string;
  creator_user_id: string; assigned_user_id: string | null; priority: string; status: string; result: string | null; branch?: string | null;
  created_at: string; updated_at: string; context?: Page<string>
}
export type Source = {
  github?: { url?: string; repository?: string; author?: { login?: string }; commit?: string };
  intelligence?: { kind?: string; confidence?: number; evidence?: { url?: string; quote?: string; author?: string; occurredAt?: string }[] };
  structural?: { graphId: string; entityId: string };
  system?: string; run_id?: string; meetCallId?: string
}
export type ContextRecord = {
  id: string; title: string; content: string; type: string; created_at: string; project_id: string; author_user_id: string; source: Source
}
export type GraphNode = { id: string; label: string; source_file?: string }
export type GraphSnapshot = { id: string; revision: string; generated_at: string; repository: string }
export type Entity = { snapshot: GraphSnapshot; entity: GraphNode; relatedContext: { id: string; title: string }[];
  relationships: { entity?: GraphNode; relation: string; source: string; target: string }[] }
export type Brief = {
  recommendation?: { rationale: string; suggested_user_id: string | null; lease_until: string | null; result_by: string | null };
  dependencies: { id: string; title: string; status: string }[];
  context: { id: string; title: string; excerpt: string; source?: Source }[];
  structural: Entity | null; runs: Run[]
}
export type Agent = { id: string; project_id: string; owner_user_id: string; name: string; description: string; instructions: string;
  model_provider: string; model: string; status: string; allowed_capabilities: string[] }
export type Run = { id: string; agent_id: string; task_id: string | null; status: string; created_at: string;
  started_at?: string | null; completed_at?: string | null; result?: string | null; error?: string | null;
  usage?: { inputTokens: number; outputTokens: number } | null }
export type Repository = { id: string; repository: string; repository_id: number; default_branch: string;
  desired_revision: string | null; snapshot_revision: string | null; graph_error: string | null }
export type Slack = { workspace: string | null; connected: boolean; channels: { channel: string; project_id: string }[] }
