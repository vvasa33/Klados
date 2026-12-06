create table public.developer_profiles (
  organization_id uuid not null,
  user_id uuid not null,
  routing_enabled boolean not null default false,
  revision bigint not null default 0,
  primary key (organization_id, user_id),
  foreign key (organization_id, user_id) references public.memberships on delete cascade
);

create table public.developer_profile_facts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  project_id uuid,
  kind text not null,
  value text not null,
  fact_key text not null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, user_id) references public.developer_profiles on delete cascade,
  foreign key (organization_id, project_id) references public.projects (organization_id, id) on delete cascade,
  unique nulls not distinct (organization_id, user_id, project_id, kind, fact_key),
  check (
    (kind = 'detail' and project_id is null and fact_key = '' and value in ('concise', 'balanced', 'detailed'))
    or (kind = 'format' and project_id is null and fact_key = '' and value in ('prose', 'bullets', 'steps'))
    or (kind = 'work_area' and length(value) between 1 and 80 and length(fact_key) between 1 and 80)
  )
);

alter table public.developer_profiles enable row level security;
alter table public.developer_profile_facts enable row level security;
revoke all on public.developer_profiles, public.developer_profile_facts from public, anon, authenticated;
grant select on public.developer_profiles, public.developer_profile_facts to authenticated;

create policy developer_profiles_self on public.developer_profiles for select to authenticated
using (user_id = (select auth.uid()) and private.is_org_member(organization_id));
create policy developer_profile_facts_self on public.developer_profile_facts for select to authenticated
using (user_id = (select auth.uid()) and private.is_org_member(organization_id));

create function private.profile_phrase(value text) returns text
language sql immutable strict set search_path = '' as $$
  select trim(regexp_replace(lower(value), '[^[:alnum:]]+', ' ', 'g'))
$$;
revoke all on function private.profile_phrase(text) from public;

create function public.change_developer_profile(org uuid, action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  kind_arg text := args->>'kind';
  value_arg text := trim(args->>'value');
  project_arg uuid := (args->>'projectId')::uuid;
  result_id uuid;
begin
  if not private.is_org_member(org) then
    raise insufficient_privilege using message = 'Workspace membership is required';
  end if;

  if action = 'reset' then
    delete from public.developer_profiles where organization_id = org and user_id = actor;
    return jsonb_build_object('reset', true);
  end if;

  insert into public.developer_profiles (organization_id, user_id)
  values (org, actor) on conflict do nothing;

  -- Serialize edits, reset and suggestion application on the same owner row.
  perform 1 from public.developer_profiles where organization_id = org and user_id = actor for update;

  case action
    when 'remember' then
      insert into public.developer_profile_facts (organization_id, user_id, project_id, kind, value, fact_key)
      values (org, actor, project_arg, kind_arg, value_arg, case when kind_arg = 'work_area' then private.profile_phrase(value_arg) else '' end)
      on conflict (organization_id, user_id, project_id, kind, fact_key) do update set value = excluded.value
      returning id into result_id;
    when 'forget' then
      delete from public.developer_profile_facts where organization_id = org and user_id = actor
        and id = (args->>'factId')::uuid returning id into result_id;
    when 'routing' then
      update public.developer_profiles set routing_enabled = (args->>'enabled')::boolean
      where organization_id = org and user_id = actor;
      return jsonb_build_object('enabled', (args->>'enabled')::boolean);
    else
      raise sqlstate '23514' using message = 'Invalid profile operation';
  end case;

  if result_id is not null then
    update public.developer_profiles set revision = revision + 1
    where organization_id = org and user_id = actor;
  end if;
  return jsonb_build_object('factId', result_id);
end
$$;
revoke all on function public.change_developer_profile(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.change_developer_profile(uuid,text,jsonb) to authenticated;

create index active_tasks_by_assignee on public.tasks (organization_id, assigned_user_id)
where status in ('approved', 'in_progress', 'in_review');

create function public.recommend_task_assignees(task_key uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  target public.tasks;
  title_phrase text;
  description_phrase text;
  result jsonb;
begin
  select * into target from public.tasks where id = task_key;
  if target.id is null or not private.is_org_member(target.organization_id)
    or (target.creator_user_id is distinct from auth.uid() and not private.can_manage_org(target.organization_id)) then
    raise insufficient_privilege using message = 'Task assignment permission is required';
  end if;
  if target.status not in ('proposed', 'approved') then
    raise sqlstate 'PT409' using message = 'Task is no longer assignable';
  end if;
  title_phrase := ' ' || private.profile_phrase(target.title) || ' ';
  description_phrase := ' ' || private.profile_phrase(target.description) || ' ';

  select coalesce(jsonb_agg(jsonb_build_object('userId', ranked.user_id, 'displayName', ranked.display_name,
    'activeTaskCount', ranked.active_count) order by ranked.fit desc, ranked.active_count, ranked.user_id), '[]'::jsonb)
  into result from (
    select f.user_id, u.display_name, count(distinct f.fact_key) as fit, (
      select count(*) from public.tasks active
      where active.organization_id = target.organization_id and active.assigned_user_id = f.user_id
        and active.status in ('approved', 'in_progress', 'in_review')
    ) as active_count
    from public.developer_profile_facts f
    join public.developer_profiles p using (organization_id, user_id)
    join public.users u on u.id = f.user_id
    where f.organization_id = target.organization_id and p.routing_enabled and f.kind = 'work_area'
      and (f.project_id is null or f.project_id = target.project_id)
      and (strpos(title_phrase, ' ' || f.fact_key || ' ') > 0 or strpos(description_phrase, ' ' || f.fact_key || ' ') > 0)
    group by f.user_id, u.display_name
    order by fit desc, active_count, f.user_id
    limit 5
  ) ranked;
  return result;
end
$$;
revoke all on function public.recommend_task_assignees(uuid) from public, anon, authenticated;
grant execute on function public.recommend_task_assignees(uuid) to authenticated;
