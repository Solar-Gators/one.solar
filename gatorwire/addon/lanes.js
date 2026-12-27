/**
 * GatorWire: how the board of pins and wires is laid out, so that a wire never crosses a box it isn't connected to.
 *
 * A wire that passes a column without stopping there gets an empty lane of its own in that column, as if the lane were
 * one more box. Boxes and lanes are ordered to cross as few wires as possible, then moved up or down so wires run as
 * straight as they can. Wires bend only in the gaps between columns, and their numbers sit in those gaps.
 *
 *   arrangeLanes   the order of boxes and lanes in each column        placeLanes  how far down each one goes
 *   layBoard       does both on the page and works out every wire's route
 *   routePath      a route as an SVG path                              labelSpots  where the wires' numbers go
 *   crossingPath   the short pieces of a route that lie over another wire
 *
 * hooks.mjs also copies these functions, as text, into the read-only page (LANE_CODE): keep them free of imports and backticks.
 * A wire here is { id, a: [box, pin], b: [box, pin] }; columns are lists of { id, pins: [names] }.
 */

/** Which column each end is in, left end first. Wires within one column, or with an end off the board, aren't drawn. */
function laneWires(columns, wires) {
  var at = {}, out = [];
  columns.forEach(function (boxes, c) { boxes.forEach(function (b) { if (!at["$" + b.id]) at["$" + b.id] = { c: c, pins: b.pins }; }); });
  wires.forEach(function (w) {
    var l = at["$" + w.a[0]], r = at["$" + w.b[0]], a = w.a, b = w.b;
    if (!l || !r || l.c === r.c) return;
    if (l.c > r.c) { var t = l; l = r; r = t; a = w.b; b = w.a; }
    out.push({ id: w.id, a: a, b: b, from: l.c, to: r.c, i: l.pins.indexOf(a[1]), j: r.pins.indexOf(b[1]) });
  });
  out.sort(function (p, q) { return p.i - q.i || p.j - q.j; });
  return out;
}

/**
 * [[{ id } or { lane, wires }]] for each column. `free`: boxes may change places too; without it only the lanes move,
 * so the order somebody dragged the boxes into stays.
 */
