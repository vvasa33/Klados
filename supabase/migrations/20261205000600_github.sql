alter table public.structural_graphs add unique (organization_id, project_id, repository, id);

create table public.github_repositories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  installation_id bigint not null check (installation_id > 0),
  repository_id bigint not null unique check (repository_id > 0),
  repository text not null check (repository ~ '^[a-z0-9_.-]+/[a-z0-9_.-]+$' and length(repository) <= 160),
  default_branch text not null,
  connected_by uuid not null references public.users(id),
  active boolean not null default true,
  desired_revision text check (desired_revision ~ '^[0-9a-f]{40}$'),
  snapshot_id uuid,
  snapshot_revision text check (snapshot_revision ~ '^[0-9a-f]{40}$'),
  run_id uuid unique,
  run_revision text check (run_revision ~ '^[0-9a-f]{40}$'),
  run_deadline timestamptz,
  graph_error text,
  foreign key (organization_id, project_id) references public.projects(organization_id,id),
  foreign key (organization_id, project_id, repository, snapshot_id)
    references public.structural_graphs (organization_id, project_id, repository, id)
);
create index github_repositories_scope on public.github_repositories(organization_id, project_id, id);
create unique index github_repositories_active_name
  on public.github_repositories(organization_id, project_id, repository) where active;
create index github_repositories_installation on public.github_repositories(installation_id);
alter table public.github_repositories enable row level security;
revoke all on public.github_repositories from public, anon, authenticated;
grant select on public.github_repositories to authenticated;
grant select, insert, update on public.github_repositories to service_role;
create policy github_repository_read on public.github_repositories for select to authenticated
  using (active and private.is_org_member(organization_id));

create table public.github_deliveries (
  id uuid primary key,
  received_at timestamptz not null default now()
);
alter table public.github_deliveries enable row level security;
revoke all on public.github_deliveries from public, anon, authenticated;
grant select, insert on public.github_deliveries to service_role;
grant insert on public.context, public.structural_graphs to service_role;

create function public.ingest_github_delivery(
  delivery uuid, installation bigint, repository_id_arg bigint, revoked bigint[],
  record_title text, record_content text, record_source jsonb, branch text, revision text
) returns uuid
language plpgsql set search_path = '' as $$
declare repo public.github_repositories;
begin
  insert into public.github_deliveries(id) values (delivery) on conflict do nothing;
  if not found then return null; end if;
  if revoked is not null then
    update public.github_repositories set active = false, run_id = null,
      run_revision = null, run_deadline = null
      where installation_id = installation and (-1 = any(revoked) or repository_id = any(revoked));
    return null;
  end if;
  select * into repo from public.github_repositories
    where installation_id = installation and repository_id = repository_id_arg and active for update;
  if not found then return null; end if;
  insert into public.context (organization_id, project_id, author_user_id, type, title, content, source)
    values (repo.organization_id, repo.project_id, repo.connected_by, 'documentation',
            record_title, record_content, record_source);
  if revision is not null then
    update public.github_repositories set desired_revision = revision, default_branch = branch
      where id = repo.id;
    return repo.id;
  end if;
  return null;
end $$;

create function public.reserve_github_refresh(repo_id uuid, job_id uuid)
returns setof public.github_repositories
language sql set search_path = '' as $$
  update public.github_repositories
    set run_id = job_id, run_revision = desired_revision, run_deadline = now() + interval '7 minutes', graph_error = null
    where id = repo_id and active and desired_revision is not null
      and desired_revision is distinct from snapshot_revision
      and (run_id is null or run_deadline < now())
    returning *;
$$;

create function public.finish_github_refresh(
  job_id uuid, artifact_digest text, artifact_graph jsonb, failure text
) returns uuid
language plpgsql set search_path = '' as $$
declare
  repo public.github_repositories;
  snapshot uuid;
begin
  select * into repo from public.github_repositories
    where run_id = job_id and run_deadline > now() and active for update;
  if not found then return null; end if;
  if failure is null then
    insert into public.structural_graphs
      (organization_id, project_id, repository, revision, generated_at, imported_by, digest, graph)
      values (repo.organization_id, repo.project_id, repo.repository, repo.run_revision,
              now(), repo.connected_by, artifact_digest, artifact_graph)
      on conflict (organization_id, project_id, repository, revision, digest) do nothing returning id into snapshot;
    if snapshot is null then
      select id into snapshot from public.structural_graphs
        where organization_id = repo.organization_id and project_id = repo.project_id and repository = repo.repository
          and revision = repo.run_revision and digest = artifact_digest;
    end if;
  end if;
  update public.github_repositories set run_id = null, run_revision = null, run_deadline = null,
    snapshot_id = coalesce(snapshot, repo.snapshot_id),
    snapshot_revision = case when failure is null then repo.run_revision else repo.snapshot_revision end,
    graph_error = failure where id = repo.id;
  if repo.desired_revision is distinct from repo.run_revision then return repo.id; end if;
  return null;
end $$;
revoke all on function public.ingest_github_delivery(uuid,bigint,bigint,bigint[],text,text,jsonb,text,text),
  public.reserve_github_refresh(uuid,uuid), public.finish_github_refresh(uuid,text,jsonb,text)
  from public, anon, authenticated;
grant execute on function public.ingest_github_delivery(uuid,bigint,bigint,bigint[],text,text,jsonb,text,text),
  public.reserve_github_refresh(uuid,uuid), public.finish_github_refresh(uuid,text,jsonb,text) to service_role;

create function private.protect_github_context() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and
    (new.source ? 'github' or (tg_op = 'UPDATE' and old.source ? 'github')) then
    raise insufficient_privilege using message = 'GitHub delivery records are managed by the integration';
  end if;
  return new;
end $$;
create trigger github_context_provenance before insert or update on public.context
  for each row execute function private.protect_github_context();
