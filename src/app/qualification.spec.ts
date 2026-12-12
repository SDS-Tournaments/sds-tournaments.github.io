import { canAssignQualificationDay, openCheckinDay, betweenQualificationDays, daysUntilBattles, onQualificationDay, qualificationCapacity, qualificationChoices, qualificationGroupMeta } from './qualification';

describe('квалификация в два дня', () => {
  const window = {
    status: 'registration', starts_at: '2026-01-01', qual_day2_at: '2026-01-02', qualifying_day: 1,
    checkin_open: false, checkin_open_day2: false, checkin_closed: false, checkin_closed_day2: false,
  };

  it('разрешает штабу записывать на текущий и предстоящий день, включая перерыв', () => {
    const first = { ...window, status: 'qualifying', qual_day1_done: false, checkin_closed: true };
    const pause = { ...first, qual_day1_done: true };
    const second = { ...pause, qualifying_day: 2, checkin_closed_day2: true };
    expect(canAssignQualificationDay(first, 1)).toBe(true);
    expect(canAssignQualificationDay(first, 2)).toBe(true);
    expect(canAssignQualificationDay(pause, 1)).toBe(false);
    expect(canAssignQualificationDay(pause, 2)).toBe(true);
    expect(canAssignQualificationDay(second, 1)).toBe(false);
    expect(canAssignQualificationDay(second, 2)).toBe(true);
    expect(canAssignQualificationDay({ ...second, status: 'qual_done' }, 2)).toBe(false);
  });

  it('открывает подтверждение только по команде штаба и только для выбранного дня', () => {
    expect(openCheckinDay(window, 1)).toBeNull();
    const first = { ...window, checkin_open: true };
    expect(openCheckinDay(first, null)).toBeNull();
    expect(openCheckinDay(first, 1)).toBe(1);
    expect(openCheckinDay(first, 2)).toBeNull();
    expect(openCheckinDay({ ...first, checkin_closed: true }, 1)).toBeNull();
    expect(openCheckinDay({ ...first, qual_day2_at: null }, null)).toBe(1);
  });

  it('разрешает второй день во время первого и в перерыве, до старта второго', () => {
    const both = { ...window, checkin_open: true, checkin_open_day2: true };
    expect(openCheckinDay(both, 2)).toBe(2);
    const live = { ...both, status: 'qualifying' };
    expect(openCheckinDay(live, 1)).toBeNull();
    expect(openCheckinDay(live, 2)).toBe(2);
    expect(openCheckinDay({ ...live, qual_day1_done: true }, 2)).toBe(2);
    expect(openCheckinDay({ ...live, checkin_closed_day2: true }, 2)).toBeNull();
    expect(openCheckinDay({ ...live, qualifying_day: 2 }, 2)).toBeNull();
    expect(openCheckinDay({ ...live, status: 'qual_done' }, 2)).toBeNull();
  });

  it('учитывает старое расписание только до установки ручных флагов', () => {
    const old = { ...window, starts_at: '2000-01-01', checkin_open: undefined };
    expect(openCheckinDay(old, 1)).toBe(1);
    expect(openCheckinDay({ ...old, checkin_open: false }, 1)).toBeNull();
    expect(openCheckinDay({ ...old, checkin_closed: true }, 1)).toBeNull();
  });

  it('считает места по всем записавшимся с округлением вниз и буфером', () => {
    expect([100, 101, 102].map(qualificationCapacity)).toEqual([55, 55, 56]);
  });

  it('показывает выбранный день и закрывает выбор при заполнении или закрытии подтверждения', () => {
    const stage = {
      status: 'registration', checkin_closed: false, checkin_closed_day2: false,
      registrations: [
        { profile_id: 'mine', status: 'registered', qual_day: 2 },
        ...Array.from({ length: 10 }, (_, n) => ({ profile_id: String(n), status: 'registered', qual_day: 1 })),
      ],
    };
    const choices = qualificationChoices(stage, 'mine');
    expect(choices.selected).toBe(2);
    expect(choices.days[0]).toMatchObject({ free: 0, canChoose: false });
    expect(qualificationChoices({ ...stage, checkin_closed_day2: true }, 'mine').days[0].closed).toBe(true);
    expect(qualificationChoices(stage, 'guest').days[1].canChoose).toBe(false);
  });

  it('ставит парные на следующую субботу после двух дней квалификации', () => {
    expect(daysUntilBattles('2026-12-12T20:30')).toBe(7);
    expect(daysUntilBattles('2026-12-11T20:30')).toBe(8);
  });

  it('отделяет группы двух дней и сохраняет старые очереди без выбранного дня', () => {
    const unassigned = { qual_day: null };
    expect(onQualificationDay(unassigned, false, 1)).toBe(true);
    expect(onQualificationDay(unassigned, true, 1)).toBe(false);
    expect(onQualificationDay({ qual_day: 2 }, true, 1)).toBe(false);
    expect(onQualificationDay({ qual_day: 2 }, true, 2)).toBe(true);
    expect(qualificationGroupMeta({ group_meta: [{ buffer: true }], group_meta_day2: [{ name: 'Day 2' }] }, 2))
      .toEqual([{ name: 'Day 2' }]);
  });

  it('показывает перерыв после завершения первого дня до старта второго', () => {
    const stage = { qual_day2_at: '2026-12-13T17:30:00Z', qualifying_day: 1, qual_day1_done: true };
    expect(betweenQualificationDays(stage)).toBe(true);
    expect(betweenQualificationDays({ ...stage, qualifying_day: 2 })).toBe(false);
    expect(betweenQualificationDays({ ...stage, qual_day2_at: null })).toBe(false);
  });
});
