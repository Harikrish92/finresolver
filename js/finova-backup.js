/* ============================================================
   finova-backup.js — shared helpers for FINOVA's AI calls
   FinResolver · finresolver.in

   Used by both js/advisor.js (Classic) and v2/fr-advisor.js (Modern).
   ============================================================ */

window.FinovaBackup = (function () {
  'use strict';

  var MODELS_URL         = 'https://openrouter.ai/api/v1/models';  // public, no key needed
  var MODELS_TIMEOUT_MS  = 5000;
  var REQUEST_TIMEOUT_MS = 60000;

  /* Backup models, best first. Free models are withdrawn from OpenRouter
     without notice; the retired ones are filtered out by liveModels().
     Avoid `openrouter/free` here — it can route to a safety classifier that
     replies "User Safety: safe". */
  var MODELS = [
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'z-ai/glm-5.3:free',
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'nvidia/nemotron-3.5-lightning:free',
    'google/gemma-4-26b-a4b-it:free'
  ];

  /* fetch() that gives up after `ms`, covering the response body too. */
  async function fetchJson(url, options, ms) {
    var ctrl  = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms) : null;
    try {
      var resp = await fetch(url, Object.assign({}, options, ctrl ? { signal: ctrl.signal } : {}));
      var data = await resp.json().catch(function (e) {
        if (e && e.name === 'AbortError') throw e;
        return {};
      });
      return { ok: resp.ok, status: resp.status, data: data };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /* MODELS minus those OpenRouter no longer lists — one unknown model can get
     the whole request rejected. Looked up once per page load; if the lookup
     fails, the full list is used and retried next time. */
  var _live = null;
  async function liveModels() {
    if (_live) return _live;
    try {
      var r   = await fetchJson(MODELS_URL, {}, MODELS_TIMEOUT_MS);
      var ids = (r.data.data || []).map(function (m) { return m.id; });
      var live = MODELS.filter(function (id) { return ids.indexOf(id) !== -1; });
      if (r.ok && live.length) return (_live = live);
    } catch (e) { /* offline or blocked — fall through */ }
    return MODELS;
  }

  /* Error carrying the HTTP status, so failures can be explained. */
  function httpError(message, status) {
    var e = new Error(message);
    e.status = status;
    return e;
  }

  /* POST a chat completion. Throws httpError on any failure, including errors
     OpenRouter reports inside a 200 response. */
  async function post(url, key, body) {
    var r = await fetchJson(url, {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': 'Bearer ' + key,
        'HTTP-Referer':  location.origin,
        'X-Title':       'FinResolver FINOVA'
      },
      body: JSON.stringify(body)
    }, REQUEST_TIMEOUT_MS);
    var err = r.data.error;
    if (!r.ok || err) {
      throw httpError((err && err.message) || 'BACKUP_API_ERROR', r.ok ? Number(err.code) || 0 : r.status);
    }
    return r.data;
  }

  /* A rejected key or empty balance fails for every model — don't keep trying. */
  function isAccountError(e) { return !!e && (e.status === 401 || e.status === 402); }

  /* Keeps the last `max` messages, starting on a user turn (the Claude API
     rejects a conversation that opens with an assistant message). */
  function trimHistory(history, max) {
    while (history.length > max) history.shift();
    while (history.length && history[0].role !== 'user') history.shift();
  }

  function code(e) {
    if (!e) return '';
    if (e.message === 'NOT_CONFIGURED') return 'not used';
    if (e.message === 'RATE_LIMIT') return '429';
    if (e.status) return String(e.status);
    if (e.name === 'AbortError') return 'timeout';
    if (e.name === 'TypeError') return 'network';
    if (e.message === 'BACKUP_TRUNCATED' || e.message === 'EMPTY_RESPONSE') return 'no answer';
    return 'error';
  }

  /* What to tell the user when no provider answered. `err` is the last
     failure; err.primary is the Claude failure that led to the backup. The
     trailing codes let a phone user report the cause without a console. */
  function failureText(err) {
    var both = err && err.primary ? [err.primary, err] : [err];
    var text = "Couldn't reach the advisor. Please try again in a moment.";
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return "You're offline. FINOVA needs an internet connection.";
    }
    if (err && err.status === 429) {
      text = 'FINOVA has reached its usage limit for now. Please try again later.';
    } else if (isAccountError(err)) {
      text = "FINOVA's AI service isn't accepting requests right now. Please contact support.";
    }
    return text + ' (' + (both.length === 2 ? 'AI: ' + code(both[0]) + ' · backup: ' + code(both[1]) : code(err)) + ')';
  }

  return {
    liveModels: liveModels, post: post, httpError: httpError,
    isAccountError: isAccountError, trimHistory: trimHistory, failureText: failureText
  };
})();
