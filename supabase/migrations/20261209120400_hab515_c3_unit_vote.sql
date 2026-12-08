-- Epic #515 Release C3, D2 (issue #597): the vote belongs to the unit.
--
-- Founder decision D2 (2026-12-08): the vote is tied to the unit, respecting the voting basis and
-- eligibility; votes already cast are kept, transfers never create a second vote, and quorum and
-- history are preserved.
--
-- The eligibility snapshot taken when voting opens stays the electorate and the quorum
-- denominator. What changes is who may cast the vote of an eligible unit:
--   one_per_unit   any person who owns that unit when voting (current link, D1). A former owner
--                  can no longer vote for it; one vote per unit, whoever casts it.
--   one_per_owner  each snapshot owner keeps one vote while they still own a unit in the
--                  condominium. If they sold everything before voting, the vote passes to a
--                  current owner of a unit they owned at the snapshot who is not an elector
--                  themselves; the vote records whose seat it uses, so it is cast at most once.
-- A vote cast before a transfer is never removed or recast.

alter table public.governance_votes add column represented_user_id uuid;

comment on column public.governance_votes.represented_user_id is
  'one_per_owner: the snapshot elector whose vote this is, when it was cast by the current owner of a unit that elector sold during the vote (D2).';

create unique index governance_votes_represented_unique
  on public.governance_votes (proposal_id, represented_user_id)
  where represented_user_id is not null;

