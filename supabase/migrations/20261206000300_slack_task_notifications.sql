alter table public.slack_installations add column task_notifications boolean not null default false;

create table public.slack_task_notifications (
  task_id uuid primary key references public.tasks(id) on delete cascade,
  workspace text not null,
  channel text not null,
  thread_ts text not null check (thread_ts ~ '^[0-9]{10}\.[0-9]{6}$'),
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','cancelled')),
  created_at timestamptz not null default now(),
  foreign key (workspace,channel) references public.slack_channels(workspace,channel) on delete cascade
);
create index slack_task_notifications_pending on public.slack_task_notifications(created_at,task_id) where status='pending';
alter table public.slack_task_notifications enable row level security;
revoke all on public.slack_task_notifications from public, anon, authenticated;
grant select, update on public.slack_task_notifications to service_role;

create function private.queue_slack_task_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.slack_task_notifications(task_id,workspace,channel,thread_ts)
  select new.task_id, channel.workspace, channel.channel,
    case when split_part(event.stream,'/',3) = 'channel'
      then substring(event.source_url from '/p([0-9]{10})[0-9]{6}$') || '.' || right(event.source_url,6)
      else split_part(event.stream,'/',3) end
  from public.context context
  join public.tasks task on task.id = new.task_id and task.status = 'proposed'
  join public.ingestion_events event on event.source = 'slack'
    and event.external_id = context.source#>>'{intelligence,evidence,0,eventId}'
    and event.organization_id = new.organization_id and event.project_id = new.project_id
  join public.slack_channels channel on channel.workspace = split_part(event.stream,'/',1)
    and channel.channel = split_part(event.stream,'/',2) and channel.project_id = new.project_id
    and channel.organization_id = new.organization_id and channel.active
  join public.slack_installations installation on installation.workspace = channel.workspace
    and installation.task_notifications and installation.bot_token is not null
  where context.id = new.context_id and context.source#>>'{intelligence,kind}' = 'action'
    and context.source#>>'{intelligence,evidence,0,source}' = 'slack'
    and event.status = 'processing'
    and (split_part(event.stream,'/',3) ~ '^[0-9]{10}\.[0-9]{6}$'
      or (split_part(event.stream,'/',3) = 'channel' and event.source_url ~ '/p[0-9]{16}$'))
  on conflict do nothing;
  return new;
end $$;
revoke all on function private.queue_slack_task_notification() from public;
create trigger queue_slack_task_notification after insert on public.task_context
for each row execute function private.queue_slack_task_notification();
