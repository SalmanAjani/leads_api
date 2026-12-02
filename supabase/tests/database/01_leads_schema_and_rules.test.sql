begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(20);

-- ---------------------------------------------------------------------------
-- 1. Duplicate-lead partial unique index (leads_active_phone_unique_idx)
-- ---------------------------------------------------------------------------

select lives_ok(
  $$
    insert into public.leads (id, name, phone, source)
    values (
      '10000000-0000-4000-8000-000000000001',
      'Active Lead One',
      '+14165550101',
      'website'
    );
  $$,
  'allows inserting a lead with a valid normalized phone number'
);

select throws_ok(
  $$
    insert into public.leads (id, name, phone, source)
    values (
      '10000000-0000-4000-8000-000000000002',
      'Duplicate Active Lead',
      '+14165550101',
      'phone'
    );
  $$,
  '23505',
  null,
  'rejects a second active lead with the same phone number (23505)'
);

select lives_ok(
  $$
    update public.leads
    set status = 'closed_won'
    where id = '10000000-0000-4000-8000-000000000001';

    insert into public.leads (id, name, phone, source)
    values (
      '10000000-0000-4000-8000-000000000003',
      'Re-opened Lead After Won',
      '+14165550101',
      'referral'
    );
  $$,
  'allows a new active lead with the same phone after prior lead is closed_won'
);

select lives_ok(
  $$
    update public.leads
    set status = 'closed_lost'
    where id = '10000000-0000-4000-8000-000000000003';

    insert into public.leads (id, name, phone, source)
    values (
      '10000000-0000-4000-8000-000000000004',
      'Re-opened Lead After Lost',
      '+14165550101',
      'instagram'
    );
  $$,
  'allows a new active lead with the same phone after prior lead is closed_lost'
);

select lives_ok(
  $$
    insert into public.leads (id, name, phone, source)
    values (
      '10000000-0000-4000-8000-000000000005',
      'Different Phone Lead',
      '+14165550102',
      'facebook'
    );
  $$,
  'allows separate active leads for different phone numbers'
);

-- ---------------------------------------------------------------------------
-- 2. Status transitions and transaction atomicity (update_lead_with_note)
-- ---------------------------------------------------------------------------

select is(
  (public.update_lead_with_note(
    '10000000-0000-4000-8000-000000000004'::uuid,
    'contacted',
    null
  ) -> 'lead' ->> 'status'),
  'contacted',
  'permits transition from new to contacted'
);

select is(
  (public.update_lead_with_note(
    '10000000-0000-4000-8000-000000000004'::uuid,
    'qualified',
    null
  ) -> 'lead' ->> 'status'),
  'qualified',
  'permits transition from contacted to qualified'
);

select is(
  (
    with res as (
      select public.update_lead_with_note(
        '10000000-0000-4000-8000-000000000004'::uuid,
        'closed_won',
        'Signed purchase agreement'
      ) as payload
    )
    select (
      (payload -> 'lead' ->> 'status') = 'closed_won'
      and (payload -> 'note' ->> 'content') = 'Signed purchase agreement'
      and exists (
        select 1
        from public.lead_notes
        where lead_id = '10000000-0000-4000-8000-000000000004'
          and content = 'Signed purchase agreement'
      )
    )
    from res
  ),
  true,
  'applies combined status transition (qualified -> closed_won) and note atomically'
);

select throws_ok(
  $$
    select public.update_lead_with_note(
      '10000000-0000-4000-8000-000000000004'::uuid,
      'new',
      null
    );
  $$,
  'P0422',
  null,
  'rejects transitioning a closed_won lead to another status (P0422)'
);

select throws_ok(
  $$
    select public.update_lead_with_note(
      '10000000-0000-4000-8000-000000000003'::uuid,
      'contacted',
      null
    );
  $$,
  'P0422',
  null,
  'rejects transitioning a closed_lost lead to another status (P0422)'
);

select is(
  (public.update_lead_with_note(
    '10000000-0000-4000-8000-000000000004'::uuid,
    'closed_won',
    null
  ) -> 'lead' ->> 'status'),
  'closed_won',
  'permits specifying the current status as a no-op'
);

select throws_ok(
  $$
    select public.update_lead_with_note(
      '99999999-9999-4999-8999-999999999999'::uuid,
      'contacted',
      null
    );
  $$,
  'P0002',
  null,
  'raises P0002 when the target lead does not exist'
);

-- Atomicity check: seed a baseline note on lead ...0005 (status = new),
-- attempt an invalid combined update (new -> closed_won + note), and verify
-- neither status nor notes changed.
select lives_ok(
  $$
    select public.update_lead_with_note(
      '10000000-0000-4000-8000-000000000005'::uuid,
      null,
      'Baseline note'
    );
  $$,
  'seeds a baseline note on an active lead'
);

select throws_ok(
  $$
    select public.update_lead_with_note(
      '10000000-0000-4000-8000-000000000005'::uuid,
      'closed_won',
      'Must not be persisted'
    );
  $$,
  'P0422',
  null,
  'rejects invalid combined update (new -> closed_won + note) with P0422'
);

select is(
  (
    select status = 'new'
      and (
        select count(*)
        from public.lead_notes
        where lead_id = '10000000-0000-4000-8000-000000000005'
      ) = 1
    from public.leads
    where id = '10000000-0000-4000-8000-000000000005'
  ),
  true,
  'failed combined update leaves lead status and existing notes unchanged'
);

-- ---------------------------------------------------------------------------
-- 3. Database security (RLS and RPC execution privileges)
-- ---------------------------------------------------------------------------

select is(
  (
    select relrowsecurity
    from pg_class
    where oid = 'public.leads'::regclass
  ),
  true,
  'RLS is enabled on public.leads'
);

select is(
  (
    select relrowsecurity
    from pg_class
    where oid = 'public.lead_notes'::regclass
  ),
  true,
  'RLS is enabled on public.lead_notes'
);

select is(
  (
    select count(*)::int
    from pg_policies
    where schemaname = 'public'
      and tablename in ('leads', 'lead_notes')
  ),
  0,
  'no permissive public/anonymous policies exist on leads or lead_notes'
);

select is(
  has_function_privilege(
    'anon',
    'public.update_lead_with_note(uuid, text, text)',
    'EXECUTE'
  ),
  false,
  'anon role cannot execute update_lead_with_note'
);

select is(
  (
    has_function_privilege(
      'authenticated',
      'public.update_lead_with_note(uuid, text, text)',
      'EXECUTE'
    ) = false
    and has_function_privilege(
      'service_role',
      'public.update_lead_with_note(uuid, text, text)',
      'EXECUTE'
    ) = true
  ),
  true,
  'authenticated cannot execute update_lead_with_note while service_role can'
);

select * from finish();

rollback;
