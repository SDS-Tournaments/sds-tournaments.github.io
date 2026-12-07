alter table public.stages
  add column qual_day2_at timestamptz,
  add column qualifying_day smallint not null default 1 check (qualifying_day in (1, 2)),
  add column qual_day1_done boolean not null default false,
  add column group_meta_day2 jsonb not null default '[]'::jsonb,
  add column checkin_closed_day2 boolean not null default false,
  add column checkin_notified_at_day2 timestamptz,
  add constraint split_qualification_dates check (
    qual_day2_at is null or (starts_at is not null and battles_at is not null
      and starts_at < qual_day2_at and qual_day2_at < battles_at)
  );

alter table public.registrations add column qual_day smallint check (qual_day in (1, 2));
create index registrations_stage_qual_day on public.registrations (stage_id, qual_day, status);

-- Serialize assignments and changes to the count of registered pilots for split stages.
create function public.guard_qualification_day() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  st public.stages;
  capacity integer;
begin
  if tg_op = 'UPDATE' then
    if new.qual_day is not distinct from old.qual_day and new.status = old.status
      and new.stage_id = old.stage_id and new.profile_id = old.profile_id then
      return new;
    end if;
    if new.stage_id <> old.stage_id or new.profile_id <> old.profile_id then
      raise exception 'Нельзя изменить этап или пилота у существующей записи';
    end if;
  end if;
  select * into st from public.stages where id = new.stage_id for no key update;
  if new.status = 'withdrawn' then new.qual_day := null; end if;
  if st.qual_day2_at is not null and st.status = 'qualifying' and st.qualifying_day = 2
    and new.status = 'registered' and new.qual_day is null then
    raise exception 'Второй день уже начался. Выбор дня для новой записи закрыт';
  end if;
  if tg_op = 'UPDATE' and st.qual_day2_at is not null and new.status = 'registered'
    and old.status in ('no_show', 'dq') and new.qual_day is not distinct from old.qual_day
    and st.status <> 'registration' and (st.status <> 'qualifying' or st.qualifying_day <> new.qual_day
      or (st.qualifying_day = 1 and st.qual_day1_done)) then
    raise exception 'Пилота можно вернуть только в очередь текущего дня';
  end if;
  if tg_op = 'UPDATE' and new.qual_day is not distinct from old.qual_day
    and (new.qual_day is null or old.status <> 'withdrawn') then return new; end if;
  if new.qual_day is not null then
    if st.qual_day2_at is null then raise exception 'На этапе один день квалификации'; end if;
    if st.status not in ('draft', 'registration', 'qualifying')
      or (st.status = 'qualifying' and
        (not public.is_staff() or st.qualifying_day = 2 or new.qual_day <> 2)) then
      raise exception 'Выбор этого дня квалификации закрыт';
    end if;
    if exists (select 1 from public.qual_runs where stage_id = new.stage_id and profile_id = new.profile_id) then
      raise exception 'У пилота уже есть заезды на этом этапе';
    end if;
    if not public.is_staff() and ((st.checkin_closed and (new.qual_day = 1 or old.qual_day = 1))
      or (st.checkin_closed_day2 and (new.qual_day = 2 or old.qual_day = 2))) then
      raise exception using message = 'Выбор этого дня квалификации закрыт', detail = 'qualification_day_closed';
    end if;
    select (count(*) + (new.status <> 'withdrawn')::integer) / 2 + 5
    into capacity from public.registrations
    where stage_id = new.stage_id and status <> 'withdrawn' and profile_id <> new.profile_id;
    if (select count(*) from public.registrations
      where stage_id = new.stage_id and qual_day = new.qual_day and status = 'registered'
        and profile_id <> new.profile_id) >= capacity then
      raise exception using message = 'На этот день квалификации нет свободных мест', detail = 'qualification_day_full';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.group_no := null;
    new.queue_order := null;
    delete from public.stage_checkins where stage_id = new.stage_id and profile_id = new.profile_id;
  end if;
  return new;
end $$;
revoke all on function public.guard_qualification_day() from public, anon, authenticated;
create trigger registrations_qualification_day
before insert or update on public.registrations
for each row execute function public.guard_qualification_day();

