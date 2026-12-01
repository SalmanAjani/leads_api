-- 001_create_leads.sql
-- Initial schema for the Lead Management REST API.

create table public.leads (
  id uuid not null default gen_random_uuid(),
  name text not null,
  -- Validated and normalized Canadian phone number in E.164 format (e.g. +14165550123).
  phone text not null,
  email text,
  source text not null,
  -- Lead budget in CAD; null when unspecified.
  budget numeric,
  looking_for text,
  status text not null default 'new',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint leads_pkey primary key (id),
  constraint leads_source_check check (
    source in ('website', 'instagram', 'facebook', 'phone', 'referral')
  ),
  constraint leads_budget_non_negative_check check (
    budget is null or budget >= 0
  ),
  constraint leads_status_check check (
    status in ('new', 'contacted', 'qualified', 'closed_won', 'closed_lost')
  )
);

-- Notes are appended as separate immutable records rather than overwriting previous notes.
create table public.lead_notes (
  id uuid not null default gen_random_uuid(),
  lead_id uuid not null,
  content text not null,
  created_at timestamptz not null default now(),

  constraint lead_notes_pkey primary key (id),
  constraint lead_notes_lead_id_fkey foreign key (lead_id)
    references public.leads (id)
    on delete cascade
);

-- Allow at most one active (non-closed) lead per normalized phone number,
-- enforced atomically at the database level including under concurrent inserts.
create unique index leads_active_phone_unique_idx
  on public.leads (phone)
  where status not in ('closed_won', 'closed_lost');

-- Query indexes for filtering and keyset/cursor-friendly ordering.
create index leads_status_idx
  on public.leads (status);

create index leads_source_idx
  on public.leads (source);

create index leads_created_at_id_desc_idx
  on public.leads (created_at desc, id desc);

create index lead_notes_lead_id_created_at_id_desc_idx
  on public.lead_notes (lead_id, created_at desc, id desc);

-- Automatically refresh updated_at on every lead update.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger leads_set_updated_at
  before update on public.leads
  for each row
  execute function public.set_updated_at();

-- Enable RLS with no public/anonymous policies; server-side API routes access
-- these tables using the Supabase secret key.
alter table public.leads enable row level security;
alter table public.lead_notes enable row level security;
