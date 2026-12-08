-- SQL-level coverage for mail_send_log (docs/eve-mail.md "The send path"):
-- the rules Postgres enforces rather than the app does.
--
--   * an owner reads their own sends and nobody else's; anon reads nothing;
--   * `authenticated` can neither insert nor update — every write goes through
--     the service role, from src/app/mail/lib.ts, the only thing that sends;
--   * request_id is used once: the unique index refuses a reused key whatever
--     became of the first attempt, which is what keeps a retried send from
--     going out twice (the race the lib's own read cannot close);
--   * the sender is a character of the row's own account that holds a token
--     with the send grant, and the sender and the draft never change after
--     the insert (the mail_send_log_own_sender trigger) — so no writer can
--     record a mail to go out as another account's character.
--
-- Run against a THROWAWAY database from the repo root (it creates stand-in
-- tables named after the real ones): DATABASE_URL='postgresql://…/throwaway'
-- pnpm run test:sql. Everything runs in one transaction and rolls back.
begin;

do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

create table public.registration (
  id uuid primary key,
  user_id uuid,
  character_id bigint
);

create table public.token (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registration(id) on delete cascade,
  scope text[] not null default '{}'
);

-- The table under test, verbatim from the migration minus the auth.users FK.
create table public.mail_send_log (
  id              bigint generated always as identity primary key,
  user_id         uuid not null,
  registration_id uuid not null references public.registration(id) on delete cascade,
  request_id      uuid not null,
  recipients      jsonb not null,
  subject         text not null,
  body            text not null,
  approved_cost   bigint not null default 0,
  mail_id         bigint,
  source          text not null default 'cli',
  status          text not null check (status in ('queued', 'pending', 'ok', 'error')),
  error           text,
  created_at      timestamptz not null default now(),
  finished_at     timestamptz
);
create unique index mail_send_log_request_id_idx on public.mail_send_log (request_id);
create index mail_send_log_registration_idx on public.mail_send_log (registration_id, created_at desc);

alter table public.mail_send_log enable row level security;
create policy "Users read own mail sends"
  on public.mail_send_log
  for select
  to authenticated
  using (user_id = (select auth.uid()));

-- The trigger under test, verbatim from migration 20261207221642.
create or replace function public.mail_send_log_own_sender()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if not exists (
      select 1
      from public.registration r
      where r.id = new.registration_id
        and r.user_id = new.user_id
        and r.character_id is not null
    ) then
      raise exception 'mail_send_log: registration % is not a character of account %',
        new.registration_id, new.user_id
        using errcode = '42501';
    end if;
    if not exists (
      select 1
      from public.token t
      where t.registration_id = new.registration_id
        and t.scope @> array['esi-mail.send_mail.v1']
    ) then
      raise exception 'mail_send_log: registration % holds no token with the send grant',
        new.registration_id
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.user_id is distinct from old.user_id
    or new.registration_id is distinct from old.registration_id
    or new.request_id is distinct from old.request_id
    or new.recipients is distinct from old.recipients
    or new.subject is distinct from old.subject
    or new.body is distinct from old.body
    or new.approved_cost is distinct from old.approved_cost
    or new.source is distinct from old.source
  then
    raise exception 'mail_send_log: the sender and the draft of mail % cannot change', old.id
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger mail_send_log_own_sender
  before insert or update on public.mail_send_log
  for each row execute function public.mail_send_log_own_sender();

grant usage on schema public to anon, authenticated;
grant select on public.mail_send_log to authenticated;
grant all    on public.mail_send_log to service_role;

\set alice 'a0000000-0000-0000-0000-000000000000'
\set bob   'b0000000-0000-0000-0000-000000000000'
\set areg  '00000000-0000-0000-0000-0000000000aa'
\set breg  '00000000-0000-0000-0000-0000000000bb'
\set key   '22222222-2222-2222-2222-222222222222'
-- alice's second character: logged in, but without the send grant.
\set anogrant '00000000-0000-0000-0000-0000000000ac'
-- alice's third: a registration with no character yet.
\set anochar  '00000000-0000-0000-0000-0000000000ad'

insert into public.registration values
  (:'areg', :'alice', 90000010),
  (:'breg', :'bob', 90000020),
  (:'anogrant', :'alice', 90000011),
  (:'anochar', :'alice', null);
insert into public.token (registration_id, scope) values
  (:'areg', array['esi-assets.read_assets.v1', 'esi-mail.send_mail.v1']),
  (:'breg', array['esi-mail.send_mail.v1']),
  (:'anogrant', array['esi-mail.read_mail.v1']),
  (:'anochar', array['esi-mail.send_mail.v1']);

-- Written as the service role would: directly, no policy involved.
insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
values
  (:'alice', :'areg', :'key', '[{"recipient_id":90000001,"recipient_type":"character"}]', 'o7', 'fly safe', 'pending'),
  (:'bob',   :'breg', '33333333-3333-3333-3333-333333333333', '[{"recipient_id":98000001,"recipient_type":"corporation"}]', 'ops', 'form up', 'ok');

-- ── The owner reads their own sends, and only those ──────────────────────
set local role authenticated;
select set_config('test.uid', :'alice', true);

do $$
declare
  n int;
  other int;
begin
  select count(*) into n from public.mail_send_log;
  assert n = 1, format('alice should read exactly her one send, read %s', n);
  select count(*) into other from public.mail_send_log
    where user_id = 'b0000000-0000-0000-0000-000000000000';
  assert other = 0, 'alice read one of bob''s sends';
end $$;

-- An account with no sends reads none.
select set_config('test.uid', 'c0000000-0000-0000-0000-000000000000', true);
do $$
declare
  n int;
begin
  select count(*) into n from public.mail_send_log;
  assert n = 0, format('a third account read %s sends', n);
end $$;

-- ── authenticated cannot write ───────────────────────────────────────────
-- A browser session must never be able to record a send that did not happen,
-- nor flip a pending row to ok.
select set_config('test.uid', :'alice', true);
do $$
begin
  insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
  values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000aa',
          '44444444-4444-4444-4444-444444444444', '[]', 's', 'b', 'ok');
  raise exception 'authenticated inserted into mail_send_log';