export function arrangeLanes(columns, wires, free) {
  var drawn = laneWires(columns, wires);
  var order = columns.map(function (boxes, c) { return boxes.map(function (b, n) { return { id: b.id, key: "$" + b.id, first: n }; }); });
  drawn.forEach(function (w) {
    w.keys = {}; w.subs = {};
    w.keys[w.from] = "$" + w.a[0]; w.subs[w.from] = w.i;
    w.keys[w.to] = "$" + w.b[0]; w.subs[w.to] = w.j;
    for (var c = w.from + 1; c < w.to; c++) {
      var key = "lane " + w.a[0] + " > " + w.b[0];
      var lane = order[c].filter(function (x) { return x.key === key; })[0];
      if (!lane) { lane = { lane: true, key: key, wires: [] }; order[c].push(lane); }
      w.keys[c] = key; w.subs[c] = lane.wires.length;
      lane.wires.push(w.id);
    }
  });
  // Each gap's wires, with the box or lane at both sides; n is where that is in its column.
  var gapWires = order.slice(1).map(function (right, g) {
    function find(items, key) { return items.filter(function (x) { return x.key === key; })[0]; }
    return drawn.filter(function (w) { return w.from <= g && w.to > g; }).map(function (w) { return { l: find(order[g], w.keys[g]), ls: w.subs[g], r: find(right, w.keys[g + 1]), rs: w.subs[g + 1] }; });
  });
  var work = 0, ENOUGH = 6e6;   // a very busy board settles for the best order found so far, instead of making people wait
  function number(c) { for (var i = 0; i < order[c].length; i++) order[c][i].n = i; }
  function crossings(g) {
    var ends = gapWires[g], sum = 0;
    if (!ends) return 0;
    work += ends.length * ends.length;
    number(g); number(g + 1);
    for (var p = 0; p < ends.length; p++) {
      for (var q = p + 1; q < ends.length; q++) {
        var a = ends[p], b = ends[q];
        if ((a.l.n - b.l.n || a.ls - b.ls) * (a.r.n - b.r.n || a.rs - b.rs) < 0) sum++;
      }
    }
    return sum;
  }
  function moved(c) {   // boxes out of the order they came in: only worth it if it saves a crossing
    var sum = 0, boxes = order[c].filter(function (x) { return !x.lane; });
    for (var p = 0; p < boxes.length; p++) for (var q = p + 1; q < boxes.length; q++) if (boxes[p].first > boxes[q].first) sum += 0.01;
    return sum;
  }
  function cost(c) { return crossings(c - 1) + crossings(c) + moved(c); }
  function byNeighbours(c, side) {
    var place = {};
    (order[c + side] || []).forEach(function (x, n) { place[x.key] = n * 1000; });
    var mean = {};
    order[c].forEach(function (x, n) {
      var sum = 0, count = 0;
      drawn.forEach(function (w) { if (w.keys[c] === x.key && w.keys[c + side] !== undefined) { sum += place[w.keys[c + side]] + w.subs[c + side]; count++; } });
      mean[x.key] = count ? sum / count : n * 1000;
    });
    return order[c].slice().sort(function (x, y) { return mean[x.key] - mean[y.key]; });
  }
  function allowed(c, next) {   // when boxes may not change places, they go back in their own order, in the places boxes landed
    if (free) return next;
    var boxes = order[c].filter(function (x) { return !x.lane; });
    return next.map(function (x) { return x.lane ? x : boxes.shift(); });
  }
  function attempt(c, next) {
    var before = order[c], was = cost(c);
    order[c] = allowed(c, next);
    if (cost(c) < was - 0.001) return true;
    order[c] = before;
    return false;
  }
  function improve() {   // move one thing at a time, for as long as that helps
    for (var round = 0, better = true; better && round < 8; round++) {
      better = false;
      for (var k = 0; k < order.length; k++) {
        for (var n = 0; n < order[k].length; n++) {
          if ((!free && !order[k][n].lane) || work > ENOUGH) continue;
          for (var m = 0; m < order[k].length; m++) {
            if (m === n) continue;
            var next = order[k].slice();
            next.splice(m, 0, next.splice(n, 1)[0]);
            if (attempt(k, next)) { better = true; break; }
          }
        }
      }
    }
  }
  // Moving one thing at a time can get stuck, so several starts are tried and the best one is kept.
  var best = null, least = Infinity;
  function keep() {
    improve();
    var sum = 0;
    for (var c = 0; c < order.length; c++) sum += crossings(c) + moved(c);
    if (sum < least - 0.001) { least = sum; best = order.slice(); }
  }
  var start = order.slice();
  keep();
  [false, true].forEach(function (lanesFirst) {
    if (least < 1 || work > ENOUGH) return;   // nothing crosses already
    order = start.map(function (items) { return lanesFirst ? items.slice().sort(function (x, y) { return (y.lane ? 1 : 0) - (x.lane ? 1 : 0); }) : items; });
    keep();
    for (var sweep = 0; sweep < 4 && least >= 1 && work < ENOUGH; sweep++) {
      for (var n = 0; n < order.length; n++) { var c = sweep % 2 ? order.length - 1 - n : n; order[c] = allowed(c, byNeighbours(c, sweep % 2 ? 1 : -1)); }
      keep();
    }
  });
  order = best;
  return { order: order, wires: drawn };
}

/**
 * How far down each box and lane goes: [[top]]. `heightOf(box)` and `pinAt(box, pin)` are the box's height and how far down
 * its pin is. Everything keeps its order and `space` between; within that, each one goes where its wires run straightest.
 */
