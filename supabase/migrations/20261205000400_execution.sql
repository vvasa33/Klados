create table public.repositories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  provider text not null check (provider = 'github'),
  owner text not null check (length(owner) between 1 and 100 and owner ~ '^[A-Za-z0-9_.-]+$'),
  name text not null check (length(name) between 1 and 100 and name ~ '^[A-Za-z0-9_.-]+$'),
  default_branch text not null default 'main' check (length(default_branch) between 1 and 250),
  created_at timestamptz not null default now(),
  foreign key (organization_id, project_id) references public.projects(organization_id, id),
  unique (organization_id, project_id, id),
  unique (organization_id, project_id, provider, owner, name)
);
create index repositories_org_project_idx on public.repositories (organization_id, project_id, created_at desc);

create table public.task_repositories (
  organization_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  repository_id uuid not null,
  primary key (organization_id, project_id, task_id, repository_id),
  foreign key (organization_id, project_id, task_id) references public.tasks(organization_id, project_id, id) on delete cascade,
  foreign key (organization_id, project_id, repository_id) references public.repositories(organization_id, project_id, id)
);
create index task_repositories_repository_idx on public.task_repositories (organization_id, project_id, repository_id);

create table public.hosts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  base_url text not null,
  capacity int not null default 1 check (capacity > 0),
  heartbeat_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  assignee_user_id uuid not null,
  parent_run_id uuid,
  status text not null default 'queued' check (status in ('queued', 'starting', 'running', 'succeeded', 'failed', 'cancelled')),
  host_id uuid references public.hosts(id),
  idempotency_key text not null,
  token_hash text,
  max_subagents int not null check (max_subagents between 0 and 10),
  max_wall_seconds int not null check (max_wall_seconds between 60 and 7200),
  max_model_cents int not null check (max_model_cents between 1 and 100000),
  web_call_limit int not null check (web_call_limit between 0 and 100),
  spent_model_cents int not null default 0 check (spent_model_cents >= 0),
  child_count int not null default 0 check (child_count >= 0),
  heartbeat_at timestamptz,
  result_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organization_id, project_id, task_id) references public.tasks(organization_id, project_id, id),
  foreign key (organization_id, assignee_user_id) references public.memberships(organization_id, user_id),
  unique (organization_id, idempotency_key),
  unique (organization_id, project_id, id),
  foreign key (organization_id, project_id, parent_run_id) references public.runs(organization_id, project_id, id),
  check (parent_run_id is distinct from id)
);
create index runs_task_idx on public.runs (organization_id, project_id, task_id, created_at desc);
create index runs_status_heartbeat_idx on public.runs (status, heartbeat_at);

create table public.package_allowlist (
  organization_id uuid not null references public.organizations(id),
  ecosystem text not null check (ecosystem in ('npm', 'pypi')),
  name text not null check (length(name) between 1 and 200),
  version_range text not null check (length(version_range) between 1 and 100),
  primary key (organization_id, ecosystem, name)
);

create function private.touch_run() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

create trigger touch_run before update on public.runs
for each row execute function private.touch_run();

create or replace function private.guard_task_update() returns trigger
language plpgsql set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  is_manager boolean := private.can_manage_org(old.organization_id);
  is_creator boolean := old.creator_user_id is not distinct from actor;
  is_assignee boolean := old.assigned_user_id is not null and old.assigned_user_id is not distinct from actor;
  details_changed boolean := (old.title, old.description, old.acceptance_criteria, old.priority)
    is distinct from (new.title, new.description, new.acceptance_criteria, new.priority);
  assignment_changed boolean := old.assigned_user_id is distinct from new.assigned_user_id;
  launch_allowed boolean := current_setting('klados.launch', true) = 'on';
  outcome_allowed boolean := current_setting('klados.outcome', true) = 'on';
begin
  if old.status = new.status then
    if not (is_creator or is_manager) then
      raise insufficient_privilege using message = 'Task editing requires a creator or manager';
    end if;
    if (details_changed and old.status <> 'proposed')
      or (assignment_changed and old.status not in ('proposed', 'approved'))
      or old.result is distinct from new.result then
      raise sqlstate 'PT409' using message = 'Fields cannot be changed in the current task state';
    end if;
  else
    if details_changed or assignment_changed or
      (new.status <> 'in_review' and old.result is distinct from new.result) then
      raise sqlstate 'PT409' using message = 'Task fields cannot change with this transition';
    end if;
    if old.status = 'proposed' and new.status in ('approved', 'dismissed') then
      if not (is_assignee or is_manager) then
        raise insufficient_privilege using message = 'Only an assignee or manager can decide a proposal';
      end if;
    elsif (old.status, new.status) = ('approved', 'in_progress') and launch_allowed then
      null;
    elsif (old.status, new.status) in (('approved', 'in_progress'), ('in_progress', 'in_review')) then
      if not is_assignee then
        raise insufficient_privilege using message = 'Only the assignee can perform work';
      end if;
    elsif (old.status, new.status) = ('in_progress', 'approved') and outcome_allowed then
      null;
    elsif old.status = 'in_review' and new.status = 'completed' then
      if is_assignee or not (is_creator or is_manager) then
        raise insufficient_privilege using message = 'Completion requires an independent reviewer';
      end if;
    else
      raise sqlstate 'PT409' using message = 'Invalid task transition';
    end if;
  end if;
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

