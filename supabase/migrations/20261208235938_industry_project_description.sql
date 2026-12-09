-- The owner's markdown description of an industry project, drawn on the
-- project page (docs/industry-project/design.md). Null is no description.
alter table public.industry_project
  add column if not exists description text
    check (description is null or char_length(description) between 1 and 10000);