export function placeLanes(plan, heightOf, pinAt, space) {
  var order = plan.order, wires = plan.wires, PAD = 7, pins = {};
  // Wires in a lane stay as far apart as their pins, so they can run dead straight; many of them, or far-apart ones, close up.
  wires.forEach(function (w) { pins[w.id] = pinAt(w.a[0], w.a[1]); });
  order.forEach(function (items) {
    items.forEach(function (x) {
      if (!x.lane) return;
      var ys = x.wires.map(function (id) { return pins[id]; });
      var roomy = ys[ys.length - 1] - ys[0] <= 100 && ys.every(function (y, n) { return !n || y - ys[n - 1] >= 11; });
      x.at = ys.map(function (y, n) { return PAD + (roomy ? y - ys[0] : 11 * n); });
    });
  });
  var size = order.map(function (items) { return items.map(function (x) { return x.lane ? PAD + x.at[x.at.length - 1] : heightOf(x.id); }); });
  var tops = size.map(function (all) { var y = 0; return all.map(function (h) { var t = y; y += h + space; return t; }); });
  var index = order.map(function (items) { var o = {}; items.forEach(function (x, n) { o[x.key] = n; }); return o; });
  function within(w, c) { return c === w.from ? pinAt(w.a[0], w.a[1]) : c === w.to ? pinAt(w.b[0], w.b[1]) : order[c][index[c][w.keys[c]]].at[w.subs[c]]; }
  function settle(c) {
    var want = order[c].map(function (x, n) { return { sum: tops[c][n] * 0.01, weight: 0.01 }; });
    wires.forEach(function (w) {
      if (c < w.from || c > w.to) return;
      var mine = want[index[c][w.keys[c]]];
      [c - 1, c + 1].forEach(function (o) {
        if (o < w.from || o > w.to) return;
        var weight = w.to - w.from > 1 ? 60 : 1;   // a long wire bends less
        mine.sum += weight * (tops[o][index[o][w.keys[o]]] + within(w, o) - within(w, c));
        mine.weight += weight;
      });
    });
    // The nearest places to those that keep the order: neighbours that would overlap move together.
    var groups = [], down = 0;
    want.forEach(function (x, n) {
      groups.push({ sum: x.sum - down * x.weight, weight: x.weight, count: 1 });
      down += size[c][n] + space;
      while (groups.length > 1) {
        var b = groups[groups.length - 1], a = groups[groups.length - 2];
        if (a.sum / a.weight <= b.sum / b.weight) break;
        groups.pop();
        a.sum += b.sum; a.weight += b.weight; a.count += b.count;
      }
    });
    var n = 0; down = 0;
    groups.forEach(function (g) { for (var i = 0; i < g.count; i++, n++) { tops[c][n] = g.sum / g.weight + down; down += size[c][n] + space; } });
  }
  for (var round = 0; round < 200; round++) for (var c = 0; c < order.length; c++) settle(round % 2 ? order.length - 1 - c : c);
  var least = Infinity;
  tops.forEach(function (all) { all.forEach(function (t) { least = Math.min(least, t); }); });
  return tops.map(function (all) { return all.map(function (t) { return Math.round(t - least); }); });
}

/**
 * Lays out the board on the page and gives { routes: { wire: route }, gaps }. All places are measured from the board's
 * own top left corner, scrolling included. A route is { a, b, first, ys }: its two ends, the gap it starts in, and how
 * high it runs through each column it passes.
 */
