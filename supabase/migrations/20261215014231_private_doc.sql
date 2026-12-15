-- ── private_doc ───────────────────────────────────────────────────────────
-- Texts this deployment serves that must not live in the public repository:
-- one row per named document. The first is `goon-voice`, the members' full
-- goon voice, which MCP `get_goon_voice` serves to a member of Goonswarm
-- Federation in place of the public docs/goon-voice-SKILL.md.
--
-- The text never comes through a migration (the repository is public). It is
-- loaded by `pnpm run private-doc -- <name> <file>` on the owner's machine.
--
-- PRIVATE. RLS is on with no policy, and anon/authenticated hold no grant, so
-- the only reader is the service role, which the MCP tool uses only after it
-- checked the caller's alliance.
create table public.private_doc (
  name       text primary key check (name ~ '^[a-z0-9][a-z0-9-]*$'),
  body       text not null,
  updated_at timestamptz not null default now()
);

alter table public.private_doc enable row level security;
revoke all on public.private_doc from public, anon, authenticated;
grant select, insert, update, delete on public.private_doc to service_role;