exception when insufficient_privilege then
  null;
end $$;

do $$
begin
  update public.mail_send_log set status = 'ok', mail_id = 1;
  raise exception 'authenticated updated mail_send_log';
exception when insufficient_privilege then
  null;
end $$;

-- ── anon reads nothing ───────────────────────────────────────────────────
reset role;
set local role anon;
do $$
begin
  perform count(*) from public.mail_send_log;
  raise exception 'anon read mail_send_log';
exception when insufficient_privilege then
  null;
end $$;
reset role;

-- ── A request id is spent, whatever became of the attempt ────────────────
-- Checked while pending, after ok, and after error: the lib treats them alike.
do $$
declare
  st text;
begin
  foreach st in array array['queued', 'pending', 'ok', 'error'] loop
    update public.mail_send_log set status = st
      where request_id = '22222222-2222-2222-2222-222222222222';
    begin
      insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
      values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000aa',
              '22222222-2222-2222-2222-222222222222', '[]', 'again', 'again', 'pending');
      raise exception 'a reused request id was accepted while the first was %', st;
    exception when unique_violation then
      null;
    end;
  end loop;
end $$;

-- The key is global: another account cannot reuse it either.
do $$
begin
  insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
  values ('b0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000bb',
          '22222222-2222-2222-2222-222222222222', '[]', 'x', 'y', 'pending');
  raise exception 'another account reused the same request id';
exception when unique_violation then
  null;
end $$;

-- A fresh key is always available.
insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
values (:'alice', :'areg', '55555555-5555-5555-5555-555555555555', '[]', 'next', 'next', 'pending');

