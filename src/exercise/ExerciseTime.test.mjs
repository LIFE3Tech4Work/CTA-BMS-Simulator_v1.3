/**
 * Active time and the exercise clock: what is counted, how it is shown, that it
 * survives a round trip through the server, and what speed the board runs at.
 *
 * Runs against the real store, session, backend and engine. Only the Supabase client
 * is faked, as an in-memory attempts table.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';

process.env.TZ = 'America/New_York';

globalThis.window = globalThis;
const handlers = {};
window.addEventListener = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };
const fire = (type) => (handlers[type] || []).forEach((fn) => fn({}));
globalThis.document = { hidden: false, visibilityState: 'visible', addEventListener: window.addEventListener };
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; }
};

const UID = 'user-1';
let table;
const answer = (data) => Promise.resolve({ data, error: null });
window.supabase = {
  createClient: () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: UID } } }),
      getSession: () => Promise.resolve({ data: { session: {} } }),
      signOut: () => Promise.resolve()
    },
    from: (name) => ({
      select: () => answer(name === 'attempts' ? Object.values(table) : []),
      upsert: (row) => {
        // Postgres hands timestamps back in its own format, not the one it was sent.
        table[row.exercise_id] = JSON.parse(JSON.stringify(
          { ...row, started_at: row.started_at.replace('Z', '+00:00') }));
        return answer(null);
      }
    })
  })
};

const require = createRequire(import.meta.url);
require('../simulation/Engine.js');
require('../simulation/TMY3Projector.js');
require('../auth/SupabaseBackend.js');
require('./ExerciseStore.js');
require('./ExerciseSession.js');
const ES = window.ExerciseStore, B = window.SupabaseBackend;
const S = window.ExerciseSession, engine = window.SimulationEngine;

const MIN = 60000;
const attempt = () => ES.attemptFor('ex-1', UID);
const flush = () => vi.advanceTimersByTimeAsync(0);
function work(minutes) {
  for (let i = 0; i < minutes; i++) { fire('keydown'); vi.advanceTimersByTime(MIN); }
}
function setVisible(on) {
  document.hidden = !on;
  document.visibilityState = on ? 'visible' : 'hidden';
  fire('visibilitychange');
}
function open(id) {
  if (id) localStorage.setItem('cta_exercise_active', id);
  else localStorage.removeItem('cta_exercise_active');
  fire('cta-exercise-changed');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T15:00:00Z'));
  Object.keys(store).forEach((k) => delete store[k]);
  table = {};
  window.CTA_CONFIG = {};
  window.CTAAuthOperator = UID;
  localStorage.setItem('cta_exercises', JSON.stringify([
    { id: 'ex-1', title: 'One', unitId: 'X', published: true, assignedTo: [UID], goal: { diagnosisOnly: true } },
    { id: 'ex-2', title: 'Two', unitId: 'X', published: true, assignedTo: [UID], goal: {}, simSpeed: '3600x' }
  ]));
  engine._reset();
  engine.setSpeed('60x');
});

afterEach(() => {
  ES.stopTimer();
  open(null);
  engine._reset();
  document.hidden = false;
  vi.useRealTimers();
});

describe('counting active time', () => {
  it('counts continuous work', () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    work(10);
    ES.stopTimer();
    expect(attempt().activeMs).toBe(10 * MIN);
  });

  it('stops two minutes after the last click or key', () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    work(5);                              // last key is one minute before the end
    vi.advanceTimersByTime(60 * MIN);
    expect(attempt().activeMs).toBe(6 * MIN);
  });

  it('resumes from the next click without counting the idle stretch', () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    vi.advanceTimersByTime(30 * MIN);     // 2 counted, 28 idle
    fire('pointerdown');
    vi.advanceTimersByTime(MIN);
    ES.stopTimer();
    expect(attempt().activeMs).toBe(3 * MIN);
  });

  it('does not count a hidden tab', () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    vi.advanceTimersByTime(MIN);
    setVisible(false);
    vi.advanceTimersByTime(30000);
    setVisible(true);
    fire('keydown');
    vi.advanceTimersByTime(MIN);
    ES.stopTimer();
    expect(attempt().activeMs).toBe(2 * MIN);
  });

  it('includes the time up to the pass and then stops', () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    vi.advanceTimersByTime(65000);
    ES.saveDiagnosis('ex-1', UID, 'because');
    ES.check(ES.getExercise('ex-1'), UID);
    vi.advanceTimersByTime(4000);
    expect(ES.check(ES.getExercise('ex-1'), UID).passed).toBe(true);
    work(5);
    expect(attempt().activeMs).toBe(69000);
  });

  it('starts counting when an exercise was already open at sign-in', () => {
    ES.startAttempt('ex-1', UID);
    window.CTAAuthOperator = null; open('ex-1');
    window.CTAAuthOperator = UID; S.sync();
    vi.advanceTimersByTime(MIN);
    expect(attempt().activeMs).toBe(MIN);
  });
});

describe('showing active time', () => {
  it('shows hours and minutes', () => {
    expect(ES.durationOf({ activeMs: 65 * MIN })).toBe('1h 05m');
    expect(ES.durationOf({ activeMs: 12 * MIN })).toBe('12m');
    expect(ES.durationOf({ activeMs: 20000 })).toBe('under 1m');
  });

  it('never falls back to calendar time', () => {
    expect(ES.durationOf({ startedAt: '2026-08-01T00:00:00Z' })).toBe('not recorded');
    expect(ES.durationOf({ startedAt: '2026-08-01T00:00:00Z', completedAt: '2026-08-03T00:00:00Z' }))
      .toBe('not recorded');
  });

  it('marks an older attempt as partly counted once it is resumed', () => {
    localStorage.setItem('cta_exercise_attempts', JSON.stringify([
      { exerciseId: 'ex-1', operator: UID, startedAt: '2026-08-01T00:00:00Z', passed: false, actions: [] }]));
    open('ex-1');
    expect(ES.durationOf(attempt())).toBe('not recorded');
    work(3);
    expect(ES.durationOf(attempt())).toBe('3m+');
  });
});

describe('saving active time to the server', () => {
  beforeEach(() => { window.CTA_CONFIG = { supabaseUrl: 'x', supabasePublishableKey: 'y' }; });

  it('comes back after the local copy is gone, without leaking into progress', async () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    work(7);
    ES.stopTimer();
    await flush();
    localStorage.removeItem('cta_exercise_attempts');
    await B.syncDown();
    expect(ES.durationOf(attempt())).toBe('7m');
    expect(attempt().progress).toEqual({});
  });

  it('keeps newer local time when the server is behind', async () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    work(2);
    await flush();
    const stale = table['ex-1'];
    work(3);
    await flush();
    table['ex-1'] = stale;
    await B.syncDown();
    expect(attempt().activeMs).toBe(5 * MIN);
  });

  it('does not carry time into an attempt the instructor reset', () => {
    const row = { exercise_id: 'ex-1', student_id: UID, started_at: '2026-12-30T10:00:00+00:00', progress: { __activeMs: 5 } };
    expect(B._rowToAttempt(row, { startedAt: '2026-12-01T10:00:00Z', activeMs: 999 }).activeMs).toBe(5);
  });

  it('leaves attempts from before this existed as not recorded', async () => {
    table['ex-1'] = { exercise_id: 'ex-1', student_id: UID, started_at: '2026-08-01T00:00:00+00:00', passed_at: null, progress: { fanSpeed: 40 } };
    await B.syncDown();
    expect(ES.durationOf(attempt())).toBe('not recorded');
    expect(attempt().progress).toEqual({ fanSpeed: 40 });
  });

  it('keeps the diagnosis on the server when the exercise passes', async () => {
    ES.startAttempt('ex-1', UID); open('ex-1');
    ES.check(ES.getExercise('ex-1'), UID);   // not met yet: clears the hold timer
    ES.saveDiagnosis('ex-1', UID, 'stuck damper');
    ES.check(ES.getExercise('ex-1'), UID);
    vi.advanceTimersByTime(4000);
    ES.check(ES.getExercise('ex-1'), UID);
    await flush();
    expect(table['ex-1'].passed_at).toBeTruthy();
    expect(table['ex-1'].diagnosis).toBe('stuck damper');
  });
});

describe('exercise clock', () => {
  it('runs an exercise in real time and gives the board its speed back on exit', () => {
    open('ex-1');
    expect(engine.speed).toBe('1x');
    open(null);
    expect(engine.speed).toBe('60x');
    expect(engine.running).toBe(true);
  });

  it('uses the speed set on the exercise, including when switching between two', () => {
    open('ex-1'); open('ex-2');
    expect(engine.speed).toBe('3600x');
    open(null);
    expect(engine.speed).toBe('60x');
  });

  it('boots at the exercise speed only when one is open', () => {
    expect(S.bootSpeed()).toBe('60x');
    localStorage.setItem('cta_exercise_active', 'ex-1');
    expect(S.bootSpeed()).toBe('1x');
  });

  it('says Paused whenever the clock is stopped', () => {
    expect(engine.describeClock()).toMatchObject({ paused: false, label: '60\u00d7' });
    engine.pause();
    expect(engine.describeClock()).toMatchObject({ paused: true, label: 'Paused' });
  });

  it('opens on the current hour in winter and in summer', () => {
    ['2026-12-30T15:00:00Z', '2026-08-05T14:00:00Z'].forEach((iso) => {
      vi.setSystemTime(new Date(iso));
      expect(engine.dateForRow(engine.seasonalStartRow()).getHours()).toBe(10);
    });
  });
});
