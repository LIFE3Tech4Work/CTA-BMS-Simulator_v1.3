/**
 * ExerciseSession.js — keeps the exercise timer and the simulation clock in step with
 * whichever exercise is open.
 *
 * Both used to depend on the START button: the timer was started there and nowhere
 * else, so reloading the page or signing back in with an exercise still open left the
 * student working with nothing counting. Everything here is derived from two facts
 * instead — who is signed in and which exercise is active — so any route into or out
 * of an exercise is covered.
 *
 * No import/export — exposes window.ExerciseSession
 */
(function () {
  'use strict';

  var ACTIVE_KEY = 'cta_exercise_active';

  // The board outside an exercise. At 60× a one-hour class moves the building two and a
  // half days, which is fine for exploring and wrong for an exercise.
  var BOARD_SPEED = '60x';
  var EXERCISE_SPEED = '1x';

  // What an instructor can choose per exercise.
  var SPEED_OPTIONS = [
    { value: '1x', label: 'Real time (1\u00d7)' },
    { value: '60x', label: '60\u00d7 \u2014 1 simulated hour per minute' },
    { value: '3600x', label: '3600\u00d7 \u2014 1 simulated hour per second' }
  ];

  var open = null;     // { key, id, operator, preview }
  var before = null;   // { speed, running } the board had before the exercise opened

  function speedFor(ex) {
    var s = ex && ex.simSpeed;
    return SPEED_OPTIONS.some(function (o) { return o.value === s; }) ? s : EXERCISE_SPEED;
  }

  /** The exercise on screen for the signed-in user, or null. */
  function current() {
    var ES = window.ExerciseStore, op = window.CTAAuthOperator, id = null;
    try { id = localStorage.getItem(ACTIVE_KEY); } catch (e) {}
    if (!ES || !op || !id) return null;
    var ex = ES.getExercise(id);
    if (!ex) return null;
    var mine = (ex.assignedTo || []).indexOf(op) !== -1;
    var A = window.AuthHelpers, level = window.CTAAuthLevel;
    var preview = !mine && !!(A && A.hasPrivilege && level && A.hasPrivilege(level, 'Engr'));
    if (!mine && !preview) return null;
    return { key: id + '|' + op, id: id, operator: op, preview: preview, exercise: ex };
  }

  /** Put the clock at the open exercise's speed. Also used by RESTART. */
  function applySpeed() {
    var cur = current(), eng = window.SimulationEngine;
    if (cur && eng) eng.setSpeed(speedFor(cur.exercise));
  }

  function restoreBoard() {
    var eng = window.SimulationEngine;
    if (eng && before) {
      eng.setSpeed(before.speed);
      if (!before.running) eng.pause();
    }
    before = null;
  }

  function sync() {
    var cur = current(), ES = window.ExerciseStore, eng = window.SimulationEngine;
    if (open && (!cur || cur.key !== open.key)) {
      if (ES && !open.preview) ES.stopTimer();
      open = null;
      if (!cur) restoreBoard();
    }
    if (!cur) return;
    if (!open) {
      open = cur;
      if (eng && !before) {
        // 'pause' with nothing running is the engine before bootstrap or after an
        // explicit pause; either way 60× is the rate the board resumes at.
        before = { speed: eng.speed === 'pause' ? BOARD_SPEED : eng.speed, running: eng.running };
      }
      applySpeed();
    }
    // Safe to repeat: a timer already running for this attempt is left alone.
    if (ES && !cur.preview) ES.startTimer(cur.id, cur.operator);
  }

  /** Speed the clock should start at when the page boots. */
  function bootSpeed() {
    var cur = current();
    if (cur) before = { speed: BOARD_SPEED, running: true };
    return cur ? speedFor(cur.exercise) : BOARD_SPEED;
  }

  window.addEventListener('cta-exercise-changed', sync);

  window.ExerciseSession = {
    SPEED_OPTIONS: SPEED_OPTIONS,
    speedFor: speedFor,
    applySpeed: applySpeed,
    bootSpeed: bootSpeed,
    sync: sync
  };
})();
