create table public.slack_oauth_states (
  digest text primary key,
  organization_id uuid not null references public.organizations(id),
  actor uuid not null references public.users(id),
  expires_at timestamptz not null default now() + interval '10 minutes'
);
create table public.slack_installations (
  workspace text primary key,
  organization_id uuid not null unique references public.organizations(id),
  bot_user text not null,
  bot_token text,
  unique (workspace, organization_id)
);
create table public.slack_control_events (
  id text primary key,
  received_at timestamptz not null default now()
);
create table public.slack_channels (
  workspace text not null,
  channel text not null,
  organization_id uuid not null,
  project_id uuid not null,
  connected_by uuid not null references public.users(id),
  active boolean not null default true,
  primary key (workspace, channel),
  foreign key (workspace, organization_id) references public.slack_installations(workspace, organization_id),
  foreign key (organization_id, project_id) references public.projects(organization_id,id)
);
create table public.slack_users (
  workspace text not null,
  external_user text not null,
  organization_id uuid not null,
  user_id uuid not null,
  primary key (workspace, external_user),
  foreign key (workspace, organization_id) references public.slack_installations(workspace, organization_id),
  foreign key (organization_id, user_id) references public.memberships(organization_id,user_id) on delete cascade
);

create table public.ingestion_batches (
  id uuid primary key,
  organization_id uuid not null,
  project_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 minutes',
  claimed boolean not null default false,
  finished boolean not null default false,
  foreign key (organization_id, project_id) references public.projects(organization_id,id),
  unique (organization_id,project_id,id)
);
create index ingestion_batch_budget on public.ingestion_batches(project_id,created_at);
create unique index ingestion_one_batch_per_project
  on public.ingestion_batches(organization_id, project_id) where not finished;

create table public.ingestion_events (
  source text not null check (source ~ '^[a-z][a-z0-9_]{1,30}$'),
  external_id text not null,
  organization_id uuid not null,
  project_id uuid not null,
  stream text not null,
  author text,
  author_user_id uuid references public.users(id) on delete set null,
  actor uuid not null references public.users(id),
  occurred_at timestamptz not null,
  source_url text not null,
  body text not null check (length(body) between 1 and 1500),
  received_at timestamptz not null default now(),
  batch_id uuid,
  status text not null default 'pending' check (status in ('pending','processing','processed','failed','revoked')),
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  primary key (source, external_id),
  foreign key (organization_id, project_id) references public.projects(organization_id,id),
  foreign key (organization_id, project_id, batch_id) references public.ingestion_batches(organization_id,project_id,id)
);
create index ingestion_pending on public.ingestion_events(organization_id,project_id,available_at,received_at) where status = 'pending';
create index ingestion_batch_events on public.ingestion_events(batch_id) where batch_id is not null;
create index ingestion_slack_stream on public.ingestion_events(stream text_pattern_ops) where source = 'slack' and status in ('pending','processing');
create table public.ingestion_findings (
  organization_id uuid not null,
  project_id uuid not null,
  fingerprint text not null,
  primary key (organization_id,project_id,fingerprint),
  foreign key (organization_id, project_id) references public.projects(organization_id,id)
);
do $$
declare name text;
begin
  foreach name in array array['slack_oauth_states','slack_installations','slack_control_events','slack_channels','slack_users',
    'ingestion_batches','ingestion_events','ingestion_findings'] loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant select, insert, update, delete on public.%I to service_role', name);
  end loop;
end $$;
grant insert on public.tasks, public.task_context to service_role;

create function public.ingest_slack_message(workspace_id text, channel_id text, event_id text, thread_id text,
  author_id text, occurred timestamptz, url text, message text) returns uuid
language plpgsql set search_path = '' as $$
declare channel public.slack_channels;
begin
  perform 1 from public.slack_installations where workspace = workspace_id and bot_token is not null for share;
  if not found then return null; end if;
  select * into channel from public.slack_channels c where c.workspace = workspace_id and c.channel = channel_id and c.active for share;
  if not found then return null; end if;
  insert into public.ingestion_events (source,external_id,organization_id,project_id,stream,author,author_user_id,actor,occurred_at,source_url,body)
    select 'slack', event_id, channel.organization_id, channel.project_id, workspace_id || '/' || channel_id || '/' || thread_id,
      author_id, u.user_id, channel.connected_by, occurred, url, message
      from (select 1) seed left join public.slack_users u on u.workspace = workspace_id and u.external_user = author_id
    on conflict do nothing;
  return channel.project_id;
end $$;

create function public.disconnect_slack(workspace_id text, channel_id text, control_id text) returns void
language plpgsql set search_path = '' as $$
begin
  if control_id is not null then
    insert into public.slack_control_events(id) values(control_id) on conflict do nothing;
    if not found then return; end if;
  end if;
  if channel_id is null then
    update public.slack_installations set bot_token = null where workspace = workspace_id;
  end if;
  update public.slack_channels set active = false where workspace = workspace_id and (channel_id is null or channel = channel_id);
  update public.ingestion_events set status = 'revoked', body = '[disconnected]'
    where source = 'slack' and status in ('pending','processing')
      and starts_with(stream, workspace_id || '/' || coalesce(channel_id || '/', ''));
end $$;

create function private.queue_github_context() returns trigger
language plpgsql set search_path = '' as $$
declare gh jsonb := new.source->'github';
begin
  if gh ? 'deliveryId' then
    insert into public.ingestion_events (source,external_id,organization_id,project_id,stream,author,actor,occurred_at,source_url,body)
    values ('github', gh->>'deliveryId',new.organization_id,new.project_id,gh->>'repositoryId',gh#>>'{author,login}',
      new.author_user_id, coalesce((gh->>'timestamp')::timestamptz,new.created_at), gh->>'url',left(new.title || E'\n' || new.content,1500))
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger queue_github_context after insert on public.context
  for each row when (new.source ? 'github') execute function private.queue_github_context();

