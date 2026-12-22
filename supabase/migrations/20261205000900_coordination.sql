alter table public.agent_runs add unique(organization_id,project_id,id);
create index tasks_evidence_title on public.tasks(project_id,(regexp_replace(lower(title), '[^[:alnum:]]', '', 'g')));
create table public.task_coordination (
  organization_id uuid not null,
  project_id uuid not null,
  task_id uuid primary key,
  fingerprint text not null,
  rationale text not null,
  suggested_user_id uuid references public.users(id) on delete set null,
  source_run_id uuid,
  execution_run_id uuid,
  source_task_id uuid,
  lease_id uuid,
  lease_until timestamptz,
  result_by uuid references public.users(id),
  foreign key (organization_id,project_id,task_id) references public.tasks(organization_id,project_id,id),
  foreign key (organization_id,project_id,source_task_id) references public.tasks(organization_id,project_id,id),
  foreign key (organization_id,project_id,source_run_id) references public.agent_runs(organization_id,project_id,id),
  foreign key (organization_id,project_id,execution_run_id) references public.agent_runs(organization_id,project_id,id),
  unique (organization_id,project_id,fingerprint)
);
create table public.task_dependencies (
  organization_id uuid not null,
  project_id uuid not null,
  task_id uuid not null,
  depends_on uuid not null,
  primary key(task_id,depends_on),
  check(task_id <> depends_on),
  foreign key (organization_id,project_id,task_id) references public.tasks(organization_id,project_id,id),
  foreign key (organization_id,project_id,depends_on) references public.tasks(organization_id,project_id,id)
);
alter table public.task_coordination enable row level security;
alter table public.task_dependencies enable row level security;
revoke all on public.task_coordination, public.task_dependencies from public, anon, authenticated;
grant select (organization_id,project_id,task_id,rationale,suggested_user_id,source_run_id,source_task_id,execution_run_id,lease_until,result_by)
  on public.task_coordination to authenticated, service_role;
grant select on public.task_dependencies to authenticated, service_role;
create policy coordination_read on public.task_coordination for select to authenticated
  using (private.is_org_member(organization_id));
create policy dependencies_read on public.task_dependencies for select to authenticated
  using (private.is_org_member(organization_id));

-- All writes go through this bounded rule evaluator or explicit task RPCs.
create function private.propose_from_evidence(
  org uuid, project uuid, actor uuid, headline text, evidence text, evidence_id uuid, run_id uuid, related_task uuid
) returns uuid language plpgsql set search_path = '' as $$
declare
  key text := regexp_replace(lower(headline), '[^[:alnum:]]', '', 'g');
  proposal uuid;
  related public.tasks;
  suggested uuid;
  why text := 'Evidence reports an unresolved engineering issue. Confirm impact and remediation before approving work.';
begin
  if length(key) < 5 or evidence !~* '(blocker|fails|failing|unresolved|regression|conflict|broken|vulnerab|incident)'
    or evidence ~* '(already (fixed|resolved)|no longer (fails|blocked)|status: resolved)' then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(project::text || key, 91));
  if exists (select 1 from public.task_coordination c where c.project_id = project and c.fingerprint = key) then
    return null;
  end if;
  if exists (select 1 from public.tasks t where t.project_id = project
    and regexp_replace(lower(t.title), '[^[:alnum:]]', '', 'g') = key) then return null; end if;
  select * into related from public.tasks t where t.project_id = project and t.id = related_task;
  if related.id is not null then suggested := related.assigned_user_id; end if;
  if suggested is null then
    select t.assigned_user_id into suggested from public.tasks t
      where t.project_id = project and t.status in ('approved','in_progress')
        and to_tsvector('english',t.title) @@ plainto_tsquery('english',left(headline,120))
      order by t.updated_at desc limit 1;
  end if;
  insert into public.tasks (organization_id,project_id,creator_user_id,title,description,acceptance_criteria,priority)
    values (org,project,actor,left(headline,200),left(evidence,3000),
      'Verify the reported issue, document the outcome and attach supporting evidence.',
      case when evidence ~* '(production outage|security incident)' then 'high' else 'medium' end)
    returning id into proposal;
  insert into public.task_coordination (organization_id,project_id,task_id,fingerprint,rationale,suggested_user_id,source_run_id,source_task_id)
    values (org,project,proposal,key,why,suggested,run_id,related_task);
  if evidence_id is not null then
    insert into public.task_context values (org,project,proposal,evidence_id);
    insert into public.task_context
      select org,project,proposal,c.id from public.context c
        where c.organization_id = org and c.project_id = project and c.id <> evidence_id
          and c.search_document @@ plainto_tsquery('english',left(headline,120))
        order by c.created_at desc limit 3
      on conflict do nothing;
  end if;
  if related.id is not null then
    insert into public.task_context
      select org,project,proposal,c.context_id from public.task_context c
        where c.task_id = related.id and c.project_id = project order by c.context_id limit 4
      on conflict do nothing;
  end if;
  if related.id is not null and related.status not in ('completed','dismissed') then
    insert into public.task_dependencies values(org,project,proposal,related.id);
  end if;
  return proposal;
