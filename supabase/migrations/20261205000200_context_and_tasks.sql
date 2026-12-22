create table public.context (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  author_user_id uuid not null default auth.uid() references public.users(id),
  type text not null check (type in ('decision', 'finding', 'requirement', 'documentation', 'feedback')),
  title text not null check (length(title) <= 200 and title ~ '[^[:space:]]'),
  content text not null check (length(content) <= 20000 and content ~ '[^[:space:]]'),
  source jsonb not null default '{}' check (jsonb_typeof(source) = 'object' and octet_length(source::text) <= 16384),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_document tsvector generated always as (
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('english', content), 'B')
  ) stored,
  foreign key (organization_id, project_id) references public.projects(organization_id, id),
  unique (organization_id, project_id, id)
);
create index context_search_idx on public.context using gin (search_document);
create index context_org_list_idx on public.context (organization_id, created_at desc, id desc);
create index context_project_idx on public.context (organization_id, project_id, created_at desc, id desc);
create index context_author_idx on public.context (author_user_id);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  creator_user_id uuid not null default auth.uid() references public.users(id),
  assigned_user_id uuid,
  title text not null check (length(title) <= 200 and title ~ '[^[:space:]]'),
  description text not null check (length(description) <= 20000 and description ~ '[^[:space:]]'),
  acceptance_criteria text not null check (length(acceptance_criteria) <= 10000 and acceptance_criteria ~ '[^[:space:]]'),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'in_progress', 'in_review', 'completed', 'dismissed')),
  result text check (length(result) <= 20000 and result ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status in ('in_review', 'completed')) = (result is not null)),
  check (status not in ('in_progress', 'in_review', 'completed') or assigned_user_id is not null),
  foreign key (organization_id, project_id) references public.projects(organization_id, id),
  foreign key (organization_id, assigned_user_id) references public.memberships(organization_id, user_id),
  unique (organization_id, project_id, id)
);
create index tasks_org_list_idx on public.tasks (organization_id, created_at desc, id desc);
create index tasks_project_idx on public.tasks (organization_id, project_id, created_at desc, id desc);
create index tasks_assignee_idx on public.tasks (organization_id, assigned_user_id, created_at desc, id desc);
create index tasks_creator_idx on public.tasks (creator_user_id);

create table public.task_context (
  organization_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  context_id uuid not null,
  primary key (organization_id, project_id, task_id, context_id),
  foreign key (organization_id, project_id, task_id) references public.tasks(organization_id, project_id, id) on delete cascade,
  foreign key (organization_id, project_id, context_id) references public.context(organization_id, project_id, id) on delete cascade
);
create index task_context_context_idx on public.task_context (organization_id, project_id, context_id);

create function private.can_manage_org(target uuid) returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.memberships
    where organization_id = target and user_id = (select auth.uid()) and role in ('owner', 'admin')
  );
$$;
revoke all on function private.can_manage_org(uuid) from public;
grant execute on function private.can_manage_org(uuid) to authenticated;

create function private.touch_context() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := statement_timestamp();
  return new;
end;
$$;

create function private.guard_task_update() returns trigger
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
    elsif (old.status, new.status) in (('approved', 'in_progress'), ('in_progress', 'in_review')) then
      if not is_assignee then
        raise insufficient_privilege using message = 'Only the assignee can perform work';
      end if;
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

revoke all on function private.touch_context(), private.guard_task_update() from public;
create trigger touch_context before update on public.context
for each row execute function private.touch_context();
create trigger guard_task_update before update on public.tasks
for each row execute function private.guard_task_update();

alter table public.context enable row level security;
alter table public.tasks enable row level security;
alter table public.task_context enable row level security;
revoke all on public.context, public.tasks, public.task_context from public, anon, authenticated;
grant select on public.context, public.tasks, public.task_context to authenticated;
grant insert (organization_id, project_id, type, title, content, source),
      update (type, title, content, source) on public.context to authenticated;
grant insert (organization_id, project_id, assigned_user_id, title, description, acceptance_criteria, priority),
      update (assigned_user_id, title, description, acceptance_criteria, priority, status, result)
      on public.tasks to authenticated;
grant insert, delete on public.task_context to authenticated;

create policy context_read on public.context for select to authenticated
using (private.is_org_member(organization_id));
create policy context_create on public.context for insert to authenticated
with check (private.is_org_member(organization_id) and author_user_id = (select auth.uid()));
create policy context_edit on public.context for update to authenticated
using (private.is_org_member(organization_id) and
  (author_user_id = (select auth.uid()) or private.can_manage_org(organization_id)));

create policy tasks_read on public.tasks for select to authenticated
using (private.is_org_member(organization_id));
create policy tasks_create on public.tasks for insert to authenticated
with check (private.is_org_member(organization_id) and creator_user_id = (select auth.uid()) and status = 'proposed');
create policy tasks_edit on public.tasks for update to authenticated
using (private.is_org_member(organization_id) and
  ((select auth.uid()) in (creator_user_id, assigned_user_id) or private.can_manage_org(organization_id)))
with check (private.is_org_member(organization_id));

create policy task_context_read on public.task_context for select to authenticated
using (private.is_org_member(organization_id));
create policy task_context_link on public.task_context for insert to authenticated
with check (exists (
  select 1 from public.tasks t
  where (t.organization_id, t.project_id, t.id) = (task_context.organization_id, task_context.project_id, task_context.task_id)
    and (t.creator_user_id = (select auth.uid()) or private.can_manage_org(t.organization_id))
));
create policy task_context_unlink on public.task_context for delete to authenticated
using (exists (
  select 1 from public.tasks t
  where (t.organization_id, t.project_id, t.id) = (task_context.organization_id, task_context.project_id, task_context.task_id)
    and (t.creator_user_id = (select auth.uid()) or private.can_manage_org(t.organization_id))
));