export function layBoard(board, columnEls, boxCss, wires) {
  var found = {}, SPACE = 14;
  var columns = columnEls.map(function (column) {
    var blocks = [], waiting = null;
    [].slice.call(column.children).forEach(function (el) {
      if (!el.matches(boxCss)) { if (blocks.length) el.style.marginTop = ""; else waiting = waiting || el; return; }
      // A button above the first box moves with it.
      var first = waiting || el, top = first.getBoundingClientRect().top, id = el.getAttribute("data-node");
      if (waiting) el.style.marginTop = "";
      var block = { id: id, el: first, box: el, top: top, height: el.getBoundingClientRect().bottom - top, pins: [], at: {} };
      waiting = null;
      [].slice.call(el.querySelectorAll("[data-contact]")).forEach(function (pin) {
        var r = pin.getBoundingClientRect(), list = pin.parentNode.getBoundingClientRect();
        var name = pin.getAttribute("data-contact");
        block.pins.push(name);
        block.at["$" + name] = Math.max(list.top + 2, Math.min(list.bottom - 2, r.top + r.height / 2)) - top;
      });
      blocks.push(block);
      if (!found["$" + id]) found["$" + id] = block;
    });
    return blocks;
  });
  function pinAt(id, pin) { var y = found["$" + id].at["$" + pin]; return y === undefined ? 20 : y; }
  // Working out the order takes longest, and it only changes when what's on the board does.
  var same = JSON.stringify([columns.map(function (c) { return c.map(function (b) { return [b.id, b.pins]; }); }), wires]);
  if (!board.gwPlan || board.gwPlan.same !== same) board.gwPlan = { same: same, plan: arrangeLanes(columns, wires, false) };
  var plan = board.gwPlan.plan;
  var tops = placeLanes(plan, function (id) { return found["$" + id].height; }, pinAt, SPACE);
  columns.forEach(function (blocks, c) {
    var row = parseFloat(getComputedStyle(columnEls[c]).rowGap) || 0, bottom = -row, n = 0;
    plan.order[c].forEach(function (item, i) {
      if (item.lane) return;
      var block = blocks[n++], margin = Math.max(0, Math.round(tops[c][i] - bottom - row)) + "px";
      if (block.el.style.marginTop !== margin) block.el.style.marginTop = margin;
      bottom = tops[c][i] + block.height;
    });
  });
  var home = board.getBoundingClientRect(), dx = board.scrollLeft - home.left - board.clientLeft, dy = board.scrollTop - home.top - board.clientTop;
  var sides = columnEls.map(function (el) { var r = el.getBoundingClientRect(); return { left: r.left + dx, right: r.right + dx, top: r.top + dy }; });
  var gaps = sides.slice(1).map(function (s, g) { return { x0: sides[g].right, x1: s.left }; });
  function pinPlace(end, right) {
    var pin = found["$" + end[0]].box.querySelector('[data-contact="' + CSS.escape(end[1]) + '"]');
    if (!pin) return null;
    var r = pin.getBoundingClientRect(), list = pin.parentNode.getBoundingClientRect();
    return { x: (right ? r.right : r.left) + dx, y: Math.max(list.top + 2, Math.min(list.bottom - 2, r.top + r.height / 2)) + dy };
  }
  var routes = {};
  plan.wires.forEach(function (w) {
    var a = pinPlace(w.a, true), b = pinPlace(w.b, false), ys = [];
    if (!a || !b) return;
    for (var c = w.from + 1; c < w.to; c++) plan.order[c].forEach(function (x, n) { if (x.key === w.keys[c]) ys.push(sides[c].top + tops[c][n] + x.at[w.subs[c]]); });
    routes[w.id] = { a: a, b: b, first: w.from, ys: ys };
  });
  return { routes: routes, gaps: gaps };
}

/** How high a route is in the gaps it goes through: [{ gap, y0, y1 }]. */
export function routeSteps(route) {
  var ys = [route.a.y].concat(route.ys, [route.b.y]);
  return ys.slice(1).map(function (y, n) { return { gap: route.first + n, y0: ys[n], y1: y }; });
}

/** The route as a path. `dx`, `dy`: where the drawing it's used in starts. */
export function routePath(route, gaps, dx, dy) {
  function at(x, y) { return (x - dx).toFixed(1) + " " + (y - dy).toFixed(1); }
  var d = "M " + at(route.a.x, route.a.y);
  routeSteps(route).forEach(function (s) {
    var g = gaps[s.gap], bend = (g.x1 - g.x0) / 2;
    d += " L " + at(g.x0, s.y0) + " C " + at(g.x0 + bend, s.y0) + ", " + at(g.x1 - bend, s.y1) + ", " + at(g.x1, s.y1);
  });
  return d + " L " + at(route.b.x, route.b.y);
}