-- An existing entrant can select a day even after general registration closes.
create function public.choose_qualification_day(p_stage bigint, p_day smallint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_day is null or p_day not in (1, 2) then
    raise exception 'Выберите день квалификации';
  end if;
  perform 1 from public.stages where id = p_stage and qual_day2_at is not null and status = 'registration' for no key update;
  if not found then
    raise exception using message = 'Выбор дня квалификации закрыт', detail = 'qualification_day_closed';
  end if;
  update public.registrations set qual_day = p_day
  where stage_id = p_stage and profile_id = auth.uid() and status = 'registered';
  if not found then raise exception 'Сначала запишитесь на этап'; end if;
end $$;
revoke all on function public.choose_qualification_day(bigint, smallint) from public, anon;
grant execute on function public.choose_qualification_day(bigint, smallint) to authenticated;

create function public.move_pilot_qualification_day(p_stage bigint, p_pilot uuid, p_day smallint) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Только для штаба'; end if;
  perform 1 from public.stages where id = p_stage for no key update;
  update public.registrations set qual_day = p_day, status = 'registered'
  where stage_id = p_stage and profile_id = p_pilot and status in ('registered', 'no_show');
  if not found then raise exception 'Пилот больше не записан на этап'; end if;
end $$;
revoke all on function public.move_pilot_qualification_day(bigint, uuid, smallint) from public, anon;
grant execute on function public.move_pilot_qualification_day(bigint, uuid, smallint) to authenticated;

create function public.save_qualification_queue(p_stage bigint, p_day smallint, p_rows jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Только для штаба'; end if;
  update public.registrations r set group_no = q.group_no, queue_order = q.queue_order
  from jsonb_to_recordset(p_rows) as q(profile_id uuid, group_no smallint, queue_order double precision)
  where r.stage_id = p_stage and r.qual_day = p_day and r.profile_id = q.profile_id
    and r.status in ('registered', 'no_show');
end $$;
revoke all on function public.save_qualification_queue(bigint, smallint, jsonb) from public, anon;
grant execute on function public.save_qualification_queue(bigint, smallint, jsonb) to authenticated;

create function public.assign_remaining_qualification_days(p_stage bigint) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  pilot uuid;
  count1 integer;
  count2 integer;
  assigned integer := 0;
  target_day smallint;
begin
  if not public.is_staff() then raise exception 'Только для штаба'; end if;
  perform 1 from public.stages where id = p_stage and qual_day2_at is not null
    and status in ('draft', 'registration') for no key update;
  if not found then raise exception 'Распределение доступно до начала квалификации'; end if;
  select count(*) filter (where qual_day = 1), count(*) filter (where qual_day = 2)
    into count1, count2 from public.registrations where stage_id = p_stage and status = 'registered';
  for pilot in select profile_id from public.registrations
    where stage_id = p_stage and status = 'registered' and qual_day is null
    order by created_at, profile_id
  loop
    target_day := case when count1 <= count2 then 1 else 2 end;
    update public.registrations set qual_day = target_day
    where stage_id = p_stage and profile_id = pilot and status = 'registered' and qual_day is null;
    if found then
      count1 := count1 + (target_day = 1)::integer;
      count2 := count2 + (target_day = 2)::integer;
      assigned := assigned + 1;
    end if;
  end loop;
  return assigned;
end $$;
revoke all on function public.assign_remaining_qualification_days(bigint) from public, anon;
grant execute on function public.assign_remaining_qualification_days(bigint) to authenticated;

create function public.guard_split_qualification() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.qual_day2_at is null then
    if old.qual_day2_at is not null and (old.status not in ('draft', 'registration') or exists (
      select 1 from public.registrations where stage_id = new.id and qual_day is not null
    )) then raise exception 'Двухдневная квалификация уже назначена пилотам или началась'; end if;
    return new;
  end if;
  if old.qual_day2_at is null and (old.status not in ('draft', 'registration') or exists (
    select 1 from public.qual_runs where stage_id = new.id
  )) then raise exception 'Квалификация уже началась'; end if;
  if old.qual_day2_at is null or (old.status in ('draft', 'registration') and new.starts_at is distinct from old.starts_at) then
    new.checkin_closed := false;
    new.checkin_notified_at := null;
    delete from public.stage_checkins c using public.registrations r
    where c.stage_id = new.id and r.stage_id = c.stage_id and r.profile_id = c.profile_id and r.qual_day is distinct from 2;
  end if;
  if old.qualifying_day = 1 and new.qual_day2_at is distinct from old.qual_day2_at then
    new.checkin_closed_day2 := false;
    new.checkin_notified_at_day2 := null;
    delete from public.stage_checkins c using public.registrations r
    where c.stage_id = new.id and r.stage_id = c.stage_id and r.profile_id = c.profile_id and r.qual_day = 2;
  end if;
  if new.status = 'qualifying' and old.status in ('draft', 'registration') and exists (
    select 1 from public.registrations where stage_id = new.id and status = 'registered' and qual_day is null
  ) then raise exception 'Распределите по дням всех записавшихся пилотов'; end if;
  if not old.qual_day1_done and new.qual_day1_done then
    if old.status <> 'qualifying' or old.qualifying_day <> 1 then
      raise exception 'Сначала начните первый день квалификации';
    end if;
    new.checkin_closed := true;
  end if;
  if old.qualifying_day = 1 and new.qualifying_day = 2 then
    if old.status <> 'qualifying' or not old.qual_day1_done then
      raise exception 'Сначала завершите первый день квалификации';
    end if;
    if exists (select 1 from public.registrations where stage_id = new.id and status = 'registered' and qual_day is null) then
      raise exception 'Назначьте день всем записавшимся пилотам';
    end if;
    new.checkin_closed_day2 := true;
    update public.judge_live set target = null, updated_at = now() where stage_id = new.id;
  end if;
  if new.qualifying_day < old.qualifying_day or (old.qual_day1_done and not new.qual_day1_done) then
    raise exception 'Нельзя вернуться к уже завершённому дню квалификации';
  end if;
  if new.qual_day1_done and new.status in ('draft', 'registration') then
    raise exception 'Первый день уже завершён, регистрация закрыта';
  end if;
  if new.qual_day1_done and new.qualifying_day = 1 then new.off_air := true; end if;
  if new.status in ('qual_done', 'battles', 'finished') and new.status is distinct from old.status then
    if new.qualifying_day <> 2 or not new.qual_day1_done then
      raise exception 'Сначала проведите оба дня квалификации';
    end if;
    if new.status = 'finished' and old.status <> 'battles' then raise exception 'Сначала проведите парные заезды'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_split_qualification() from public, anon, authenticated;
create trigger stages_split_qualification before update of starts_at, qual_day2_at, qualifying_day, qual_day1_done, status, off_air
on public.stages for each row execute function public.guard_split_qualification();

create function public.guard_split_qualification_run() returns trigger
language plpgsql security definer set search_path = '' as $$
declare st public.stages;
begin
  select * into st from public.stages where id = new.stage_id for share;
  if st.qual_day2_at is null or exists (
    select 1 from public.qual_runs where stage_id = new.stage_id and profile_id = new.profile_id and attempt = new.attempt
  ) then return new; end if;
  if st.status <> 'qualifying' or (st.qualifying_day = 1 and st.qual_day1_done) or not exists (
    select 1 from public.registrations where stage_id = new.stage_id and profile_id = new.profile_id
      and status = 'registered' and qual_day = st.qualifying_day
  ) then raise exception 'Новая попытка доступна только пилоту текущего дня квалификации'; end if;
  return new;
end $$;
revoke all on function public.guard_split_qualification_run() from public, anon, authenticated;
create trigger qual_runs_split_qualification before insert on public.qual_runs
for each row execute function public.guard_split_qualification_run();

create function public.start_split_battles(p_stage bigint, p_rows jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Только для штаба'; end if;
  update public.stages set status = 'battles', off_air = false
  where id = p_stage and qual_day2_at is not null and status = 'qual_done';
  if not found then raise exception 'Оба дня квалификации должны быть завершены'; end if;
  insert into public.battles (stage_id, round, slot, leader_id, chaser_id, winner_id, status, result, decided_at)
  select p_stage, round, slot, leader_id, chaser_id, winner_id, status, result, decided_at
  from jsonb_populate_recordset(null::public.battles, p_rows);
  if not found then raise exception 'Сетка пуста'; end if;
end $$;
revoke all on function public.start_split_battles(bigint, jsonb) from public, anon;
grant execute on function public.start_split_battles(bigint, jsonb) to authenticated;

create function public.qualification_checkin_open(p_stage bigint, p_pilot uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.stages s join public.registrations r on r.stage_id = s.id
    where s.id = p_stage and r.profile_id = p_pilot and r.status = 'registered'
      and case when s.qual_day2_at is not null and r.qual_day = 2 then
        s.status in ('registration', 'qualifying') and s.qualifying_day = 1 and not s.checkin_closed_day2
          and now() >= s.qual_day2_at - interval '1 hour'
      else (s.qual_day2_at is null or r.qual_day = 1) and s.status = 'registration'
        and not s.checkin_closed and now() >= s.starts_at - interval '1 hour' end
  );
$$;
revoke all on function public.qualification_checkin_open(bigint, uuid) from public, anon;
grant execute on function public.qualification_checkin_open(bigint, uuid) to authenticated;

drop policy "pilot confirms" on public.stage_checkins;
create policy "pilot confirms" on public.stage_checkins for insert to authenticated with check (
  profile_id = (select auth.uid()) and public.qualification_checkin_open(stage_id, profile_id)
);
drop policy "pilot cancels" on public.stage_checkins;
create policy "pilot cancels" on public.stage_checkins for delete to authenticated using (
  profile_id = (select auth.uid()) and public.qualification_checkin_open(stage_id, profile_id)
);

create or replace function public.send_checkin_open() returns void
language plpgsql security definer set search_path = '' as $$
declare
  st record;
  secret text;
  day_no smallint;
begin
  select cron_secret into secret from public.private_settings where id = 1;
  for day_no in 1..2 loop
    for st in
      update public.stages
      set checkin_notified_at = case when day_no = 1 then now() else checkin_notified_at end,
          checkin_notified_at_day2 = case when day_no = 2 then now() else checkin_notified_at_day2 end
      where (day_no = 1 and status = 'registration' and not checkin_closed and checkin_notified_at is null
             and starts_at > now() and starts_at <= now() + interval '1 hour')
         or (day_no = 2 and status in ('registration', 'qualifying') and qualifying_day = 1
             and not checkin_closed_day2 and checkin_notified_at_day2 is null
             and qual_day2_at > now() and qual_day2_at <= now() + interval '1 hour')
      returning id
    loop
      perform net.http_post(
        url := 'https://dghjrbxffsmmdalzdycz.supabase.co/functions/v1/discord-notify',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
        body := jsonb_build_object('type', 'checkin_open', 'id', st.id, 'day', day_no)
      );
    end loop;
  end loop;
  delete from cron.job_run_details where end_time < now() - interval '7 days';
end $$;
