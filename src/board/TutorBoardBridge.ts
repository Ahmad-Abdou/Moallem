import type { BoardManifest, SpotlightState } from '../shared/types';

export type HostToSimMessage =
  | { source: 'tutor-host'; type: 'goToStep'; stepId: string }
  | { source: 'tutor-host'; type: 'spotlight'; spotlight: SpotlightState }
  | { source: 'tutor-host'; type: 'setParam'; key: string; value: number }
  | { source: 'tutor-host'; type: 'setParams'; params: Record<string, number> }
  | { source: 'tutor-host'; type: 'setPaused'; paused: boolean };

export type SimToHostMessage =
  | { source: 'tutor-sim'; type: 'ready'; manifest?: Partial<BoardManifest> }
  | {
      source: 'tutor-sim';
      type: 'point';
      elementId: string;
      elementLabel: string;
      note?: string;
      xNorm?: number;
      yNorm?: number;
    }
  | { source: 'tutor-sim'; type: 'paramChange'; key: string; value: number }
  | { source: 'tutor-sim'; type: 'stepChange'; stepId: string };

export function isSimToHostMessage(data: unknown): data is SimToHostMessage {
  if (!data || typeof data !== 'object') return false;
  const msg = data as Record<string, unknown>;
  return msg.source === 'tutor-sim' && typeof msg.type === 'string';
}

/**
 * Injects the synchronous `window.TutorBoard` bridge into a sandboxed
 * simulation HTML document so Live Teacher tools drive custom simulations
 * immediately over `window.postMessage`.
 */