/** How high the wire is at `x` in a gap. */
export function heightAt(gap, step, x) {
  var want = Math.max(0, Math.min(1, (x - gap.x0) / (gap.x1 - gap.x0 || 1))), low = 0, high = 1, t = 0.5;
  for (var i = 0; i < 14; i++) { t = (low + high) / 2; if (1.5 * t - 1.5 * t * t + t * t * t < want) low = t; else high = t; }
  return step.y0 + (step.y1 - step.y0) * (3 * t * t - 2 * t * t * t);
}

/** The pieces of a route just where it crosses `others`: painted under it in the background colour, they break the other wire there. */
export function crossingPath(route, others, gaps, dx, dy) {
  var d = "";
  routeSteps(route).forEach(function (s) {
    var g = gaps[s.gap], wide = g.x1 - g.x0;
    others.forEach(function (other) {
      routeSteps(other).forEach(function (o) {
        if (o.gap !== s.gap || (s.y0 - o.y0) * (s.y1 - o.y1) >= 0) return;
        var low = g.x0, high = g.x1, x = low;
        for (var i = 0; i < 16; i++) { x = (low + high) / 2; if ((heightAt(g, s, x) - heightAt(g, o, x)) * (s.y0 - o.y0) > 0) low = x; else high = x; }
        var slope = (heightAt(g, s, Math.min(g.x1, x + 1)) - heightAt(g, s, Math.max(g.x0, x - 1))) / 2;
        var half = Math.min(wide / 4, 8 / Math.sqrt(1 + slope * slope));
        [-1, -0.5, 0, 0.5, 1].forEach(function (k, n) {
          var at = Math.max(g.x0, Math.min(g.x1, x + k * half));
          d += (n ? " L " : " M ") + (at - dx).toFixed(1) + " " + (heightAt(g, s, at) - dy).toFixed(1);
        });
      });
    });
  });
  return d.trim();
}

/** Where each wire's number goes: on its own wire, in a gap, clear of boxes, other numbers and other wires. { wire: { x, y } } */
export function labelSpots(routes, gaps, boxes, width, height) {
  var ids = Object.keys(routes), spots = {}, passing = gaps.map(function () { return []; });
  ids.forEach(function (id) { routeSteps(routes[id]).forEach(function (s) { passing[s.gap].push({ id: id, s: s }); }); });
  function options(id) {
    var out = [];
    routeSteps(routes[id]).forEach(function (s, n) {
      var g = gaps[s.gap], room = Math.max(0, g.x1 - g.x0 - width - 4);
      [0.5, 0.25, 0.75, 0, 1].forEach(function (f, m) {
        var x = g.x0 + (g.x1 - g.x0 - room) / 2 + room * f, y = heightAt(g, s, x), bad = m * 0.05 + n * 0.02;
        passing[s.gap].forEach(function (o) {
          if (o.id === id) return;
          var near = Math.min.apply(null, [-0.5, -0.25, 0, 0.25, 0.5].map(function (e) { return Math.abs(heightAt(g, o.s, x + e * width) - y); }));
          if (near < height / 2 + 1) bad += 3;
        });
        boxes.forEach(function (b) { if (x + width / 2 > b.left && x - width / 2 < b.right && y + height / 2 > b.top && y - height / 2 < b.bottom) bad += 5; });
        out.push({ x: x, y: y, bad: bad });
      });
    });
    return out;
  }
  var choices = {};
  ids.forEach(function (id) { choices[id] = options(id); });
  for (var round = 0; round < 4; round++) {
    ids.forEach(function (id) {
      var best = null;
      choices[id].forEach(function (o) {
        var bad = o.bad;
        ids.forEach(function (other) { var s = spots[other]; if (other !== id && s && Math.abs(s.x - o.x) < width + 2 && Math.abs(s.y - o.y) < height) bad += 10; });
        if (!best || bad < best.bad) best = { x: o.x, y: o.y, bad: bad };
      });
      spots[id] = best;
    });
  }
  return spots;
}

/** All of the above as text, for the read-only page. */
export const LANE_CODE = [laneWires, arrangeLanes, placeLanes, layBoard, routeSteps, routePath, heightAt, crossingPath, labelSpots].map(String).join('\n').replace(/\r/g, '');
