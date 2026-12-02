-- 20261202132600_update_lead_rpc.sql
-- Atomic lead status transition and note append RPC for PATCH /api/leads/:id.

create or replace function public.update_lead_with_note(
  p_lead_id uuid,
  p_status text default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lead public.leads%rowtype;
  v_note public.lead_notes%rowtype;
  v_note_content text;
  v_transition_allowed boolean;
begin
  v_note_content := nullif(btrim(p_note), '');

  if p_status is null and v_note_content is null then
    raise exception 'At least one of status or note must be provided'
      using errcode = 'P0422';
  end if;

  -- Lock the target lead row to prevent concurrent status transitions from
  -- bypassing transition rules.
  select *
  into v_lead
  from public.leads
  where id = p_lead_id
  for update;

  if not found then
    raise exception 'Lead not found'
      using errcode = 'P0002';
  end if;

  if p_status is not null then
    if p_status not in ('new', 'contacted', 'qualified', 'closed_won', 'closed_lost') then
      raise exception 'Invalid lead status'
        using errcode = 'P0422';
    end if;

    v_transition_allowed :=
      (p_status = v_lead.status)
      or (v_lead.status = 'new' and p_status in ('contacted', 'closed_lost'))
      or (v_lead.status = 'contacted' and p_status in ('qualified', 'closed_lost'))
      or (v_lead.status = 'qualified' and p_status in ('closed_won', 'closed_lost'));

    if not v_transition_allowed then
      raise exception 'Invalid status transition from % to %', v_lead.status, p_status
        using errcode = 'P0422';
    end if;

    if p_status <> v_lead.status then
      update public.leads
      set status = p_status
      where id = p_lead_id
      returning * into v_lead;
    end if;
  end if;

  if v_note_content is not null then
    insert into public.lead_notes (lead_id, content)
    values (p_lead_id, v_note_content)
    returning * into v_note;
  end if;

  return jsonb_build_object(
    'lead', to_jsonb(v_lead),
    'note', case when v_note.id is not null then to_jsonb(v_note) else null end
  );
end;
$$;

revoke all on function public.update_lead_with_note(uuid, text, text) from public;
revoke all on function public.update_lead_with_note(uuid, text, text) from anon;
revoke all on function public.update_lead_with_note(uuid, text, text) from authenticated;
grant execute on function public.update_lead_with_note(uuid, text, text) to service_role;