create function private.launch_task(
  task uuid,
  max_subagents int,
  max_wall_seconds int,
  max_model_cents int,
  web_call_limit int,
  idempotency_key text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  row public.tasks;
  run_id uuid;
begin
  select * into row from public.tasks where id = task;
  if not found then
    raise sqlstate 'P0002' using message = 'Task not found';
  end if;
  if row.assigned_user_id is distinct from auth.uid() and not private.can_manage_org(row.organization_id) then
    raise insufficient_privilege using message = 'Only the assignee or a manager can launch this task';
  end if;
  if row.status <> 'approved' then
    raise sqlstate 'PT409' using message = 'Task must be approved before launch';
  end if;
  if not exists (
    select 1 from public.task_repositories tr
    where (tr.organization_id, tr.project_id, tr.task_id) = (row.organization_id, row.project_id, row.id)
  ) then
    raise sqlstate 'PT409' using message = 'A linked repository is required to launch';
  end if;
  perform set_config('klados.launch', 'on', true);
  update public.tasks set status = 'in_progress'
    where id = task and status = 'approved';
  if not found then
    raise sqlstate 'PT409' using message = 'Task is no longer approved';
  end if;
  insert into public.runs (
    organization_id, project_id, task_id, assignee_user_id, status,
    max_subagents, max_wall_seconds, max_model_cents, web_call_limit, idempotency_key
  ) values (
    row.organization_id, row.project_id, row.id, row.assigned_user_id, 'queued',
    max_subagents, max_wall_seconds, max_model_cents, web_call_limit, idempotency_key
  )
  returning id into run_id;
  return run_id;
end;
$$;
revoke all on function private.launch_task(uuid, int, int, int, int, text) from public;
grant execute on function private.launch_task(uuid, int, int, int, int, text) to authenticated;

create function private.set_run_token_hash(run uuid, hash text) returns void
language sql security definer set search_path = ''
as $$
  update public.runs set token_hash = hash where id = run;
$$;
revoke all on function private.set_run_token_hash(uuid, text) from public;

create function private.claim_run(run uuid, host uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.runs set status = 'starting', host_id = host, heartbeat_at = statement_timestamp()
    where id = run and status = 'queued';
  if not found then
    raise sqlstate 'PT409' using message = 'Run cannot be claimed';
  end if;
end;
$$;
revoke all on function private.claim_run(uuid, uuid) from public;

create function private.touch_run(run uuid, next_status text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if next_status = 'running' then
    update public.runs set status = 'running', heartbeat_at = statement_timestamp()
      where id = run and status in ('queued', 'starting', 'running');
  else
    update public.runs set heartbeat_at = statement_timestamp()
      where id = run and status in ('queued', 'starting', 'running');
  end if;
  if not found then
    raise sqlstate 'PT409' using message = 'Run cannot be touched';
  end if;
end;
$$;
revoke all on function private.touch_run(uuid, text) from public;

create function private.apply_run_outcome(run uuid, next_status text, summary text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  row public.runs;
begin
  if next_status not in ('failed', 'cancelled', 'succeeded') then
    raise sqlstate 'PT409' using message = 'Invalid run outcome';
  end if;
  select * into row from public.runs where id = run for update;
  if not found then
    raise sqlstate 'P0002' using message = 'Run not found';
  end if;
  if row.status = next_status then
    return;
  end if;
  if row.status not in ('queued', 'starting', 'running') then
    raise sqlstate 'PT409' using message = 'Run is not active';
  end if;
  update public.runs set status = next_status, result_summary = summary
    where id = run;
  if row.parent_run_id is null and next_status in ('failed', 'cancelled') then
    perform set_config('klados.outcome', 'on', true);
    update public.tasks set status = 'approved'
      where (organization_id, project_id, id) = (row.organization_id, row.project_id, row.task_id)
        and status = 'in_progress';
  end if;
end;
$$;
revoke all on function private.apply_run_outcome(uuid, text, text) from public;

create function private.spawn_child(parent uuid, idempotency_key text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  row public.runs;
  child_id uuid;
begin
  select * into row from public.runs where id = parent for update;
  if not found then
    raise sqlstate 'P0002' using message = 'Run not found';
  end if;
  if row.status <> 'running' then
    raise sqlstate 'PT409' using message = 'Parent run must be running';
  end if;
  if row.assignee_user_id is distinct from auth.uid() then
    raise insufficient_privilege using message = 'Only the assignee can spawn subagents';
  end if;
  if row.child_count >= row.max_subagents then
    raise sqlstate 'PT409' using message = 'Subagent limit reached';
  end if;
  update public.runs set child_count = child_count + 1 where id = parent;
  insert into public.runs (
    organization_id, project_id, task_id, assignee_user_id, parent_run_id, status,
    max_subagents, max_wall_seconds, max_model_cents, web_call_limit, idempotency_key
  ) values (
    row.organization_id, row.project_id, row.task_id, row.assignee_user_id, parent, 'queued',
    row.max_subagents, row.max_wall_seconds, row.max_model_cents, row.web_call_limit, idempotency_key
  )
  returning id into child_id;
  return child_id;
end;
$$;
revoke all on function private.spawn_child(uuid, text) from public;
grant execute on function private.spawn_child(uuid, text) to authenticated;

create function private.report_run_usage(run uuid, model_cents int) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  row public.runs;
begin
  select * into row from public.runs where id = run for update;
  if not found then
    raise sqlstate 'P0002' using message = 'Run not found';
  end if;
  if row.spent_model_cents + model_cents > row.max_model_cents then
    raise sqlstate 'PT409' using message = 'Model budget exceeded';
  end if;
  update public.runs set spent_model_cents = spent_model_cents + model_cents where id = run;
end;
$$;
revoke all on function private.report_run_usage(uuid, int) from public;

create function public.launch_task(
  task uuid,
  max_subagents int,
  max_wall_seconds int,
  max_model_cents int,
  web_call_limit int,
  idempotency_key text
) returns uuid
language sql security definer set search_path = ''
as $$
  select private.launch_task(task, max_subagents, max_wall_seconds, max_model_cents, web_call_limit, idempotency_key);
$$;
revoke all on function public.launch_task(uuid, int, int, int, int, text) from public;
grant execute on function public.launch_task(uuid, int, int, int, int, text) to authenticated;

create function public.spawn_child(parent uuid, idempotency_key text) returns uuid
language sql security definer set search_path = ''
as $$
  select private.spawn_child(parent, idempotency_key);
$$;
revoke all on function public.spawn_child(uuid, text) from public;
grant execute on function public.spawn_child(uuid, text) to authenticated;

create function public.set_run_token_hash(run uuid, hash text) returns void
language sql security definer set search_path = ''
as $$ select private.set_run_token_hash(run, hash); $$;
revoke all on function public.set_run_token_hash(uuid, text) from public;

create function public.claim_run(run uuid, host uuid) returns void
language sql security definer set search_path = ''
as $$ select private.claim_run(run, host); $$;
revoke all on function public.claim_run(uuid, uuid) from public;

create function public.touch_run(run uuid, next_status text) returns void
language sql security definer set search_path = ''
as $$ select private.touch_run(run, next_status); $$;
revoke all on function public.touch_run(uuid, text) from public;

create function public.apply_run_outcome(run uuid, next_status text, summary text) returns void
language sql security definer set search_path = ''
as $$ select private.apply_run_outcome(run, next_status, summary); $$;
revoke all on function public.apply_run_outcome(uuid, text, text) from public;

create function public.report_run_usage(run uuid, model_cents int) returns void
language sql security definer set search_path = ''
as $$ select private.report_run_usage(run, model_cents); $$;
revoke all on function public.report_run_usage(uuid, int) from public;

alter table public.repositories enable row level security;
alter table public.task_repositories enable row level security;
alter table public.hosts enable row level security;
alter table public.runs enable row level security;
alter table public.package_allowlist enable row level security;
revoke all on public.repositories, public.task_repositories, public.hosts, public.runs, public.package_allowlist from public, anon, authenticated;
grant select on public.repositories, public.task_repositories, public.runs, public.package_allowlist to authenticated;
grant insert (organization_id, project_id, provider, owner, name, default_branch), delete on public.repositories to authenticated;
grant insert, delete on public.task_repositories to authenticated;
grant insert, delete on public.package_allowlist to authenticated;

create policy repositories_read on public.repositories for select to authenticated
using (private.is_org_member(organization_id));
create policy repositories_write on public.repositories for insert to authenticated
with check (private.can_manage_org(organization_id));
create policy repositories_delete on public.repositories for delete to authenticated
using (private.can_manage_org(organization_id));

create policy task_repositories_read on public.task_repositories for select to authenticated
using (private.is_org_member(organization_id));
create policy task_repositories_link on public.task_repositories for insert to authenticated
with check (exists (
  select 1 from public.tasks t
  where (t.organization_id, t.project_id, t.id) = (task_repositories.organization_id, task_repositories.project_id, task_repositories.task_id)
    and (t.creator_user_id = (select auth.uid()) or private.can_manage_org(t.organization_id))
));
create policy task_repositories_unlink on public.task_repositories for delete to authenticated
using (exists (
  select 1 from public.tasks t
  where (t.organization_id, t.project_id, t.id) = (task_repositories.organization_id, task_repositories.project_id, task_repositories.task_id)
    and (t.creator_user_id = (select auth.uid()) or private.can_manage_org(t.organization_id))
));

create policy package_allowlist_read on public.package_allowlist for select to authenticated
using (private.is_org_member(organization_id));
create policy package_allowlist_write on public.package_allowlist for insert to authenticated
with check (private.can_manage_org(organization_id));
create policy package_allowlist_delete on public.package_allowlist for delete to authenticated
using (private.can_manage_org(organization_id));

create policy runs_read on public.runs for select to authenticated
using (private.is_org_member(organization_id));