create function public.reserve_ingestion(project_key uuid, job_key uuid) returns boolean
language plpgsql set search_path = '' as $$
declare org uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(project_key::text, 73));
  select organization_id into org from public.projects where id = project_key;
  if org is null then return false; end if;
  with expired as (
    update public.ingestion_batches set finished = true
      where project_id = project_key and not finished and expires_at <= now() returning id
  )
  update public.ingestion_events e set batch_id = null,
    status = case when attempts >= 3 then 'failed' else 'pending' end
    from expired where e.batch_id = expired.id and e.status = 'processing';
  if (select count(*) from public.ingestion_batches where project_id = project_key
      and created_at > now() - interval '1 hour') >= 12 or
    exists (select 1 from public.ingestion_batches where project_id = project_key and not finished) or
    not exists (select 1 from public.ingestion_events where project_id = project_key and status = 'pending' and available_at <= now()) then
    return false;
  end if;
  insert into public.ingestion_batches(id,organization_id,project_id) values(job_key,org,project_key);
  return true;
end $$;

create function public.claim_ingestion(job_key uuid) returns setof public.ingestion_events
language plpgsql set search_path = '' as $$
declare batch public.ingestion_batches;
begin
  update public.ingestion_batches set claimed = true where id = job_key and not claimed and not finished and expires_at > now()
    returning * into batch;
  if not found then return; end if;
  return query with first_event as (
    select source,stream from public.ingestion_events where project_id = batch.project_id and status = 'pending'
      and available_at <= now() order by received_at,external_id limit 1
  ), selected as (
    select e.source,e.external_id from public.ingestion_events e join first_event f using(source,stream)
      where e.project_id = batch.project_id and e.status = 'pending' and e.available_at <= now()
      order by e.occurred_at,e.external_id limit 12 for update of e skip locked
  )
  update public.ingestion_events e set status = 'processing', batch_id = batch.id, attempts = attempts + 1
    from selected s where e.source = s.source and e.external_id = s.external_id returning e.*;
  if not found then update public.ingestion_batches set finished = true where id = job_key; end if;
end $$;

create function public.finish_ingestion(job_key uuid, findings jsonb, failed boolean) returns uuid
language plpgsql set search_path = '' as $$
declare
  batch public.ingestion_batches;
  item jsonb;
  record_id uuid;
  task_id uuid;
begin
  update public.ingestion_batches set finished = true where id = job_key and not finished and expires_at > now()
    returning * into batch;
  if not found then return null; end if;

  perform 1 from public.ingestion_events where batch_id = job_key order by external_id for update;
  if failed or exists (select 1 from public.ingestion_events where batch_id = job_key and status = 'revoked') then
    update public.ingestion_events set status = case when attempts >= 3 then 'failed' else 'pending' end,
      available_at = now() + interval '30 seconds', batch_id = null where batch_id = job_key and status = 'processing';
    return batch.project_id;
  end if;
  if not batch.claimed then return batch.project_id; end if;

  for item in select value from jsonb_array_elements(findings) loop
    insert into public.ingestion_findings values (batch.organization_id,batch.project_id,item->>'fingerprint') on conflict do nothing;
    if not found then continue; end if;
    insert into public.context(organization_id,project_id,author_user_id,type,title,content,source)
      values (batch.organization_id,batch.project_id,(item->>'actor')::uuid,item->>'type',item->>'title',item->>'content',item->'source')
      returning id into record_id;
    if item ? 'task' then
      insert into public.tasks(organization_id,project_id,creator_user_id,title,description,acceptance_criteria)
        values (batch.organization_id,batch.project_id,(item->>'actor')::uuid,item#>>'{task,title}',item#>>'{task,description}',item#>>'{task,acceptanceCriteria}')
        returning id into task_id;
      insert into public.task_context(organization_id,project_id,task_id,context_id)
        values (batch.organization_id,batch.project_id,task_id,record_id);
    end if;
  end loop;
  update public.ingestion_events set status = 'processed', body = '[processed]' where batch_id = job_key and status = 'processing';
  return batch.project_id;
end $$;

revoke all on function public.ingest_slack_message(text,text,text,text,text,timestamptz,text,text),
  public.disconnect_slack(text,text,text), public.reserve_ingestion(uuid,uuid), public.claim_ingestion(uuid), public.finish_ingestion(uuid,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.ingest_slack_message(text,text,text,text,text,timestamptz,text,text),
  public.disconnect_slack(text,text,text), public.reserve_ingestion(uuid,uuid), public.claim_ingestion(uuid), public.finish_ingestion(uuid,jsonb,boolean)
  to service_role;

create function private.protect_intelligence_context() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and
    (new.source ? 'intelligence' or (tg_op = 'UPDATE' and old.source ? 'intelligence')) then
    raise insufficient_privilege using message = 'Intelligence provenance is managed by the integration';
  end if;
  return new;
end $$;

create trigger intelligence_context_provenance before insert or update on public.context
  for each row execute function private.protect_intelligence_context();

create function private.revoke_github_ingestion() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.ingestion_events set status = 'revoked', body = '[disconnected]'
    where source = 'github' and stream = new.repository_id::text and status in ('pending','processing')
      and organization_id = new.organization_id and project_id = new.project_id;
  return new;
end $$;
create trigger github_ingestion_revocation after update of active on public.github_repositories
  for each row when (old.active and not new.active) execute function private.revoke_github_ingestion();