export function buildInjectedSimulationHtml(
  rawHtml: string,
  initialState: {
    stepId: string;
    params: Record<string, number>;
    paused: boolean;
  },
): string {
  const serializedInit = JSON.stringify(initialState).replace(/</g, '\\u003c');

  const bridgeScript = `<script>
(function () {
  var init = ${serializedInit};
  var state = {
    stepId: init.stepId || '',
    params: Object.assign({}, init.params || {}),
    paused: Boolean(init.paused),
    spotlight: null
  };

  var listeners = {
    step: [],
    spotlight: [],
    param: [],
    pause: []
  };

  var customHandlers = {
    goToStep: null,
    spotlight: null,
    setParam: null,
    setPaused: null
  };

  function postToHost(payload) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(Object.assign({ source: 'tutor-sim' }, payload), '*');
      }
    } catch (err) {}
  }

  function applyDomSpotlight(sp) {
    var oldRing = document.getElementById('__tutorboard_spotlight_ring');
    if (oldRing && oldRing.parentNode) {
      oldRing.parentNode.removeChild(oldRing);
    }
    if (!sp || !sp.elementId) return;
    var esc = window.CSS && CSS.escape ? CSS.escape(sp.elementId) : sp.elementId.replace(/"/g, '\\"');
    var target = document.querySelector('[data-board-id="' + esc + '"]') || document.getElementById(sp.elementId);
    if (!target) return;
    var rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    var colors = {
      amber: '#F59E0B',
      sky: '#38BDF8',
      emerald: '#34D399',
      rose: '#FB7185'
    };
    var color = colors[sp.color || 'amber'] || '#F59E0B';
    var ring = document.createElement('div');
    ring.id = '__tutorboard_spotlight_ring';
    ring.style.cssText = [
      'position:fixed',
      'pointer-events:none',
      'z-index:99999',
      'left:' + Math.max(2, rect.left - 5) + 'px',
      'top:' + Math.max(2, rect.top - 5) + 'px',
      'width:' + (rect.width + 10) + 'px',
      'height:' + (rect.height + 10) + 'px',
      'border:2px solid ' + color,
      'border-radius:10px',
      'box-shadow:0 0 18px ' + color + '66',
      'transition:all 200ms ease'
    ].join(';');
    document.body.appendChild(ring);
  }

  function emitEvent(name, detail) {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail: detail }));
    } catch (e) {}
  }

  function receiveStep(stepId) {
    state.stepId = stepId;
    if (typeof customHandlers.goToStep === 'function') {
      try { customHandlers.goToStep(stepId); } catch (e) {}
    }
    listeners.step.forEach(function (fn) {
      try { fn(stepId); } catch (e) {}
    });
    emitEvent('tutorboard:step', { stepId: stepId });
  }

  function receiveSpotlight(sp) {
    state.spotlight = sp;
    if (typeof customHandlers.spotlight === 'function') {
      try { customHandlers.spotlight(sp); } catch (e) {}
    } else {
      applyDomSpotlight(sp);
    }
    listeners.spotlight.forEach(function (fn) {
      try { fn(sp); } catch (e) {}
    });
    emitEvent('tutorboard:spotlight', sp);
  }

  function receiveParam(key, value) {
    state.params[key] = value;
    if (typeof customHandlers.setParam === 'function') {
      try { customHandlers.setParam(key, value); } catch (e) {}
    }
    listeners.param.forEach(function (fn) {
      try { fn(key, value, state.params); } catch (e) {}
    });
    emitEvent('tutorboard:param', { key: key, value: value, params: state.params });
  }

  function receivePaused(paused) {
    state.paused = Boolean(paused);
    if (typeof customHandlers.setPaused === 'function') {
      try { customHandlers.setPaused(state.paused); } catch (e) {}
    }
    listeners.pause.forEach(function (fn) {
      try { fn(state.paused); } catch (e) {}
    });
    emitEvent('tutorboard:pause', { paused: state.paused });
  }

  var api = {
    goToStep: function (stepId) {
      receiveStep(stepId);
      postToHost({ type: 'stepChange', stepId: stepId });
    },
    spotlight: function (elementIdOrState, note, style, color) {
      var sp = typeof elementIdOrState === 'object'
        ? elementIdOrState
        : (elementIdOrState ? { elementId: elementIdOrState, note: note, style: style || 'ring', color: color || 'amber', timestamp: Date.now() } : null);
      receiveSpotlight(sp);
    },
    setParam: function (key, value) {
      var num = Number(value);
      if (!Number.isFinite(num)) return;
      receiveParam(key, num);
      postToHost({ type: 'paramChange', key: key, value: num });
    },
    setPaused: function (paused) {
      receivePaused(paused);
    },
    emitReady: function (manifest) {
      postToHost({ type: 'ready', manifest: manifest });
    },
    emitPoint: function (elementId, elementLabel, note, xNorm, yNorm) {
      postToHost({
        type: 'point',
        elementId: String(elementId || 'simulation'),
        elementLabel: String(elementLabel || elementId || 'Simulation'),
        note: note,
        xNorm: xNorm,
        yNorm: yNorm
      });
    },
    onStep: function (fn) { if (typeof fn === 'function') listeners.step.push(fn); },
    onSpotlight: function (fn) { if (typeof fn === 'function') listeners.spotlight.push(fn); },
    onParam: function (fn) { if (typeof fn === 'function') listeners.param.push(fn); },
    onPause: function (fn) { if (typeof fn === 'function') listeners.pause.push(fn); },
    getStep: function () { return state.stepId; },
    getParams: function () { return Object.assign({}, state.params); },
    isPaused: function () { return state.paused; }
  };

  // Allow simulation scripts to either call api.onStep(fn) or assign TutorBoard.goToStep = fn
  ['goToStep', 'spotlight', 'setParam', 'setPaused'].forEach(function (methodName) {
    var defaultFn = api[methodName];
    Object.defineProperty(api, methodName, {
      configurable: true,
      enumerable: true,
      get: function () { return defaultFn; },
      set: function (fn) {
        if (typeof fn === 'function') {
          customHandlers[methodName] = fn;
        }
      }
    });
  });

  window.TutorBoard = api;

  window.addEventListener('message', function (ev) {
    var msg = ev.data;
    if (!msg || typeof msg !== 'object' || msg.source !== 'tutor-host') return;
    if (msg.type === 'goToStep') receiveStep(msg.stepId);
    else if (msg.type === 'spotlight') receiveSpotlight(msg.spotlight);
    else if (msg.type === 'setParam') receiveParam(msg.key, msg.value);
    else if (msg.type === 'setParams' && msg.params) {
      Object.keys(msg.params).forEach(function (k) {
        receiveParam(k, msg.params[k]);
      });
    } else if (msg.type === 'setPaused') receivePaused(msg.paused);
  });

  // Fallback click handler for [data-board-id] elements inside simulation DOM
  document.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-board-id]') : null;
    if (!el) return;
    var w = window.innerWidth || 1;
    var h = window.innerHeight || 1;
    api.emitPoint(
      el.getAttribute('data-board-id'),
      el.getAttribute('data-board-label') || el.getAttribute('data-board-id'),
      undefined,
      Number((ev.clientX / w).toFixed(3)),
      Number((ev.clientY / h).toFixed(3))
    );
  });

  window.addEventListener('DOMContentLoaded', function () {
    api.emitReady();
    requestAnimationFrame(function () {
      try {
        window.dispatchEvent(new Event('resize'));
      } catch (e) {}
    });
  });
})();
</script>`;

  const baseStyle = `<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: #0F172A;
    color: #E2E8F0;
    font-family: Inter, 'Segoe UI', system-ui, -apple-system, sans-serif;
  }
</style>`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${baseStyle}\n${bridgeScript}`);
  }
  if (/<html[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${baseStyle}${bridgeScript}</head>`);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseStyle}${bridgeScript}</head><body>${rawHtml}</body></html>`;
}
