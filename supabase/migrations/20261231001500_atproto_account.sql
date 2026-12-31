-- Sign in with Bluesky (atproto OAuth) as an auth method (docs/atproto-auth.md).
--
-- atproto_account links a Supabase account to one atproto identity, keyed on
-- its DID (never the handle, which the owner can change). Written only by the
-- server (service role) after a verified OAuth callback; owners read their own
-- row from settings. handle and pds_url are display-only, refreshed on each
-- sign-in.
--
-- atproto_oauth_state and atproto_oauth_session are the two key-value stores
-- @atproto/oauth-client-node asks for. They hold DPoP private keys and the
-- tokens bound to them, so they are service-role only: RLS on, no policy, no
-- anon/authenticated grant (the esi_etag shape).

create table public.atproto_account (
  did text primary key check (did ~ '^did:(plc|web):'),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  handle text,
  pds_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.atproto_account enable row level security;
create policy "Users read own atproto link"
  on public.atproto_account
  for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select on public.atproto_account to authenticated;
grant all    on public.atproto_account to service_role;

create table public.atproto_oauth_state (
  key text primary key,
  value jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.atproto_oauth_state enable row level security;
revoke all on public.atproto_oauth_state from anon, authenticated;
grant all on public.atproto_oauth_state to service_role;

create table public.atproto_oauth_session (
  did text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.atproto_oauth_session enable row level security;
revoke all on public.atproto_oauth_session from anon, authenticated;
grant all on public.atproto_oauth_session to service_role;

-- anon-sweep must not delete an anonymous account that a Bluesky link has made
-- real, exactly as it spares a GICE link.
create or replace function public.sweepable_anonymous_users(
  older_than interval default interval '30 days',
  max_rows integer default 500
)
returns setof uuid
language sql
security definer
set search_path = public, auth, pg_temp
as $$
  select u.id
  from auth.users u
  where u.is_anonymous
    and u.created_at < now() - older_than
    and not exists (select 1 from public.registration r where r.user_id = u.id)
    and not exists (select 1 from public.gice_account g where g.user_id = u.id)
    and not exists (select 1 from public.atproto_account a where a.user_id = u.id)
    and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider <> 'anonymous')
  order by u.created_at
  limit max_rows;
$$;

revoke execute on function public.sweepable_anonymous_users(interval, integer) from public, anon, authenticated;
grant   execute on function public.sweepable_anonymous_users(interval, integer) to service_role;