end $$;
revoke all on function private.propose_from_evidence(uuid,uuid,uuid,text,text,uuid,uuid,uuid) from public;

create function private.evaluate_context() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.source->>'system' = 'klados-runner' and exists (
    select 1 from public.agent_runs r join public.task_coordination c on c.task_id = r.task_id
    where r.id::text = new.source->>'run_id' and r.project_id = new.project_id
  ) then return new; end if;
  if (new.type in ('finding','decision') or new.source ? 'github')
    and coalesce(new.source#>>'{intelligence,kind}','') <> 'action'
    and (new.source#>>'{github,event}' is distinct from 'issues' or coalesce(new.source#>>'{github,action}','') in ('opened','reopened')) then
    perform private.propose_from_evidence(new.organization_id,new.project_id,new.author_user_id,
      new.title,case when new.source#>>'{intelligence,kind}' = 'blocker' then 'Blocker: ' else '' end ||
        left(new.content,2900),new.id,null,null);
  end if;
  return new;
end $$;
create trigger evaluate_context after insert on public.context
  for each row execute function private.evaluate_context();

create function private.evaluate_execution() returns trigger
language plpgsql security definer set search_path = '' as $$
declare label text;
begin
  if new.task_id is not null and new.status = 'completed'
      and not exists (select 1 from public.task_coordination where task_id = new.task_id) then
    select 'Follow up: ' || title into label from public.tasks where id = new.task_id;
    perform private.propose_from_evidence(new.organization_id,new.project_id,new.initiated_by,
      label,left(new.result,3000),null,new.id,new.task_id);
  end if;
  return new;
end $$;
create trigger evaluate_execution after update of status on public.agent_runs
  for each row when (old.status is distinct from new.status) execute function private.evaluate_execution();

create function private.require_dependencies(task_key uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.task_dependencies d join public.tasks t on t.id = d.depends_on
    where d.task_id = task_key and t.status <> 'completed') then
    raise sqlstate 'PT409' using message = 'Task dependencies are unfinished';
  end if;
end $$;
revoke all on function private.require_dependencies(uuid) from public;

create function public.link_task_dependency(task_key uuid, prerequisite uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare target public.tasks;
begin
  select * into target from public.tasks where id = task_key for no key update;
  if target.id is null or not private.is_org_member(target.organization_id)
    or (target.creator_user_id is distinct from auth.uid() and not private.can_manage_org(target.organization_id)) then
    raise insufficient_privilege;
  end if;
  if not exists (select 1 from public.tasks where id = prerequisite and project_id = target.project_id) then
    raise insufficient_privilege;
  end if;
  if target.status <> 'proposed' then raise sqlstate 'PT409' using message = 'Dependencies can change only while proposed'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target.project_id::text, 95));
  if task_key = prerequisite or exists (
    with recursive reachable(id) as (
      select prerequisite union
      select d.depends_on from public.task_dependencies d join reachable r on d.task_id = r.id
        where d.project_id = target.project_id
    ) select 1 from reachable where id = task_key
  ) then raise sqlstate 'PT409' using message = 'Task dependency cycle'; end if;
  insert into public.task_dependencies values (target.organization_id,target.project_id,task_key,prerequisite)
    on conflict do nothing;
  return true;
end $$;

create function public.claim_coordinated_task(task_key uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target public.tasks;
  coordination public.task_coordination;
  claim uuid := gen_random_uuid();
begin
  select * into target from public.tasks where id = task_key for no key update;
  if target.id is null or auth.uid() is null or target.assigned_user_id is distinct from auth.uid()
    or not private.is_org_member(target.organization_id) then raise insufficient_privilege; end if;
  select * into coordination from public.task_coordination where task_id = task_key for update;
  if not found or target.status not in ('approved','in_progress') or coordination.lease_until > now() then
    raise sqlstate 'PT409' using message = 'Task cannot be claimed';
  end if;
  perform private.require_dependencies(task_key);
  update public.task_coordination set lease_id = claim, lease_until = now() + interval '30 minutes' where task_id = task_key;
  if target.status = 'approved' then update public.tasks set status = 'in_progress' where id = task_key; end if;
  return claim;
end $$;

create function public.submit_coordinated_task(task_key uuid, claim uuid, outcome text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare target public.tasks;
begin
  select * into target from public.tasks where id = task_key for no key update;
  if target.id is null or auth.uid() is null or target.assigned_user_id is distinct from auth.uid()
    or not private.is_org_member(target.organization_id) then raise insufficient_privilege; end if;
  update public.task_coordination set result_by = auth.uid(), lease_id = null, lease_until = null
    where task_id = task_key and lease_id = claim and lease_until > now();
  if not found or target.status <> 'in_progress' then raise sqlstate 'PT409' using message = 'Task claim is stale'; end if;
  update public.tasks set status = 'in_review', result = outcome where id = task_key;
  return true;
end $$;

create function private.guard_coordination() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'in_progress' and exists (
    select 1 from public.task_dependencies d join public.tasks t on t.id = d.depends_on
      where d.task_id = new.id and t.status <> 'completed'
  ) then raise sqlstate 'PT409' using message = 'Task dependencies are unfinished'; end if;
  if old.assigned_user_id is distinct from new.assigned_user_id and exists (
    select 1 from public.task_coordination where task_id = new.id and lease_until > now()
  ) then raise sqlstate 'PT409' using message = 'Release the execution lease before reassigning'; end if;
  if current_user = 'authenticated' and new.status in ('in_progress','in_review') and exists (
    select 1 from public.task_coordination where task_id = new.id
  ) then raise sqlstate 'PT409' using message = 'Use the coordinated task claim or result endpoint'; end if;
  return new;
end $$;
create trigger guard_coordination before update of status, assigned_user_id on public.tasks
  for each row when (old.status is distinct from new.status or old.assigned_user_id is distinct from new.assigned_user_id) execute function private.guard_coordination();

create function private.bind_cloud_lease() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.task_id is null then return new; end if;
  perform private.require_dependencies(new.task_id);
  if exists (select 1 from public.task_coordination where task_id = new.task_id) then
    update public.task_coordination set lease_id = new.id, lease_until = new.expires_at
      where task_id = new.task_id and (lease_until is null or lease_until <= now());
    if not found then raise sqlstate 'PT409' using message = 'Task already has an execution lease'; end if;
  end if;
  return new;
end $$;
create trigger bind_cloud_lease before insert on public.agent_runs
  for each row execute function private.bind_cloud_lease();

create function private.finish_cloud_lease() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target public.tasks;
  original_actor text;
begin
  if new.task_id is null or not exists (
    select 1 from public.task_coordination where task_id = new.task_id and lease_id = new.id
  ) then return new; end if;
  select * into target from public.tasks where id = new.task_id for no key update;
  update public.task_coordination set lease_id = null, lease_until = null,
    execution_run_id = case when new.status = 'completed' then new.id else execution_run_id end,
    result_by = case when new.status = 'completed' then new.initiated_by else result_by end
    where task_id = new.task_id and lease_id = new.id;
  if not found then return new; end if;
  if new.status = 'completed' and target.assigned_user_id = new.initiated_by
    and target.status in ('approved','in_progress') then
    original_actor := current_setting('request.jwt.claim.sub',true);
    perform set_config('request.jwt.claim.sub',new.initiated_by::text,true);
    if target.status = 'approved' then update public.tasks set status = 'in_progress' where id = target.id; end if;
    update public.tasks set status = 'in_review', result = new.result where id = target.id;
    perform set_config('request.jwt.claim.sub',coalesce(original_actor,''),true);
  end if;
  return new;
end $$;
create trigger finish_cloud_lease after update of status on public.agent_runs
  for each row when (old.status is distinct from new.status and new.status in ('completed','failed','cancelled'))
  execute function private.finish_cloud_lease();

revoke all on function public.link_task_dependency(uuid,uuid), public.claim_coordinated_task(uuid),
  public.submit_coordinated_task(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.link_task_dependency(uuid,uuid), public.claim_coordinated_task(uuid),
  public.submit_coordinated_task(uuid,uuid,text) to authenticated;

create function public.propose_task_followup(task_key uuid, headline text, evidence text, handoff uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  target public.tasks;
  proposal uuid;
begin
  select * into target from public.tasks where id = task_key;
  if target.id is null or not private.is_org_member(target.organization_id) or auth.uid() is null
    or (target.creator_user_id is distinct from auth.uid() and target.assigned_user_id is distinct from auth.uid()
        and not private.can_manage_org(target.organization_id)) then raise insufficient_privilege; end if;
  if target.status not in ('in_review','completed') then
    raise sqlstate 'PT409' using message = 'Submit results before proposing follow-up work';
  end if;
  if handoff is not null and not exists (
    select 1 from public.memberships where organization_id = target.organization_id and user_id = handoff
  ) then raise insufficient_privilege; end if;
  if length(headline) not between 5 and 200 or length(evidence) not between 12 and 2000 then
    raise check_violation;
  end if;
  proposal := private.propose_from_evidence(target.organization_id,target.project_id,auth.uid(),
    headline,'Reported unresolved follow-up: ' || evidence || E'\nPrevious result: ' || left(target.result,600),
    null,null,target.id);
  if proposal is not null and handoff is not null then
    update public.task_coordination set suggested_user_id = handoff where task_id = proposal;
  end if;
  return proposal;
end $$;
revoke all on function public.propose_task_followup(uuid,text,text,uuid) from public, anon, authenticated;
grant execute on function public.propose_task_followup(uuid,text,text,uuid) to authenticated;

create function private.evaluate_task_result() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.task_coordination where task_id = new.id) then
    perform private.propose_from_evidence(new.organization_id,new.project_id,new.assigned_user_id,
      'Follow up: ' || new.title,left(new.result,3000),null,null,new.id);
  end if;
  return new;
end $$;
create trigger evaluate_task_result after update of status on public.tasks
  for each row when (old.status is distinct from new.status and new.status = 'in_review')
  execute function private.evaluate_task_result();
