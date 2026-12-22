create table public.structural_graphs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  repository text not null check (repository ~ '^[a-z0-9][a-z0-9._/-]{0,159}$'),
  revision text not null check (revision ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  generated_at timestamptz not null,
  imported_at timestamptz not null default now(),
  imported_by uuid not null default auth.uid() references public.users(id),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  graph jsonb not null check (
    jsonb_typeof(graph->'nodes') = 'array' and jsonb_typeof(graph->'links') = 'array'
    and octet_length(graph::text) <= 2097152
  ),
  foreign key (organization_id, project_id) references public.projects(organization_id,id),
  unique (organization_id, project_id, repository, revision, digest)
);

create index structural_graphs_latest on public.structural_graphs
  (organization_id, project_id, repository, generated_at desc, imported_at desc, id desc);

alter table public.structural_graphs enable row level security;
revoke all on public.structural_graphs from public, anon, authenticated;
grant select on public.structural_graphs to authenticated, service_role;
grant insert (organization_id, project_id, repository, revision, generated_at, digest, graph)
  on public.structural_graphs to authenticated;

create policy structural_read on public.structural_graphs for select to authenticated
  using (private.is_org_member(organization_id));
create policy structural_import on public.structural_graphs for insert to authenticated
  with check (private.can_manage_org(organization_id) and imported_by = (select auth.uid()));

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('structural-graphs','structural-graphs',false,2097152,array['application/json']);

create policy structural_artifact_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'structural-graphs' and exists (
    select 1 from public.projects p
    where storage.objects.name ~ ('^' || p.organization_id || '/' || p.id || '/[0-9a-f]{64}\.json$')
      and private.can_manage_org(p.organization_id)
  )
);

create policy structural_artifact_read on storage.objects for select to authenticated
using (
  bucket_id = 'structural-graphs' and exists (
    select 1 from public.structural_graphs g
    where storage.objects.name = g.organization_id || '/' || g.project_id || '/' || g.digest || '.json'
  )
);

create index context_structural_source_idx on public.context using gin(source jsonb_path_ops);
