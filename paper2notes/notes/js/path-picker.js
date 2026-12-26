// The compiler and the browser use the same inventory; keep its helpers usable without a DOM.
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.P2NPathPicker = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ROOT_ID = 'root';
  // nodes: [{id, kind, label, title, route, parent}], parent === null for root.
  function buildIndex(nodes) {
    var byId = new Map();
    var byRoute = new Map();
    var children = new Map();
    nodes.forEach(function (n) {
      byId.set(n.id, n);
      byRoute.set(n.route, n);
      var key = n.parent || '';
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(n);
    });
    function childrenOf(id) { return children.get(id) || []; }
    function chainOf(id) {
      var out = [];
      var node = byId.get(id);
      var guard = 0;
      while (node && guard < 100) {
        out.unshift(node);
        node = node.parent ? byId.get(node.parent) : null;
        guard += 1;
      }
      return out;
    }
    function trailOf(id) {
      return chainOf(id).slice(1, -1).map(function (n) { return n.label; });
    }
    function isWithinScope(id, scope) {
      return chainOf(id).some(function (n) { return n.id === scope; });
    }
    function searchText(node) {
      return [node.label, node.title, trailOf(node.id).join(' '), node.route].join(' ').toLowerCase();
    }
    return { nodes: nodes, byId: byId, byRoute: byRoute, childrenOf: childrenOf, chainOf: chainOf, trailOf: trailOf, isWithinScope: isWithinScope, searchText: searchText };
  }

  function matchesQuery(node, query, index) {
    var hay = index.searchText(node);
    var words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Predictable substring search over the label, title, ancestor trail and
    // route. Ordered-character (subsequence) matching is deliberately omitted:
    // it matches short numeric and alphabetic fragments across unrelated words
    // (e.g. "decay" inside "detection ... radioactivity") and shows false hits.
    return words.every(function (w) { return hay.indexOf(w) >= 0; });
  }

  function computeInitialScope(currentRoute, index) {
    var cur = index.byRoute.get(currentRoute);
    if (!cur) return ROOT_ID;
    if (cur.kind === 'section' || cur.kind === 'summary') return cur.parent;
    return cur.id;
  }

  function resultsFor(scope, query, index) {
    var q = String(query || '').trim().toLowerCase();
    if (q) {
      return index.nodes.filter(function (n) {
        return n.id !== ROOT_ID && index.isWithinScope(n.id, scope) && matchesQuery(n, q, index);
      });
    }
    return index.nodes.filter(function (n) { return n.id !== ROOT_ID && (n.id === scope || n.parent === scope); });
  }

  // Relative link from the page at fromRoute to the destination route, both
  // expressed relative to the notes root (e.g. "book5/ch01-radiation-and-radioactivity/25-3.html").
  function relativeHref(fromRoute, toRoute) {
    var fromDir = String(fromRoute).split('/').slice(0, -1);
    var toParts = String(toRoute).split('/');
    var i = 0;
    while (i < fromDir.length && i < toParts.length - 1 && fromDir[i] === toParts[i]) i += 1;
    var up = fromDir.length - i;
    var down = toParts.slice(i);
    return '../'.repeat(up) + down.join('/');
  }

  // Move the highlighted index by delta. wrap=true is used by Up/Down; the
  // non-wrapping case reports the exit boundary so Tab can leave the picker.
  function moveHighlight(active, count, delta, wrap) {
    if (count === 0) return { exit: delta < 0 ? 'backward' : 'forward' };
    var next = active + delta;
    if (next < 0) return wrap ? { active: ((next % count) + count) % count } : { exit: 'backward' };
    if (next >= count) return wrap ? { active: next % count } : { exit: 'forward' };
    return { active: next };
  }

  function isDrillable(node, index) {
    return index.childrenOf(node.id).length > 0;
  }

  function initPathPicker(nodes, currentRoute) {
    return import('./navigation.mjs').then(({ mountNavigation }) => mountNavigation(api, buildIndex(nodes), currentRoute));
  }

  var api = {
    buildIndex: buildIndex,
    computeInitialScope: computeInitialScope,
    matchesQuery: matchesQuery,
    resultsFor: resultsFor,
    relativeHref: relativeHref,
    moveHighlight: moveHighlight,
    isDrillable: isDrillable,
    initPathPicker: initPathPicker
  };

  if (typeof document !== 'undefined') {
    const { manifest, current } = document.currentScript.dataset;
    // The question grid loads independently. Reserve its final position before
    // the first rows appear, even when the navigation inventory arrives last.
    const header = document.querySelector('.p2n-top');
    if (current.startsWith('qb/')) header.classList.add('has-navigation');
    fetch(manifest).then(response => {
      if (!response.ok) throw new Error(`Navigation: ${response.status}`);
      return response.json();
    }).then(nodes => initPathPicker(nodes, current)).catch(error => {
      header.classList.remove('has-navigation');
      console.warn('Using native navigation', error);
    });
  }

  return api;
});
