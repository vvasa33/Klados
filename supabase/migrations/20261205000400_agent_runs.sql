create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  agent_id uuid not null,
  agent_revision timestamptz not null,
  initiated_by uuid not null references public.users(id),
  task_id uuid,
  request_id uuid not null,
  prompt text not null check (length(prompt) between 1 and 16000),
  provider text not null check (provider in ('mock', 'google-cloud')),
  external_execution_id text unique,
  status text not null default 'launching' check (
    status in ('launching', 'queued', 'running', 'cancelling', 'completed', 'failed', 'cancelled')
  ),
  result text check (length(result) between 1 and 20000),
  error text check (length(error) between 1 and 1000),
  usage jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz not null default (now() + interval '6 minutes'),
  unique (initiated_by, request_id),
  foreign key (organization_id, project_id, agent_id)
    references public.agents(organization_id, project_id, id),
  foreign key (organization_id, project_id, task_id)
    references public.tasks(organization_id, project_id, id),
  check ((status in ('completed', 'failed', 'cancelled')) = (completed_at is not null)),
  check ((status = 'completed') = (result is not null)),
  check (status <> 'failed' or error is not null)
);

create unique index agent_runs_active_org_idx on public.agent_runs(organization_id)
  where status in ('launching', 'queued', 'running', 'cancelling');
create index agent_runs_org_list_idx on public.agent_runs(organization_id, created_at desc, id desc);
create index agent_runs_agent_idx on public.agent_runs(organization_id, project_id, agent_id);
create index agent_runs_task_idx on public.agent_runs(organization_id, project_id, task_id) where task_id is not null;

alter table public.agent_runs enable row level security;
revoke all on public.agent_runs from public, anon, authenticated;
grant select on public.agent_runs to authenticated;
grant select, insert, update on public.agent_runs to service_role;
create policy agent_runs_read on public.agent_runs for select to authenticated
  using (private.is_org_member(organization_id));

create function public.reserve_agent_run(
  actor uuid, request_key uuid, agent_key uuid, task_key uuid, run_prompt text, run_provider text, expected_revision timestamptz
) returns table (run_id uuid, created boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  config public.agents;
  previous public.agent_runs;
  reserved uuid;
begin
  -- Serialize idempotency even if the same caller sends the key to different organizations.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text || request_key::text, 0));
  select * into previous from public.agent_runs where initiated_by = actor and request_id = request_key;
  if found then
    if previous.agent_id <> agent_key or previous.task_id is distinct from task_key or previous.prompt <> run_prompt then
      raise sqlstate 'PT409' using message = 'Request ID already used with different input';
    end if;
    return query select previous.id, false;
    return;
  end if;

  select a.* into config from public.agents a
    join public.memberships m on m.organization_id = a.organization_id and m.user_id = actor
    where a.id = agent_key and a.status = 'active' and a.updated_at = expected_revision
      and (a.owner_user_id = actor or m.role in ('admin', 'owner'))
    for share of a, m;
  if not found then raise insufficient_privilege using message = 'Agent launch is not permitted'; end if;
  if task_key is not null then
    perform 1 from public.tasks t where t.id = task_key
      and t.organization_id = config.organization_id and t.project_id = config.project_id
      and t.assigned_user_id = actor and t.status in ('approved', 'in_progress')
      for share;
    if not found then raise insufficient_privilege using message = 'Task is not authorized for this run'; end if;
  end if;

  perform 1 from public.organizations where id = config.organization_id for no key update;
  update public.agent_runs
     set status = 'failed', completed_at = now(), error = 'Run deadline expired before completion'
     where organization_id = config.organization_id and expires_at <= now()
       and status in ('launching', 'queued', 'running', 'cancelling');
  if exists (select 1 from public.agent_runs where organization_id = config.organization_id
    and status in ('launching', 'queued', 'running', 'cancelling')) then
    raise sqlstate 'PT409' using message = 'Organization already has an active run';
  end if;

  insert into public.agent_runs (organization_id, project_id, agent_id, agent_revision, initiated_by, task_id, request_id, prompt, provider)
    values (config.organization_id, config.project_id, agent_key, config.updated_at, actor, task_key, request_key, run_prompt, run_provider)
    returning id into reserved;
  return query select reserved, true;
end;
$$;
revoke all on function public.reserve_agent_run(uuid, uuid, uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_agent_run(uuid, uuid, uuid, uuid, text, text, timestamptz) to service_role;

create function public.publish_run_finding(run_key uuid, finding_title text, finding_content text)
returns public.context
language plpgsql security definer set search_path = ''
as $$
declare
  run public.agent_runs;
  finding public.context;
begin
  select r.* into run from public.agent_runs r
    join public.agents a on a.id = r.agent_id and a.updated_at = r.agent_revision
    join public.memberships m on m.organization_id = r.organization_id and m.user_id = r.initiated_by
    where r.id = run_key and r.status = 'running' and r.expires_at > now()
      and a.status = 'active' and 'context:write' = any(a.allowed_capabilities)
      and (a.owner_user_id = r.initiated_by or m.role in ('admin', 'owner'))
    for share of r, a, m;
  if not found then raise insufficient_privilege using message = 'Run cannot publish findings'; end if;
  insert into public.context (organization_id, project_id, author_user_id, type, title, content, source)
    values (run.organization_id, run.project_id, run.initiated_by, 'finding', finding_title, finding_content,
      jsonb_build_object('system', 'klados-runner', 'run_id', run.id, 'agent_id', run.agent_id))
    returning * into finding;
  return finding;
end;
$$;
revoke all on function public.publish_run_finding(uuid, text, text) from public, anon, authenticated;
grant execute on function public.publish_run_finding(uuid, text, text) to service_role;
grant select on public.context to service_role;
grant select on public.agents, public.memberships, public.projects, public.tasks, public.task_context, public.organizations to service_role;
