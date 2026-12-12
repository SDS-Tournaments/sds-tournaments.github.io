create or replace function public.guard_qualification_day() returns trigger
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
  if st.qual_day2_at is not null and st.status = 'qualifying'
    and new.status = 'registered' and new.qual_day is null then
    raise exception 'Квалификация уже началась. Укажите день участия';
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
        (not public.is_staff() or (new.qual_day = 1 and (st.qualifying_day = 2 or st.qual_day1_done)))) then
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
    if not public.is_admin() and (select count(*) from public.registrations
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
