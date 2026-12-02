'use strict';

(function expose(root) {
  const policy = typeof module !== 'undefined' && module.exports ? require('./work-mode.generated') : root.CommunityWorkModePolicy;
  const { setting, defaultMode, modes, terms } = policy;
  const normalize = value => Object.hasOwn(modes, value) ? value : defaultMode;
  const fromDatabase = database => normalize(database?.foundationSettings?.[setting] ?? database?.settings?.[setting]);
  const translatable = mode => {
    const index = mode === 'village' ? 1 : 0;
    // Several community expressions share a village equivalent. Use the first,
    // preferred spelling when converting older built-in wording to community.
    const map = new Map();
    for (const pair of terms) if (!map.has(pair[1-index])) map.set(pair[1-index], pair[index]);
    const patterns = [...map.keys()].sort((a, b) => b.length - a.length);
    const expression = new RegExp('\\{[^{}]+\\}|' + patterns.join('|'), 'gu');
    return { map, expression };
  };
  const dictionaries = Object.fromEntries(Object.keys(modes).map(mode => [mode, translatable(mode)]));
  function edits(value, mode) {
    const { map, expression } = dictionaries[normalize(mode)];
    return Array.from(String(value ?? '').matchAll(expression), match => ({
      start: match.index, end: match.index + match[0].length, value: map.get(match[0]),
    })).filter(edit => edit.value !== undefined);
  }
  function wording(value, mode) {
    const { map, expression } = dictionaries[normalize(mode)];
    return String(value ?? '').replace(expression, match => map.get(match) ?? match);
  }
  const api = { setting, defaultMode, modes, normalize, fromDatabase, wording, edits };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CommunityWorkMode = api;
})(typeof window === 'undefined' ? globalThis : window);
