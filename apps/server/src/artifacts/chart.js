/*
 * `chart(target, options)`: bars, lines and areas for the pages that agents show. It is put before a page that calls it,
 * as text and on one line (`artifactPage.ts`), so every statement ends in a semicolon and every comment is a block.
 *
 * What an agent gets wrong is thrown, as the agent is told of it before the user sees the page.
 */
(() => {
  const TYPES = ["bar", "line", "area"];
  const OPTIONS = ["type", "x", "series", "unit", "stacked", "horizontal", "height"];
  const SERIES_OPTIONS = ["name", "data"];
  /* In the order in which neighbors are told apart best, also by the color-blind. Red is last, as it says "bad". */
  const COLORS = ["bl", "ye", "cy", "or", "ma", "gr", "pu", "re"].map((name) => `var(--color-${name})`);
  const LABEL_PX = 11;
  const AXIS_HEIGHT = 24;
  const GAP = 2;

  /* `all: initial` keeps the page's own styles out, but would also put the theme back to the light one. */
  const STYLES = `
    :host { display: block !important; height: auto !important; min-width: 0; }
    .chart { all: initial; color-scheme: inherit; display: block; position: relative; color: var(--color-tx);
      font: 12px/1.5 var(--font-sans); -webkit-font-smoothing: antialiased; }
    .top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; }
    .top:empty { display: none; }
    .unit { color: var(--color-tx-2); font-size: ${LABEL_PX}px; margin-right: 4px; }
    button { all: unset; display: flex; align-items: center; gap: 6px; padding: 1px 9px; border-radius: 7px;
      border: 1px solid var(--color-ui-2); cursor: pointer; }
    button:hover { background: var(--color-ui); }
    button:focus-visible, svg:focus-visible { outline: 2px solid var(--color-cy); outline-offset: 1px; }
    button[aria-pressed="false"] { color: var(--color-tx-2); text-decoration: line-through; }
    button[aria-pressed="false"] i { opacity: 0.3; }
    i { flex: none; width: 10px; height: 10px; border-radius: 3px; }
    i.line { width: 14px; height: 2px; border-radius: 1px; }
    svg { display: block; width: 100%; overflow: visible; outline: none; touch-action: pan-y; }
    text { font: ${LABEL_PX}px var(--font-sans); font-variant-numeric: tabular-nums; fill: var(--color-tx-2); }
    text.value { fill: var(--color-tx); }
    .tip { position: absolute; top: 0; left: 0; z-index: 1; pointer-events: none; padding: 6px 10px; border-radius: 7px;
      background: var(--color-bg); border: 1px solid var(--color-ui-3); box-shadow: 0 3px 12px rgb(0 0 0 / 0.14);
      display: grid; grid-template-columns: auto 1fr auto; align-items: center; column-gap: 7px; white-space: nowrap; }
    .tip[hidden] { display: none; }
    .tip b { grid-column: 1 / -1; font-weight: 500; color: var(--color-tx-2); }
    .tip span { color: var(--color-tx-2); }
    .tip strong { font-weight: 600; text-align: right; padding-left: 8px; font-variant-numeric: tabular-nums; }
  `;

  const svgElement = (parent, name, attributes, text) => {
    const element = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  };

  const htmlElement = (parent, name, properties = {}) => {
    const element = Object.assign(document.createElement(name), properties);
    parent.append(element);
    return element;
  };

  const check = (options, fail) => {
    const known = (given, names, of) => {
      if (given === null || typeof given !== "object" || Array.isArray(given)) fail(`${of} must be an object`);
      for (const key of Object.keys(given)) {
        if (!names.includes(key)) fail(`${of} can't have "${key}", only ${names.join(", ")}`);
      }
    };
    known(options, OPTIONS, "the options");
    const { type, x, series, unit, stacked, horizontal, height } = options;
    if (!TYPES.includes(type)) fail(`type must be one of ${TYPES.join(", ")}, not ${JSON.stringify(type)}`);
    if (!Array.isArray(x) || x.length === 0) fail("x must be an array of labels");
    if (!Array.isArray(series) || series.length === 0) fail("series must be an array of { name, data }");
    if (series.length > COLORS.length)
      fail(`${series.length} series are too many to tell apart, at most ${COLORS.length}`);
    if (unit !== undefined && typeof unit !== "string") fail("unit must be a string");
    if (height !== undefined && !(height >= 80)) fail("height must be a number of px, 80 or more");
    if (stacked && type === "line") fail("lines can't be stacked, use the type area or bar");
    if (horizontal && type !== "bar") fail("only bars can be horizontal");
    series.forEach((one, at) => {
      known(one, SERIES_OPTIONS, `series[${at}]`);
      if (typeof one.name !== "string") fail(`series[${at}] needs a name`);
      if (series.findIndex((other) => other.name === one.name) !== at) fail(`two series are named "${one.name}"`);
      if (!Array.isArray(one.data)) fail(`the data of "${one.name}" must be an array of numbers`);
      if (one.data.length !== x.length) fail(`"${one.name}" has ${one.data.length} values for ${x.length} labels in x`);
      one.data.forEach((value, index) => {
        if (value !== null && !Number.isFinite(value)) {
          fail(`"${one.name}" has ${JSON.stringify(value) ?? value} at ${index}, neither a number nor null`);
        }
        if (stacked && type === "area" && value < 0) fail(`"${one.name}" is below 0 at ${index}, use stacked bars`);
      });
    });
  };

  /* How a value and an axis's ticks are written. A currency goes before the number, and a word a space after it. */
  const formats = (unit = "") => {
    const before = /^[$¥€£₩]$/.test(unit);
    const short = before || unit === "%";
    const dress = (text) => {
      if (before) return text.startsWith("-") ? `-${unit}${text.slice(1)}` : unit + text;
      return text + (/^[a-z]/i.test(unit) ? ` ${unit}` : unit);
    };
    const plain = (value) => {
      const small = value !== 0 && Math.abs(value) < 1;
      const digits = small ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 };
      return new Intl.NumberFormat(undefined, digits).format(value);
    };
    return {
      /* Of a unit too long to be at every tick, said once above the axis. */
      caption: short ? "" : unit,
      full: (value) => dress(plain(value)),
      mark: (value) => (short ? dress(plain(value)) : plain(value)),
      ticks: (ticks, step) => {
        const large = Math.max(...ticks.map(Math.abs)) >= 10_000 && !/^[千万億兆KMBk]/.test(unit);
        const digits = Math.max(0, 1 - Math.floor(Math.log10(step)));
        const format = new Intl.NumberFormat(
          undefined,
          large ? { notation: "compact", maximumFractionDigits: 2 } : { maximumFractionDigits: Math.min(digits, 20) },
        );
        return ticks.map((tick) => (short ? dress(format.format(tick)) : format.format(tick)));
      },
    };
  };

  /* Round ticks from below the lowest value to above the highest, about `count` steps of them. */
  const axis = (values, count, fromZero) => {
    let low = Math.min(...values);
    let high = Math.max(...values);
    /* A line may leave out 0, if it would be flat with it. */
    const flat = high - low < Math.max(Math.abs(low), Math.abs(high)) / 2 && high > low;
    if (fromZero || !flat) {
      low = Math.min(low, 0);
      high = Math.max(high, 0);
    }
    if (low === high) high = low + 1;
    const rough = (high - low) / count;
    const power = 10 ** Math.floor(Math.log10(rough));
    let step = [1, 2, 2.5, 5, 10].find((size) => size * power >= rough * 0.999) * power;
    if (values.every(Number.isInteger)) step = Math.max(1, step);
    const first = Math.floor(low / step + 1e-9);
    const last = Math.ceil(high / step - 1e-9);
    const ticks = Array.from({ length: last - first + 1 }, (_, at) => Number(((first + at) * step).toPrecision(12)));
    return { ticks, step, low: ticks[0], high: ticks.at(-1) };
  };

  /* A bar from `from` to `to` along the values, round at its end. */
  const barPath = (horizontal, across, thickness, from, to, round) => {
    const at = (a, v) => (horizontal ? `${v},${a}` : `${a},${v}`);
    const radius = round ? Math.min(4, thickness / 2, Math.abs(to - from)) : 0;
    const before = to - Math.sign(to - from) * radius;
    const end = across + thickness;
    return `M${at(across, from)}L${at(across, before)}Q${at(across, to)} ${at(across + radius, to)}L${at(end - radius, to)}Q${at(end, to)} ${at(end, before)}L${at(end, from)}Z`;
  };

  const draw = (state) => {
    const { options, root, hidden } = state;
    const { type, stacked = false, unit } = options;
    const labels = options.x.map(String);
    const count = labels.length;
    const format = formats(unit);
    const series = options.series
      .map((one, at) => ({ ...one, color: COLORS[at] }))
      .filter((one) => !hidden.has(one.name));

    const top = root.querySelector(".top");
    const svg = root.querySelector("svg");
    const tip = root.querySelector(".tip");
    const focused = root.activeElement?.dataset?.name;
    top.replaceChildren();
    svg.replaceChildren();
    tip.hidden = true;

    if (format.caption !== "") htmlElement(top, "span", { className: "unit", textContent: format.caption });
    if (options.series.length > 1) {
      options.series.forEach((one, at) => {
        const button = htmlElement(top, "button", { type: "button" });
        button.dataset.name = one.name;
        button.setAttribute("aria-pressed", String(!hidden.has(one.name)));
        htmlElement(button, "i", { className: type === "line" ? "line" : "" }).style.background = COLORS[at];
        button.append(one.name);
        button.onclick = () => {
          if (hidden.delete(one.name)) return draw(state);
          /* One always stays, as a chart of nothing says nothing. */
          if (series.length > 1) hidden.add(one.name);
          draw(state);
        };
        if (focused === one.name) button.focus();
      });
    }

    const width = root.querySelector(".chart").clientWidth;
    state.width = width;
    if (width === 0) return;

    const pen = document.createElement("canvas").getContext("2d");
    pen.font = `${LABEL_PX}px ${getComputedStyle(root.querySelector(".chart")).fontFamily}`;
    const widthOf = (text) => pen.measureText(text).width;
    const widest = (texts) => Math.max(0, ...texts.map(widthOf));
    const shorten = (text, room) => {
      if (widthOf(text) <= room) return text;
      let end = text.length;
      while (end > 1 && widthOf(`${text.slice(0, end)}…`) > room) end--;
      return `${text.slice(0, end)}…`;
    };

    /* Where each value starts and ends: on those before it if stacked, else at 0. */
    const above = labels.map(() => 0);
    const below = labels.map(() => 0);
    const spans = series.map((one) =>
      one.data.map((value, at) => {
        if (!stacked) return [0, value];
        const sums = value < 0 ? below : above;
        const from = sums[at];
        sums[at] += value ?? 0;
        return [from, sums[at]];
      }),
    );
    const ends = spans.flat().flatMap(([, to]) => (to === null ? [] : [to]));
    const values = ends.length === 0 ? [0] : ends;

    /* Labels too long to be side by side are written beside the bars. Not those with numbers, which are mostly dates:
       these go from left to right, and some can be left out. */
    const crowded = widest(labels) + 8 > (width - 40) / count;
    const horizontal =
      type === "bar" && (options.horizontal ?? (crowded && count <= 12 && !labels.every((label) => /\d/.test(label))));

    const groups = type === "bar" && !stacked ? series.length : 1;
    const height = horizontal
      ? Math.max(options.height ?? 0, count * (groups === 1 ? 30 : groups * 14 + 14) + AXIS_HEIGHT)
      : (options.height ?? 240);
    svg.style.height = `${height}px`;
    svg.setAttribute("aria-label", `${type}: ${series.map((one) => one.name).join(", ")}`);

    /* At the tip of a bar goes its value, or its sum if stacked, where there is room for all of them. */
    const marks =
      groups === 1 && type === "bar" && !below.some((sum) => sum < 0)
        ? labels.map((_, at) => (stacked ? above[at] : series[0].data[at]))
        : [];
    const markLabels = marks.map((value) => (value === null ? "" : format.mark(value)));
    const marked = marks.length > 0 && (horizontal || (count <= 16 && widest(markLabels) + 6 <= (width - 40) / count));
    const markRoom = marked && horizontal ? widest(markLabels) + 10 : 0;

    const labelRoom = Math.min(widest(labels), width * 0.4) + 10;
    const steps = horizontal ? (width - labelRoom - markRoom) / 80 : height / 55;
    const scale = axis(values, Math.max(horizontal ? 1 : 2, steps), type !== "line");
    const tickLabels = format.ticks(scale.ticks, scale.step);

    /* A line's name is also at its end, if no two would touch. */
    const names = type === "line" && series.length > 1 && width >= 480 ? series.map((one) => one.name) : [];
    const plotTop = marked && !horizontal ? 18 : 8;
    const plotBottom = height - AXIS_HEIGHT;
    const vertical = (value) => plotBottom - ((value - scale.low) / (scale.high - scale.low)) * (plotBottom - plotTop);
    const nameHeights = series.map((one) => (one.data.at(-1) === null ? NaN : vertical(one.data.at(-1))));
    const sorted = nameHeights.toSorted((a, b) => a - b);
    const named =
      names.length > 0 &&
      names.length <= 4 &&
      widest(names) <= 110 &&
      sorted.every((at, index) => !Number.isNaN(at) && (index === 0 || at - sorted[index - 1] >= 14));

    const left = horizontal ? labelRoom : widest(tickLabels) + 10;
    const lastLabel = horizontal ? tickLabels.at(-1) : type === "bar" ? "" : labels.at(-1);
    const right = width - Math.max(named ? widest(names) + 14 : 6, markRoom, Math.min(widthOf(lastLabel) / 2, 40));
    const along = (value) => left + ((value - scale.low) / (scale.high - scale.low)) * (right - left);
    const place = horizontal ? along : vertical;
    const band = horizontal ? (plotBottom - plotTop) / count : (right - left) / count;
    const center = (at) => {
      if (horizontal) return plotTop + (at + 0.5) * band;
      if (type === "bar") return left + (at + 0.5) * band;
      return count === 1 ? (left + right) / 2 : left + (at / (count - 1)) * (right - left);
    };

    const cursor = svgElement(svg, "g", {});
    scale.ticks.forEach((tick, at) => {
      const position = Math.round(place(tick)) + 0.5;
      const line = horizontal
        ? { x1: position, x2: position, y1: plotTop, y2: plotBottom }
        : { x1: left, x2: right, y1: position, y2: position };
      svgElement(svg, "line", { ...line, stroke: tick === 0 ? "var(--color-ui-3)" : "var(--color-ui)" });
      const text = horizontal
        ? { x: position, y: height - 6, "text-anchor": "middle" }
        : { x: left - 8, y: position + 4, "text-anchor": "end" };
      svgElement(svg, "text", text, tickLabels[at]);
    });

    const spacing = type === "bar" || count === 1 ? band : (right - left) / (count - 1);
    const every = horizontal ? 1 : Math.max(1, Math.ceil((widest(labels) + 10) / spacing));
    labels.forEach((label, at) => {
      if (at % every !== 0) return;
      if (horizontal) {
        const text = shorten(label, left - 10);
        svgElement(svg, "text", { x: left - 8, y: center(at) + 4, "text-anchor": "end" }, text);
        return;
      }
      const text = shorten(label, width);
      const half = widthOf(text) / 2;
      const x = Math.min(Math.max(center(at), half), width - half);
      svgElement(svg, "text", { x, y: height - 6, "text-anchor": "middle" }, text);
    });

    if (type === "bar") {
      const thickness = Math.max(1, Math.min(groups === 1 ? 32 : 24, (band * 0.72) / groups - GAP));
      const thick = horizontal ? Math.min(thickness, 18) : thickness;
      const all = groups * thick + (groups - 1) * GAP;
      series.forEach((one, order) => {
        spans[order].forEach(([from, to], at) => {
          if (to === null || to === from) return;
          const outermost = !stacked || to === (to < 0 ? below : above)[at];
          const start = place(from);
          const end = place(to);
          const gap = from !== 0 && Math.abs(end - start) > GAP + 1 ? Math.sign(end - start) * GAP : 0;
          const across = center(at) - all / 2 + (stacked ? 0 : order * (thick + GAP));
          const d = barPath(horizontal, across, thick, start + gap, end, outermost);
          svgElement(svg, "path", { d, fill: one.color });
        });
      });
      if (marked) {
        markLabels.forEach((label, at) => {
          const down = marks[at] < 0;
          const tipAt = place(marks[at] ?? 0);
          const text = horizontal
            ? { x: (down ? place(0) : tipAt) + 6, y: center(at) + 4 }
            : { x: center(at), y: tipAt + (down ? 13 : -5), "text-anchor": "middle" };
          svgElement(svg, "text", { ...text, class: "value" }, label);
        });
      }
    } else {
      series.forEach((one, order) => {
        /* A line is broken where a value is missing. */
        const runs = [[]];
        spans[order].forEach(([from, to], at) => {
          if (to === null) runs.push([]);
          else runs.at(-1).push([center(at), vertical(to), vertical(from)]);
        });
        for (const run of runs.filter((points) => points.length > 0)) {
          const line = run.map(([x, y]) => `${x},${y}`).join("L");
          if (type === "area") {
            const back = run
              .map(([x, , base]) => `${x},${base}`)
              .reverse()
              .join("L");
            svgElement(svg, "path", { d: `M${line}L${back}Z`, fill: one.color, opacity: stacked ? 0.35 : 0.14 });
          }
          const stroke = { fill: "none", stroke: one.color, "stroke-width": 2, "stroke-linejoin": "round" };
          svgElement(svg, "path", { d: `M${line}`, ...stroke, "stroke-linecap": "round" });
          if (run.length === 1) svgElement(svg, "circle", { cx: run[0][0], cy: run[0][1], r: 4, fill: one.color });
        }
        if (named) {
          const y = nameHeights[order];
          svgElement(svg, "circle", { cx: right, cy: y, r: 4, fill: one.color });
          svgElement(svg, "text", { x: right + 10, y: y + 4 }, one.name);
        }
      });
    }

    const dots = svgElement(svg, "g", {});
    let shown = -1;
    const hide = () => {
      shown = -1;
      tip.hidden = true;
      cursor.replaceChildren();
      dots.replaceChildren();
    };
    const show = (at) => {
      if (at === shown) return;
      hide();
      shown = at;
      const middle = center(at);
      if (type === "bar") {
        const box = horizontal
          ? { x: 0, y: middle - band / 2, width, height: band }
          : { x: middle - band / 2, y: plotTop, width: band, height: plotBottom - plotTop };
        svgElement(cursor, "rect", { ...box, rx: 4, fill: "var(--color-ui)", opacity: 0.6 });
      } else {
        svgElement(cursor, "line", {
          x1: middle,
          x2: middle,
          y1: plotTop,
          y2: plotBottom,
          stroke: "var(--color-tx-3)",
        });
        series.forEach((one, order) => {
          const to = spans[order][at][1];
          if (to === null) return;
          const dot = { cx: middle, cy: vertical(to), r: 5, fill: one.color, stroke: "var(--color-bg)" };
          svgElement(dots, "circle", { ...dot, "stroke-width": GAP });
        });
      }

      tip.replaceChildren();
      tip.hidden = false;
      htmlElement(tip, "b", { textContent: labels[at] });
      /* Stacked, the first series is at the bottom. */
      for (const one of stacked && !horizontal ? series.toReversed() : series) {
        htmlElement(tip, "i", { className: "line" }).style.background = one.color;
        htmlElement(tip, "span", { textContent: one.name });
        htmlElement(tip, "strong", { textContent: one.data[at] === null ? "–" : format.full(one.data[at]) });
      }
      /* Beside the middle of what is pointed at, or below a horizontal bar: on the other side where there is no room. */
      const { offsetWidth, offsetHeight } = tip;
      const right = middle + 14 + offsetWidth > width ? middle - 14 - offsetWidth : middle + 14;
      const under = middle + band / 2 + 4;
      const y = under + offsetHeight > height ? middle - band / 2 - 4 - offsetHeight : under;
      const above = svg.getBoundingClientRect().top - svg.parentElement.getBoundingClientRect().top;
      tip.style.left = `${Math.max(0, horizontal ? width - offsetWidth : right)}px`;
      tip.style.top = `${above + (horizontal ? Math.max(0, y) : plotTop)}px`;
    };

    svg.onpointermove = svg.onpointerdown = (event) => {
      const box = svg.getBoundingClientRect();
      const position = horizontal ? event.clientY - box.top - plotTop : event.clientX - box.left - left;
      const at = type === "bar" ? Math.floor(position / band) : Math.round(position / spacing);
      show(Math.min(Math.max(at, 0), count - 1));
    };
    svg.onpointerleave = svg.onblur = hide;
    svg.onkeydown = (event) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (step === undefined) return;
      event.preventDefault();
      show(shown === -1 ? (step === 1 ? 0 : count - 1) : Math.min(Math.max(shown + step, 0), count - 1));
    };
  };

  const states = new WeakMap();

  globalThis.chart = (target, options) => {
    const name = typeof target === "string" ? target : target?.id ? `#${target.id}` : "";
    const fail = (message) => {
      throw new Error(`chart(${name}): ${message}`);
    };
    const host = typeof target === "string" ? document.querySelector(target) : target;
    if (!(host instanceof Element)) fail("there is no such element, or not yet: call it after the element");
    check(options, fail);

    let state = states.get(host);
    if (state === undefined) {
      let root;
      try {
        root = host.attachShadow({ mode: "open" });
      } catch {
        fail(`it can't draw into <${host.localName}>, give it an empty <div>`);
      }
      htmlElement(root, "style", { textContent: STYLES });
      const frame = htmlElement(root, "div", { className: "chart" });
      htmlElement(frame, "div", { className: "top" });
      svgElement(frame, "svg", { role: "img", tabindex: 0 });
      htmlElement(frame, "div", { className: "tip", hidden: true }).setAttribute("aria-live", "polite");
      state = { root, hidden: new Set() };
      states.set(host, state);
      new ResizeObserver(() => {
        if (frame.clientWidth !== state.width) draw(state);
      }).observe(frame);
    }
    state.options = options;
    /* What the reader has hidden stays hidden, unless nothing else is left. */
    if (options.series.every((one) => state.hidden.has(one.name))) state.hidden.clear();
    draw(state);
  };
})();
