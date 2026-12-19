import { TestBed } from '@angular/core/testing';
import { PollStrip, PollView } from './poll-strip';
import { OVERLAY_TEXT } from './state';

describe('Полоска прогноза в OBS', () => {
  it('показывает пустое голосование, голоса и итог после смены языка', () => {
    const fixture = TestBed.createComponent(PollStrip);
    const el: HTMLElement = fixture.nativeElement;
    const values = () => Array.from(el.querySelectorAll('.ps-v'), (n) => n.textContent?.trim());
    function render(total: number, pct: number, correct: string | null, reveal: number | null) {
      fixture.componentRef.setInput('view', {
        total, correct, guessed: correct ? 100 - pct : 0,
        options: [
          { k: 'leader', label: 'A', pct },
          { k: 'chaser', label: 'B', pct: total ? 100 - pct : 0 },
        ],
      } satisfies PollView);
      fixture.componentRef.setInput('revealX', reveal);
      fixture.detectChanges();
    }

    fixture.componentRef.setInput('t', OVERLAY_TEXT.ru);
    render(0, 0, null, null);
    expect(values()).toEqual(['0%', '0%']);
    expect(el.querySelector('.clash')).toBeNull();
    expect(el.textContent).toContain(OVERLAY_TEXT.ru.pollTitle);

    render(10, 70, null, null);
    expect(values()).toEqual(['70%', '30%']);
    expect(el.querySelector('.clash')).toBeTruthy();

    fixture.componentRef.setInput('t', OVERLAY_TEXT.en);
    render(10, 70, 'chaser', 12.6);
    expect(values()).toEqual(['13%', '87%']);
    expect(el.querySelector('.ps-label')?.textContent).toContain(OVERLAY_TEXT.en.pollGuessed);
    expect(el.querySelector('.ps-label b')?.textContent).toBe('30%');
    render(10, 70, 'chaser', 0);
    expect(values()).toEqual(['0%', '100%']);
  });
});
