import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loadKbFromDisk } from '../server/kb';
import { CalendarProvider } from '../src/client/CalendarContext';
import { TranslationProvider } from '../src/client/TranslationContext';
import { AddToCalendarModal } from '../src/components/calendar/AddToCalendarModal';
import { LiveResultView, ReplyView } from '../src/components/renderers';
import { CalendarScreen } from '../src/screens/CalendarScreen';
import {
  createManualCalendarItem,
  expandCalendarItemsForMonth,
  getMonthGrid,
  suggestDateForPlanStep,
} from '../src/shared/calendar';
import { buildBasicPlan } from '../src/shared/plan';
import type { LiveResult, PlanRequest, Reply } from '../src/shared/types';
import {
  checkCal01,
  checkCal02,
  checkCal03,
  checkCal04,
  checkCal05,
  checkCal06,
  checkCal07,
  checkCal08,
  checkCal09,
  checkCal10,
  checkCal11,
  checkCal12,
  checkCal13,
  runAllBuildChecks,
} from './buildChecks';

const loaded = loadKbFromDisk();
const { kb } = loaded;

describe('Stage 6 Gate Checks — Calendar', () => {
  it('CAL-01: toIcs uses CRLF only, valid headers/footer, and exactly one VTIMEZONE', () => {
    const row = checkCal01(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-02: every line is <= 75 UTF-8 octets and unfolding restores EN, ES, zh-Hant, and zh-Hans text', () => {
    const row = checkCal02(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-03: comma, semicolon, backslash, and line break round-trip cleanly', () => {
    const row = checkCal03(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-04: exporting the same items twice gives byte-identical output', () => {
    const row = checkCal04(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-05: 2:30 PM on 2nd Sunday of March and 1st Sunday of November keep wall time', () => {
    const row = checkCal05(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-06: all-day item ends on the next day', () => {
    const row = checkCal06(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-07: weekly repeat of 6 produces one VEVENT with COUNT=6', () => {
    const row = checkCal07(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-08: every item on screen and in .ics shows official or user provenance and schema rejects neither', () => {
    const row = checkCal08(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-09: official event date, start, end, and place match verified item and editor locks them', () => {
    const row = checkCal09(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-10: phone, link, and single-location address in exported event are byte-identical to KB', () => {
    const row = checkCal10(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-11: adding the same plan step or same official event twice leaves one item', () => {
    const row = checkCal11(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-12: googleCalendarLink decodes back to exact title, start, end, and location', () => {
    const row = checkCal12(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('CAL-13: Refresh from official page with changed TEST_PAGE reports diff and alters nothing until confirmed', async () => {
    const row = await checkCal13(kb);
    expect(row.status, row.detail).toBe('PASS');
  });

  it('suggestDateForPlanStep computes 4_weeks and 12_months dates clamped >= today and null for to_age_26', () => {
    const baseProfile = {
      locale: 'en' as const,
      role: 'caregiver' as const,
      area: 'queens' as const,
      ageBand: '16-17' as const,
      inSchool: 'yes' as const,
    };

    const createdAt = new Date('2026-12-01T15:00:00.000Z');
    const nowSameMonth = new Date('2026-12-16T15:00:00.000Z');

    const req4w: PlanRequest = {
      pillars: ['training'],
      horizon: '4_weeks',
      interests: '',
      profile: baseProfile,
    };
    const plan4w = buildBasicPlan(req4w, kb, createdAt, 'p-4w');
    const week1 = { ...plan4w.steps[0], slot: 1 };
    const week4 = { ...plan4w.steps[0], slot: 4 };
    // Week 1 would be 2026-12-01, clamped to today (2026-12-16)
    expect(suggestDateForPlanStep(plan4w, week1, nowSameMonth)).toBe('2026-12-16');
    // Week 4 is 2026-12-01 + 21 days = 2026-12-22
    expect(suggestDateForPlanStep(plan4w, week4, nowSameMonth)).toBe('2026-12-22');

    const req12m: PlanRequest = {
      pillars: ['career'],
      horizon: '12_months',
      interests: '',
      profile: baseProfile,
    };
    const plan12m = buildBasicPlan(req12m, kb, createdAt, 'p-12m');
    const month3 = { ...plan12m.steps[0], slot: 3 };
    expect(suggestDateForPlanStep(plan12m, month3, nowSameMonth)).toBe('2027-02-01');

    const req26: PlanRequest = {
      pillars: ['recreation'],
      horizon: 'to_age_26',
      interests: '',
      profile: baseProfile,
    };
    const plan26 = buildBasicPlan(req26, kb, createdAt, 'p-26');
    expect(suggestDateForPlanStep(plan26, plan26.steps[0], nowSameMonth)).toBeNull();
  });

  it('expandCalendarItemsForMonth expands weekly and monthly repeats accurately and getMonthGrid builds 35 or 42 cells', () => {
    const now = new Date('2026-12-16T15:00:00.000Z');
    const weekly = createManualCalendarItem({
      title: 'Weekly session',
      date: '2027-03-04',
      start: '15:00',
      durationMin: 60,
      repeat: { kind: 'weekly', count: 6 },
      now,
      id: 'ci_exp_w',
    });
    const marchOccs = expandCalendarItemsForMonth([weekly], 2027, 3);
    const aprilOccs = expandCalendarItemsForMonth([weekly], 2027, 4);
    expect(marchOccs.map((o) => o.occurrenceDate)).toEqual([
      '2027-03-04',
      '2027-03-11',
      '2027-03-18',
      '2027-03-25',
    ]);
    expect(aprilOccs.map((o) => o.occurrenceDate)).toEqual(['2027-04-01', '2027-04-08']);

    const grid = getMonthGrid(2027, 3);
    expect([35, 42]).toContain(grid.length);
    expect(grid.filter((c) => c.inMonth)).toHaveLength(31);
  });

  it('LiveResultView renders Add to calendar button on verified event items and ReplyView renders Open calendar offer', () => {
    const res = kb.resources[0];
    const liveResult: LiveResult = {
      kind: 'found',
      locale: 'en',
      resourceId: res.id,
      url: res.url,
      readAt: '2026-12-16T15:00:00.000Z',
      items: [
        {
          kind: 'event',
          text: 'Family Transition Fair',
          quote: 'Family Transition Fair: March 18, 2027 from 2:00 PM to 4:30 PM.',
          date: '2027-03-18',
          start: '14:00',
          end: '16:30',
          place: 'Community Hall',
        },
      ],
    };

    const liveHtml = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(
          CalendarProvider,
          {
            items: [],
            kb,
            locale: 'en',
            onUpsertItem: () => undefined,
            onDeleteItem: () => undefined,
          },
          React.createElement(LiveResultView, { result: liveResult, kb, locale: 'en' }),
        ),
      ),
    );
    expect(liveHtml).toContain(`data-live-add-calendar="${res.id}-0"`);

    const reply: Reply = {
      kind: 'answer',
      locale: 'en',
      blocks: [
        {
          text: { segments: [{ t: 'text', v: 'Start with ' }, { t: 'resource', id: res.id }] },
          sources: [`r:${res.id}`],
        },
      ],
      cards: [{ ref: `r:${res.id}` }],
      live: null,
      offer: ['calendar'],
    };
    const replyHtml = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(ReplyView, { reply, kb, locale: 'en' }),
      ),
    );
    expect(replyHtml).toContain('data-testid="offer-calendar-button"');
    expect(replyHtml).toContain('href="#/calendar"');

    const sampleItem = createManualCalendarItem({
      title: 'Check transition folder',
      date: '2027-03-15',
      start: '10:00',
      durationMin: 60,
      repeat: { kind: 'none' },
      now: new Date('2026-12-16T15:00:00.000Z'),
      id: 'ci_s6_render',
    });

    const calHtml = renderToStaticMarkup(
      React.createElement(
        TranslationProvider,
        { kbSha256: loaded.sha256 },
        React.createElement(
          CalendarProvider,
          {
            items: [sampleItem],
            kb,
            locale: 'en',
            onUpsertItem: () => undefined,
            onDeleteItem: () => undefined,
          },
          React.createElement(CalendarScreen, {
            kb,
            locale: 'en',
            role: 'caregiver',
            plans: [],
            initialYear: 2027,
            initialMonth: 3,
            initialViewMode: 'month',
          }),
        ),
      ),
    );
    expect(calHtml).toContain('data-testid="calendar-add-own-btn"');
    expect(calHtml).toContain('data-testid="calendar-download-all-btn"');
    expect(calHtml).toContain('data-testid="calendar-print-month-btn"');
  });

  it('AddToCalendarModal begins with All day on and no start time for plan step, resource card, and Add my own', () => {
    const planReq: PlanRequest = {
      pillars: ['training'],
      horizon: '12_months',
      interests: '',
      profile: {
        role: 'caregiver',
        ageBand: '18-20',
        area: 'brooklyn',
        inSchool: 'yes',
        locale: 'en',
      },
    };
    const plan = buildBasicPlan(planReq, kb, new Date('2026-12-16T15:00:00.000Z'));
    const firstStep = plan.steps[0];
    const firstResource = kb.resources[0];

    const requests = [
      { kind: 'plan_step' as const, plan, step: firstStep },
      { kind: 'resource' as const, resource: firstResource },
      { kind: 'manual' as const, defaultDate: '2027-03-15' },
    ];

    for (const request of requests) {
      const html = renderToStaticMarkup(
        React.createElement(
          TranslationProvider,
          { kbSha256: loaded.sha256 },
          React.createElement(AddToCalendarModal, {
            request,
            kb,
            locale: 'en',
            onSave: () => undefined,
            onOpenOnCalendar: () => undefined,
            onClose: () => undefined,
          }),
        ),
      );
      const allDayTag = html.match(/<input[^>]*data-testid="calendar-modal-allday"[^>]*>/i)?.[0] ?? '';
      expect(allDayTag, `${request.kind} all-day checkbox`).toMatch(/\bchecked\b/i);

      const startTag = html.match(/<input[^>]*data-testid="calendar-modal-start"[^>]*>/i)?.[0] ?? '';
      expect(startTag, `${request.kind} start time input`).toMatch(/\bdisabled\b/i);
      expect(startTag, `${request.kind} start time value`).toMatch(/value=""/i);
      expect(startTag, `${request.kind} must not default to 10:00`).not.toContain('10:00');
    }
  });

  it('runAllBuildChecks refreshes .selfcheck-build-results.json with all Stage 1-6+ build checks', async () => {
    const results = await runAllBuildChecks(loaded);
    expect(results.rows.length).toBeGreaterThanOrEqual(58);
    const failed = results.rows.filter((r) => r.status === 'FAIL');
    expect(
      failed,
      failed.map((f) => `${f.id}: ${f.detail}`).join('\n'),
    ).toHaveLength(0);

    const calIds = Array.from({ length: 13 }, (_, i) => `CAL-${String(i + 1).padStart(2, '0')}`);
    for (const id of calIds) {
      const row = results.rows.find((r) => r.id === id);
      expect(row?.status, `${id}: ${row?.detail}`).toBe('PASS');
    }

    const summaryLines = results.rows.map((r) => `  ${r.id}: ${r.status} — ${r.detail}`);
    console.log(
      `[Stage 6 Build Checks] Total=${results.rows.length}, Pass=${results.rows.filter((r) => r.status === 'PASS').length}, NotRun=${results.rows.filter((r) => r.status === 'NOT RUN').length}\n${summaryLines.join('\n')}`,
    );
  }, 60000);
});
