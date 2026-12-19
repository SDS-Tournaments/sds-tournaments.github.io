-- Пересобрать сетку на основе новых результатов квалификации.
-- Удаление боёв каскадно удаляет голоса судей, прогнозы и протесты.
create or replace function public.rebuild_battles(p_stage bigint, p_rows jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Только для штаба'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Сетка пуста';
  end if;
  if not exists (
    select 1 from public.stages where id = p_stage and status = 'battles'
  ) then
    raise exception 'Перестроить сетку можно только во время парных заездов';
  end if;
  if not exists (select 1 from public.battles where stage_id = p_stage) then
    raise exception 'Сетка уже отсутствует';
  end if;

  delete from public.battles where stage_id = p_stage;
  insert into public.battles (stage_id, round, slot, leader_id, chaser_id, winner_id, status, result, decided_at)
  select p_stage, round, slot, leader_id, chaser_id, winner_id, status, result, decided_at
  from jsonb_populate_recordset(null::public.battles, p_rows);
  if not found then raise exception 'Сетка пуста'; end if;
end $$;
revoke all on function public.rebuild_battles(bigint, jsonb) from public, anon;
grant execute on function public.rebuild_battles(bigint, jsonb) to authenticated;
