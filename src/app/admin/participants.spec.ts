import { CdkDragDrop } from '@angular/cdk/drag-drop';
import { TestBed } from '@angular/core/testing';
import { AdminParticipants } from './participants';

describe('Очередь квалификации', () => {
  function prepare() {
    const page = TestBed.createComponent(AdminParticipants).componentInstance;
    const rows = ['a', 'b', 'c'].map((profile_id, i) => ({
      profile_id, group_no: i + 1, queue_order: i + 1, status: 'registered', qual_day: 1,
      created_at: '', profile: null, team: null,
    }));
    page['groups'].set(rows.map(r => [r]));
    page['meta'].set([{}, { buffer: true, name: 'EN' }, {}]);
    return page;
  }

  it('переносит группу через несколько позиций и сохраняет название буфера', () => {
    const page = prepare();
    page.dropGroup({ previousIndex: 2, currentIndex: 0, isPointerOverContainer: true } as CdkDragDrop<unknown>);
    expect(page['groups']().map(g => g[0].profile_id)).toEqual(['c', 'a', 'b']);
    expect(page['meta']()[2]).toEqual({ buffer: true, name: 'EN' });
    expect(page['dirty']()).toBe(true);
    page.moveGroup(2, -1);
    expect(page['meta']()[1].name).toBe('EN');
    expect(page['groups']()[1][0].profile_id).toBe('b');
  });

  it('переносит пилота в другую группу без дубликата', () => {
    const page = prepare();
    const [a, b] = page['groups']();
    page.drop({
      previousContainer: { data: a }, container: { data: b },
      previousIndex: 0, currentIndex: 1, isPointerOverContainer: true,
    } as Parameters<AdminParticipants['drop']>[0]);
    expect(page['groups']().map(g => g.map(r => r.profile_id))).toEqual([[], ['b', 'a'], ['c']]);
    expect(page['dirty']()).toBe(true);
  });

  it('отменяет перенос вне списка и блокирует его во время сохранения', () => {
    const page = prepare();
    page.dropGroup({ previousIndex: 0, currentIndex: 1, isPointerOverContainer: false } as CdkDragDrop<unknown>);
    page['busy'].set(true);
    page.moveGroup(1, -1);
    expect(page['dirty']()).toBe(false);
    expect(page['meta']()[1].name).toBe('EN');
  });
});