-- The caller owns this unit now (D1 current link).
create or replace function public.caller_owns_unit_now(target_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select auth.uid() is not null and exists (
    select 1
    from public.unit_owners o
    join public.people p on p.id = o.person_id
    join public.units u on u.id = o.unit_id and u.condominium_id = p.condominium_id
    where o.unit_id = target_unit
      and u.status = 'active'
      and p.auth_user_id = auth.uid()
      and p.status = 'active'
      and o.starts_at <= current_date
      and (o.ends_at is null or o.ends_at >= current_date)
      and o.revoked_at is null
  );
$$;

revoke all on function public.caller_owns_unit_now(uuid) from public, anon, authenticated;

-- one_per_owner: the elector whose vote the caller may cast now, or null.
create or replace function public.governance_owner_seat_for_caller(target_proposal uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  proposal public.governance_proposals;
  seat uuid;
begin
  select * into proposal from public.governance_proposals where id = target_proposal;
  if proposal.id is null or proposal.voting_basis <> 'one_per_owner' or auth.uid() is null then
    return null;
  end if;
  if exists (
    select 1 from public.governance_votes gv
    where gv.proposal_id = proposal.id and gv.user_id = auth.uid()
  ) then
    return null;
  end if;

  if exists (
    select 1 from public.governance_eligibility_snapshots s
    where s.proposal_id = proposal.id and s.eligible_user_id = auth.uid()
  ) then
    if exists (
      select 1 from public.units u
      where u.condominium_id = proposal.condominium_id and public.caller_owns_unit_now(u.id)
    ) and not exists (
      select 1 from public.governance_votes gv
      where gv.proposal_id = proposal.id and gv.represented_user_id = auth.uid()
    ) then
      return auth.uid();
    end if;
    return null;
  end if;

  select s.eligible_user_id into seat
  from public.governance_eligibility_snapshots s
  where s.proposal_id = proposal.id
    -- the elector no longer owns anything in the condominium
    and not exists (
      select 1
      from public.unit_owners o
      join public.people p on p.id = o.person_id
      join public.units u on u.id = o.unit_id
      where p.auth_user_id = s.eligible_user_id
        and p.condominium_id = proposal.condominium_id
        and u.condominium_id = proposal.condominium_id
        and u.status = 'active'
        and o.starts_at <= current_date
        and (o.ends_at is null or o.ends_at >= current_date)
        and o.revoked_at is null
    )
    -- and that vote has not been cast by anyone
    and not exists (
      select 1 from public.governance_votes gv
      where gv.proposal_id = proposal.id
        and (gv.user_id = s.eligible_user_id or gv.represented_user_id = s.eligible_user_id)
    )
    -- the caller now owns a unit the elector owned when the snapshot was taken
    and exists (
      select 1
      from public.unit_owners o
      join public.people p on p.id = o.person_id
      join public.units u on u.id = o.unit_id
      where p.auth_user_id = s.eligible_user_id
        and p.condominium_id = proposal.condominium_id
        and u.condominium_id = proposal.condominium_id
        and o.starts_at <= proposal.eligibility_captured_at::date
        and (o.ends_at is null or o.ends_at >= proposal.eligibility_captured_at::date)
        and public.caller_owns_unit_now(o.unit_id)
    )
  order by s.eligible_user_id
  limit 1;
  return seat;
end;
$$;

revoke all on function public.governance_owner_seat_for_caller(uuid) from public, anon, authenticated;

create or replace function public.capture_governance_eligibility(target_condominium uuid, target_proposal uuid)
returns integer
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  proposal public.governance_proposals;
  captured integer;
  captured_at_value timestamptz := now();
begin
  if auth.uid() is null or not public.can_manage_governance(target_condominium) then
    raise exception 'governance manager required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium
  for update;

  if proposal.id is null then
    raise exception 'proposal not found';
  end if;

  if proposal.status <> 'draft' then
    raise exception 'governance eligibility can only be captured from draft';
  end if;

  if proposal.eligibility_captured_at is not null
    or exists (
      select 1
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id
    )
  then
    raise exception 'governance eligibility already captured';
  end if;

  if proposal.voting_basis = 'one_per_owner' then
    insert into public.governance_eligibility_snapshots (
      proposal_id,
      condominium_id,
      voting_basis,
      eligible_user_id,
      unit_id,
      label,
      captured_at
    )
    select distinct on (p.auth_user_id)
      proposal.id,
      target_condominium,
      proposal.voting_basis,
      p.auth_user_id,
      null,
      coalesce(
        nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
        p.email,
        p.auth_user_id::text
      ),
      captured_at_value
    from public.unit_owners uo
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = target_condominium
      and u.status = 'active'
    join public.people p
      on p.id = uo.person_id
      and p.condominium_id = target_condominium
      and p.auth_user_id is not null
      and p.status = 'active'
    where uo.starts_at <= current_date
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
    order by p.auth_user_id, u.code;

    select count(distinct eligible_user_id)
    into captured
    from public.governance_eligibility_snapshots
    where proposal_id = proposal.id;
  else
    insert into public.governance_eligibility_snapshots (
      proposal_id,
      condominium_id,
      voting_basis,
      eligible_user_id,
      unit_id,
      label,
      captured_at
    )
    select distinct on (u.id, p.auth_user_id)
      proposal.id,
      target_condominium,
      proposal.voting_basis,
      p.auth_user_id,
      u.id,
      u.code,
      captured_at_value
    from public.unit_owners uo
    join public.units u
      on u.id = uo.unit_id
      and u.condominium_id = target_condominium
      and u.status = 'active'
    join public.people p
      on p.id = uo.person_id
      and p.condominium_id = target_condominium
      and p.auth_user_id is not null
      and p.status = 'active'
    where uo.starts_at <= current_date
      and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
    order by u.id, p.auth_user_id;

    select count(distinct unit_id)
    into captured
    from public.governance_eligibility_snapshots
    where proposal_id = proposal.id;
  end if;

  update public.governance_proposals
  set
    eligibility_count = coalesce(captured, 0),
    eligibility_captured_at = captured_at_value,
    eligibility_snapshot_source = 'lifecycle'
  where id = proposal.id;

  return coalesce(captured, 0);
end;
$$;

create or replace function public.cast_governance_vote(
  target_condominium uuid,
  target_proposal uuid,
  target_option uuid,
  target_unit uuid default null
)
returns public.governance_votes
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  proposal public.governance_proposals;
  created_vote public.governance_votes;
  seat uuid;
begin
  if auth.uid() is null or not public.can_read_governance(target_condominium) then
    raise exception 'governance membership required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium
  for update;

  if proposal.id is null
    or proposal.status <> 'open'
    or coalesce(proposal.opens_at, proposal.created_at) > now()
    or proposal.closes_at <= now()
  then
    raise exception 'proposal is not open for voting';
  end if;

  if proposal.eligibility_captured_at is null then
    raise exception 'governance eligibility snapshot required';
  end if;

  if not exists (
    select 1
    from public.governance_options go
    where go.id = target_option
      and go.proposal_id = proposal.id
      and go.condominium_id = target_condominium
  ) then
    raise exception 'invalid voting option';
  end if;

  if proposal.voting_basis = 'one_per_owner' then
    if target_unit is not null then
      raise exception 'unit is not valid for owner voting';
    end if;

    seat := public.governance_owner_seat_for_caller(proposal.id);
    if seat is null then
      raise exception 'snapshotted ownership required';
    end if;
  else
    if target_unit is null or not exists (
      select 1
      from public.governance_eligibility_snapshots s
      where s.proposal_id = proposal.id
        and s.condominium_id = target_condominium
        and s.voting_basis = 'one_per_unit'
        and s.unit_id = target_unit
    ) or not public.caller_owns_unit_now(target_unit) then
      raise exception 'snapshotted unit ownership required';
    end if;
  end if;

  insert into public.governance_votes (
    proposal_id,
    option_id,
    condominium_id,
    user_id,
    unit_id,
    represented_user_id
  )
  values (
    proposal.id,
    target_option,
    target_condominium,
    auth.uid(),
    target_unit,
    case when seat is distinct from auth.uid() then seat end
  )
  returning * into created_vote;

  insert into public.governance_events (
    proposal_id,
    condominium_id,
    event_type,
    actor_user_id,
    metadata
  )
  values (
    proposal.id,
    target_condominium,
    'vote_cast',
    auth.uid(),
    jsonb_build_object('unit_id', target_unit)
      || case when seat is distinct from auth.uid() and seat is not null
           then jsonb_build_object('represented_user_id', seat) else '{}'::jsonb end
  );

  return created_vote;
end;
$$;

create or replace function public.get_governance_eligibility(target_condominium uuid, target_proposal uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  proposal public.governance_proposals;
  eligible_units jsonb := '[]'::jsonb;
  voter_eligible boolean := false;
begin
  if auth.uid() is null or not public.can_read_governance(target_condominium) then
    raise exception 'governance membership required';
  end if;

  select *
  into proposal
  from public.governance_proposals
  where id = target_proposal
    and condominium_id = target_condominium;

  if proposal.id is null then
    raise exception 'proposal not found';
  end if;

  if proposal.eligibility_captured_at is not null then
    if proposal.voting_basis = 'one_per_unit' then
      -- Units of the electorate the caller owns now and whose vote is still open.
      select coalesce(
        jsonb_agg(
          jsonb_build_object('id', rows.unit_id, 'code', rows.label)
          order by rows.label, rows.unit_id
        ),
        '[]'::jsonb
      )
      into eligible_units
      from (
        select distinct s.unit_id, s.label
        from public.governance_eligibility_snapshots s
        where s.proposal_id = proposal.id
          and s.unit_id is not null
          and public.caller_owns_unit_now(s.unit_id)
          and not exists (
            select 1 from public.governance_votes gv
            where gv.proposal_id = proposal.id and gv.unit_id = s.unit_id
          )
      ) rows;
      voter_eligible := jsonb_array_length(eligible_units) > 0;
    else
      voter_eligible := public.governance_owner_seat_for_caller(proposal.id) is not null;
    end if;
  else
    select coalesce(
      jsonb_agg(
        jsonb_build_object('id', rows.id, 'code', rows.code)
        order by rows.code
      ),
      '[]'::jsonb
    )
    into eligible_units
    from (
      select distinct u.id, u.code
      from public.people p
      join public.unit_owners uo
        on uo.person_id = p.id
        and uo.starts_at <= current_date
        and ((uo.ends_at is null or uo.ends_at >= current_date) and uo.revoked_at is null)
      join public.units u
        on u.id = uo.unit_id
        and u.condominium_id = target_condominium
        and u.status = 'active'
      where p.condominium_id = target_condominium
        and p.auth_user_id = auth.uid()
        and p.status = 'active'
    ) rows;

    voter_eligible := jsonb_array_length(eligible_units) > 0;
  end if;

  return jsonb_build_object(
    'basis', proposal.voting_basis,
    'eligible', voter_eligible,
    'units', case
      when proposal.voting_basis = 'one_per_unit' then eligible_units
      else '[]'::jsonb
    end,
    'eligible_count', proposal.eligibility_count,
    'snapshot_captured_at', proposal.eligibility_captured_at,
    'snapshot_source', proposal.eligibility_snapshot_source,
    'votes', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', gv.id,
            'option_id', gv.option_id,
            'unit_id', gv.unit_id,
            'cast_at', gv.cast_at
          )
          order by gv.cast_at
        ),
        '[]'::jsonb
      )
      from public.governance_votes gv
      where gv.proposal_id = target_proposal
        and gv.user_id = auth.uid()
    )
  );
end;
$$;
