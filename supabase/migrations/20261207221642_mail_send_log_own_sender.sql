-- mail_send_log: the sender is a character of the account, in the database.
--
-- Every EVE mail this deployment sends is a mail_send_log row first (queued by
-- MCP send_mail and the industry-project thank-you mail, or pending from
-- `pnpm run mail-send`), and the ESI call is made as that row's
-- registration_id. Until now only src/app/mail/lib.ts (`admit`) held the
-- rule that the registration is one of the row's account's own characters.
-- This trigger holds it for every writer, so no code path, present or future,
-- can record a mail to be sent as someone else's character:
--
--   * on insert, the registration belongs to the row's user_id, has a
--     character, and holds a token carrying esi-mail.send_mail.v1 — a
--     character the account has logged in with and granted the send scope;
--   * on update, the sender and the draft cannot change: user_id,
--     registration_id, request_id, recipients, subject, body, approved_cost
--     and source are fixed at insert. Only the outcome columns move (status,
--     mail_id, error, finished_at), so a queued row cannot be redirected to
--     another character, or rewritten, before the cron sends it.
--
-- Invoker rights: only the service role writes this table (authenticated has
-- select alone), and it reads registration and token without RLS.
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