-- ── A queued row is accepted, and the owner reads it like any other ──────
-- MCP send_mail stores the draft 'queued'; the mail-queue-send cron sends it.
-- The owner can see what is waiting; nobody else can.
insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, source, status)
values (:'alice', :'areg', '77777777-7777-7777-7777-777777777777', '[]', 'later', 'later', 'mcp', 'queued');
set local role authenticated;
select set_config('test.uid', :'alice', true);
do $$
declare
  n int;
begin
  select count(*) into n from public.mail_send_log where status = 'queued';
  assert n = 1, format('alice should read her one queued mail, read %s', n);
end $$;
select set_config('test.uid', :'bob', true);
do $$
declare
  n int;
begin
  select count(*) into n from public.mail_send_log where status = 'queued';
  assert n = 0, format('bob read %s of alice''s queued mails', n);
end $$;
reset role;

-- ── The status is one of four ────────────────────────────────────────────
do $$
begin
  insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
  values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000aa',
          '66666666-6666-6666-6666-666666666666', '[]', 's', 'b', 'sent');
  raise exception 'a status outside queued/pending/ok/error was accepted';
exception when check_violation then
  null;
end $$;

-- ── The sender is a character of the row's own account ───────────────────
-- What every send path stores before ESI is called: alice cannot queue a mail
-- as bob's character, whatever code writes the row.
do $$
declare
  st text;
begin
  foreach st in array array['queued', 'pending'] loop
    begin
      insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
      values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000bb',
              gen_random_uuid(), '[{"recipient_id":90000001,"recipient_type":"character"}]', 's', 'b', st);
      raise exception 'a % row as another account''s character was accepted', st;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
end $$;

-- A registration with no character cannot send.
do $$
begin
  insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
  values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000ad',
          gen_random_uuid(), '[]', 's', 'b', 'queued');
  raise exception 'a registration with no character was accepted as a sender';
exception when insufficient_privilege then
  null;
end $$;

-- An own character without the send grant cannot send.
do $$
begin
  insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
  values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000ac',
          gen_random_uuid(), '[]', 's', 'b', 'queued');
  raise exception 'a character with no send grant was accepted as a sender';
exception when insufficient_privilege then
  null;
end $$;

-- Nor once its token is gone (the character unlinked its grant).
delete from public.token where registration_id = :'areg';
do $$
begin
  insert into public.mail_send_log (user_id, registration_id, request_id, recipients, subject, body, status)
  values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000aa',
          gen_random_uuid(), '[]', 's', 'b', 'queued');
  raise exception 'a character with no token was accepted as a sender';
exception when insufficient_privilege then
  null;
end $$;
insert into public.token (registration_id, scope) values (:'areg', array['esi-mail.send_mail.v1']);

-- ── A stored row keeps its sender and its draft ──────────────────────────
-- The queued row (77…) waits up to 10 minutes for the cron: it cannot be
-- turned into a mail from someone else, or a different mail.
do $$
declare
  change text;
begin
  foreach change in array array[
    'registration_id = ''00000000-0000-0000-0000-0000000000bb''',
    'user_id = ''b0000000-0000-0000-0000-000000000000''',
    'request_id = gen_random_uuid()',
    'recipients = ''[{"recipient_id":98000001,"recipient_type":"corporation"}]''',
    'subject = ''other''',
    'body = ''other''',
    'approved_cost = 1000000',
    'source = ''web'''
  ] loop
    begin
      execute format(
        'update public.mail_send_log set %s where request_id = ''77777777-7777-7777-7777-777777777777''',
        change
      );
      raise exception 'a stored row accepted: %', change;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
end $$;

-- The outcome still moves: claimed, then closed with ESI's answer.
update public.mail_send_log set status = 'pending'
  where request_id = '77777777-7777-7777-7777-777777777777';
update public.mail_send_log set status = 'ok', mail_id = 42, finished_at = now()
  where request_id = '77777777-7777-7777-7777-777777777777';
do $$
declare
  st text;
begin
  select status into st from public.mail_send_log
    where request_id = '77777777-7777-7777-7777-777777777777';
  assert st = 'ok', format('the queued row should have closed ok, is %s', st);
end $$;

rollback;
