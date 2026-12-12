-- Открытие вручную. Сохраняем окна, уже открытые при обновлении сайта.
alter table public.stages
  add column checkin_open boolean not null default false,
  add column checkin_open_day2 boolean not null default false;

update public.stages set checkin_open = true
where status = 'registration' and not checkin_closed and starts_at <= now() + interval '1 hour';
update public.stages set checkin_open_day2 = true
where status in ('registration', 'qualifying') and qualifying_day = 1
  and not checkin_closed_day2 and qual_day2_at <= now() + interval '1 hour';

-- Задача 0032 также чистит старые журналы cron. Рассылка теперь через админку Discord.
create or replace function public.send_checkin_open() returns void
language sql security definer set search_path = '' as $$
  delete from cron.job_run_details where end_time < now() - interval '7 days';
$$;

create function public.reset_checkin_window() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.starts_at is distinct from old.starts_at and old.status in ('draft', 'registration') then
    new.checkin_open := false;
    if new.qual_day2_at is null then
      new.checkin_closed := false;
      delete from public.stage_checkins where stage_id = new.id;
    end if;
  end if;
  if new.qual_day2_at is distinct from old.qual_day2_at then
    new.checkin_open_day2 := false;
    if old.qual_day2_at is null then new.checkin_open := false; end if;
  end if;
  if new.checkin_closed or new.status <> 'registration' then new.checkin_open := false; end if;
  if new.checkin_closed_day2 or new.qual_day2_at is null or new.qualifying_day <> 1
    or new.status not in ('registration', 'qualifying') then new.checkin_open_day2 := false; end if;
  return new;
end $$;
revoke all on function public.reset_checkin_window() from public, anon, authenticated;
create trigger stages_window_reset before update on public.stages
for each row execute function public.reset_checkin_window();

-- На однодневном этапе при снятии qual_day остаётся null, поэтому 0039 пропускает очистку.
create function public.clear_withdrawn_checkin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.stage_checkins where stage_id = old.stage_id and profile_id = old.profile_id;
  return null;
end $$;
revoke all on function public.clear_withdrawn_checkin() from public, anon, authenticated;
create trigger registrations_clear_checkin after update of status on public.registrations
for each row when (new.status = 'withdrawn' and old.status <> 'withdrawn')
execute function public.clear_withdrawn_checkin();

delete from public.stage_checkins c using public.registrations r
where c.stage_id = r.stage_id and c.profile_id = r.profile_id and r.status = 'withdrawn';

create or replace function public.qualification_checkin_open(p_stage bigint, p_pilot uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.stages s join public.registrations r on r.stage_id = s.id
    where s.id = p_stage and r.profile_id = p_pilot and r.status = 'registered'
      and case when s.qual_day2_at is not null and r.qual_day = 2 then
        s.status in ('registration', 'qualifying') and s.qualifying_day = 1
          and s.checkin_open_day2 and not s.checkin_closed_day2
      else (s.qual_day2_at is null or r.qual_day = 1) and s.status = 'registration'
        and s.checkin_open and not s.checkin_closed end
  );
$$;

-- Проверяем день из плашки под той же блокировкой, что и при смене дня.
create function public.set_qualification_checkin(p_stage bigint, p_day smallint, p_confirm boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  pilot uuid := auth.uid();
begin
  perform 1 from public.stages where id = p_stage for no key update;
  if pilot is null or p_confirm is null or not public.qualification_checkin_open(p_stage, pilot)
    or not exists (
      select 1 from public.registrations r join public.stages s on s.id = r.stage_id
      where r.stage_id = p_stage and r.profile_id = pilot
        and p_day = case when s.qual_day2_at is null then 1 else r.qual_day end
    ) then raise exception 'Подтверждение для этого дня недоступно'; end if;
  if p_confirm then
    insert into public.stage_checkins(stage_id, profile_id) values (p_stage, pilot) on conflict do nothing;
  else
    delete from public.stage_checkins where stage_id = p_stage and profile_id = pilot;
  end if;
end $$;
revoke all on function public.set_qualification_checkin(bigint, smallint, boolean) from public, anon;
grant execute on function public.set_qualification_checkin(bigint, smallint, boolean) to authenticated;
