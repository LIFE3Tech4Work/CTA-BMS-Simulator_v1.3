/* BottomStatusBar.jsx — Bottom status bar for SymmetrE Station
 * Shows: simulation clock timestamp | selected point BACnet path | product branding
 * No import/export — exposes window.BottomStatusBar
 * Reads from: window.SimulationContext, window.PointRegistryContext
 */

const BottomStatusBar = (function() {
  const { useContext, useMemo, useState, useEffect } = React;

  // ─── Timestamp Formatting ───────────────────────────────────────────────────
  // EDT or EST from the simulated date itself. Taken from the browser's zone because
  // the hours beside it, and every schedule in the app, are read in that zone too.
  function zoneLabel(date) {
    const part = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
      .formatToParts(date).find(function (p) { return p.type === 'timeZoneName'; });
    return part ? part.value : '';
  }

  // Formats simulation time as: "Aug 17, 2025 14:30:00 EDT"
  function formatSimulationTimestamp(currentRow, interpolationFraction, overrideDate) {
    // The engine owns the clock. This used to reconstruct the date from a
    // hardcoded May 1 2026 base, which stamped August weather with a June date
    // once the simulator moved to the full Jul 2025 – Jun 2026 fiscal year.
    // getCurrentTimestamp() also resolves the seasonal opening row, which a
    // context row of 1 does not reflect before the clock is started.
    const eng = window.SimulationEngine;
    let simDate;
    // A season preset holds a real recorded reading from a specific day, so the
    // clock shows THAT day — otherwise picking Winter left the clock on the live
    // summer date while every reading beside it said January.
    if (overrideDate) {
      simDate = overrideDate;
    } else if (eng && typeof eng.getCurrentTimestamp === 'function') {
      // The engine is always at least as fresh as the context, which mirrors it
      // through tick events and still reads row 1 before the clock is started.
      simDate = eng.getCurrentTimestamp();
    } else {
      const startDate = (eng && eng.BASE_DATE)
        ? new Date(eng.BASE_DATE.getTime())
        : new Date('2025-07-01T00:00:00-04:00');
      const totalHours = (currentRow - 1) + (interpolationFraction || 0);
      simDate = new Date(startDate.getTime() + totalHours * 3600000);
    }

    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const month = months[simDate.getMonth()];
    const day = simDate.getDate();
    const year = simDate.getFullYear();
    const hours = String(simDate.getHours()).padStart(2, '0');
    const minutes = String(simDate.getMinutes()).padStart(2, '0');
    const seconds = String(simDate.getSeconds()).padStart(2, '0');

    return month + ' ' + day + ', ' + year + ' ' + hours + ':' + minutes + ':' + seconds + ' ' + zoneLabel(simDate);
  }

  /**
   * The clock's speed, or PAUSED. Polls the engine because pausing stops the ticks that
   * would otherwise redraw it — the reason a frozen clock used to say nothing.
   * props: { detail } also spells the rate out.
   */
  function ClockBadge(props) {
    const [, redraw] = useState(0);
    useEffect(function () {
      const t = setInterval(function () { redraw(function (n) { return n + 1; }); }, 500);
      return function () { clearInterval(t); };
    }, []);
    const eng = window.SimulationEngine;
    if (!eng || !eng.describeClock) return null;
    const c = eng.describeClock();
    return React.createElement('span', {
      'data-clock-badge': 'true',
      title: c.paused ? c.detail + '. Use Action \u25b8 Start Simulation to run it.'
                      : 'Simulated clock speed: ' + c.detail,
      style: {
        fontSize: '10.5px', fontWeight: 800, letterSpacing: '.2px', whiteSpace: 'nowrap',
        flexShrink: 0, padding: '1px 7px', borderRadius: '999px',
        color: c.paused ? '#ffd79a' : '#cfe2f7',
        background: c.paused ? 'rgba(230,162,60,.22)' : 'rgba(91,155,213,.18)',
        border: '1px solid ' + (c.paused ? '#a5721f' : '#3d6f9e')
      }
    }, c.paused ? 'PAUSED' : 'Clock ' + c.label + (props.detail || c.label === '1\u00d7' ? ' \u00b7 ' + c.detail : ''));
  }
  window.ClockBadge = ClockBadge;

  // ─── Component ──────────────────────────────────────────────────────────────
  function StatusBar() {
    const simulation = useContext(window.SimulationContext);
    const pointRegistry = useContext(window.PointRegistryContext);

    // Weather override state, so the clock can follow a season selection.
    const [ovr, setOvr] = useState(function () {
      return window.WeatherOverride ? window.WeatherOverride.getState() : { active: false };
    });
    useEffect(function () {
      if (!window.WeatherOverride) return;
      return window.WeatherOverride.subscribe(setOvr);
    }, []);

    // Follow the engine while it runs, even under an override — otherwise Start
    // Simulation looks broken. The override's own date is shown only when paused,
    // where it stops a Winter reading sitting beside a July date.
    // Tick purely to re-render; the value itself is read fresh below. Holding it in
    // state meant a stale flag decided which date to show.
    const [, tick] = useState(0);
    useEffect(function () {
      var t = setInterval(function () { tick(function (n) { return n + 1; }); }, 500);
      return function () { clearInterval(t); };
    }, []);

    const engineRunning = !!(window.SimulationEngine && window.SimulationEngine.running);
    // No substitute date any more: applying a preset moves the engine to that date, so
    // the engine's own clock already reads January under a Winter override. Overriding
    // the display on top of that is what made paused and running disagree.
    const overrideDate = null;

    // Format the current simulation timestamp
    const timestamp = useMemo(function() {
      return formatSimulationTimestamp(
        simulation.currentRow || 1,
        simulation.interpolationFraction || 0,
        overrideDate
      );
    }, [simulation.currentRow, simulation.interpolationFraction, overrideDate, engineRunning]);

    // Get selected point BACnet path (if any)
    const selectedPointPath = useMemo(function() {
      if (simulation.selectedPoint) {
        return simulation.selectedPoint;
      }
      return '';
    }, [simulation.selectedPoint]);

    return React.createElement('div', {
      className: 'h-7 bg-gray-800 border-t border-gray-700 px-3 flex items-center justify-between text-xs select-none overflow-hidden',
      role: 'status',
      'aria-label': 'Status bar'
    },
      // Left: Simulation clock timestamp
      React.createElement('div', {
        className: 'flex items-center gap-2 text-gray-300',
        'aria-label': 'Simulation time'
      },
        React.createElement('span', {
          // Green whenever time is advancing, whatever the weather is doing.
          className: engineRunning ? 'text-green-400' : '',
          style: engineRunning ? null : { color: '#ff9bec' }
        }, '●'),
        React.createElement('span', { className: 'whitespace-nowrap' }, timestamp),
        React.createElement(ClockBadge, { detail: true }),
        // Says why the clock is not advancing, rather than leaving a frozen
        // timestamp looking like a stalled app.
        (ovr && ovr.active) ? React.createElement('span', {
          style: { color: '#ff9bec', fontWeight: 700, letterSpacing: '.3px' },
          title: engineRunning
            ? 'Outdoor conditions are held; the clock is running.'
            : 'Outdoor conditions and the clock are both held at this reading.'
        // While running, only the weather is held — saying "HELD" alone next to a
        // ticking clock is what made this look like a frozen simulation.
        }, engineRunning ? 'WEATHER HELD — clock running' : 'HELD — weather override') : null
      ),
      // Center: Selected point BACnet path
      React.createElement('div', {
        className: 'flex-1 text-center text-gray-400 font-mono',
        'aria-label': 'Selected point'
      }, selectedPointPath || ''),
      // Right: Product branding
      React.createElement('div', {
        className: 'text-gray-500 italic'
      }, 'LIFE3 SymmetrE R410.2')
    );
  }

  return StatusBar;
})();

// Expose globally
window.BottomStatusBar = BottomStatusBar;
