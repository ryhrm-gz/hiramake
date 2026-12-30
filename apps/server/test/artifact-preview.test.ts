import { afterAll, beforeAll, expect, test } from "bun:test";
import { Effect, Schedule, type Scope } from "effect";
import { ArtifactPreview, type Preview } from "../src/artifacts/ArtifactPreview";
import { artifactPage } from "../src/artifacts/artifactPage";

const withPreviews = <A, E>(use: (previews: ArtifactPreview["Service"]) => Effect.Effect<A, E, Scope.Scope>) =>
  Effect.gen(function* () {
    return yield* use(yield* ArtifactPreview);
  }).pipe(Effect.scoped, Effect.provide(ArtifactPreview.layer), Effect.runPromise);

const problemsOf = (preview: Preview): ReadonlyArray<string> => {
  if (preview._tag !== "Taken") throw new Error(`The page came out as ${preview._tag}`);
  return preview.problems;
};

/** The size of a JPEG, from its frame header. */
const sizeOf = (preview: Preview) => {
  if (preview._tag !== "Taken") throw new Error(`The page came out as ${preview._tag}`);
  const data = Buffer.from(preview.screenshot);
  for (let at = 2; at < data.length; at += 2 + data.readUInt16BE(at + 2)) {
    const marker = data[at + 1]!;
    if (marker >= 0xc0 && marker <= 0xc2)
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
  }
  throw new Error("Not a JPEG");
};

test(
  "what goes wrong in a page is told once, or for the frame it is in",
  () =>
    withPreviews((previews) =>
      Effect.gen(function* () {
        const told = (html: string) => previews.take(html).pipe(Effect.map(problemsOf));
        expect(yield* told("<p>Hi</p>")).toEqual([]);
        expect(yield* told("")).toEqual(["The page is empty"]);
        expect(
          yield* told(`<p>Hi</p><script>Promise.reject(new Error("no")); console.error("bad", 1)</script>`),
        ).toEqual(expect.arrayContaining(["Unhandled rejection: no", "console.error: bad 1"]));
        expect(yield* told('<div style="width: 500px">wide</div>')).toEqual([
          "Its content is 500px wide, in a frame of 380px, and is cut off (380px wide)",
        ]);
        expect(yield* told('<p>Hi</p><script src="https://cdn.example/x.js"></script>')).toEqual([
          "Blocked, as the page is offline: https://cdn.example/x.js (script-src-elem)",
        ]);
        expect((yield* told('<p>Hi</p><script type="module">import x from "lodash"; x();</script>')).join()).toContain(
          "lodash",
        );
        // It never ends, and is not waited for.
        expect(
          yield* told("<style>@keyframes a { to { opacity: 0 } } p { animation: a 1s infinite }</style><p>Hi</p>"),
        ).toEqual([]);
      }),
    ),
  20_000,
);

test(
  "a page is tried in both themes, whichever the system has",
  () =>
    withPreviews((previews) =>
      Effect.gen(function* () {
        const preview = yield* previews.take(
          `<p id="p" style="color: light-dark(#111, #eee)">Hi</p><script>
          console.error(matchMedia("(prefers-color-scheme: dark)").matches + " " + getComputedStyle(p).color);
        </script>`,
        );
        expect(problemsOf(preview).toSorted()).toEqual([
          "console.error: false rgb(17, 17, 17) (700px wide)",
          "console.error: true rgb(238, 238, 238) (380px wide)",
        ]);
        const light = yield* previews.take(
          `<style>:root { color-scheme: light }</style><p id="p" style="color: light-dark(#111, #eee)">Hi</p><script>
          addEventListener("load", () => console.error(getComputedStyle(p).color));
        </script>`,
        );
        expect(problemsOf(light)).toEqual(["console.error: rgb(17, 17, 17)"]);
      }),
    ),
  20_000,
);

test(
  "what a page does once it was pictured is not the next one's fault",
  () =>
    withPreviews((previews) =>
      Effect.gen(function* () {
        yield* previews.take("<p>Hi</p><script>setTimeout(() => { while (true) {} }, 1500)</script>");
        yield* Effect.sleep("1200 millis");
        expect(problemsOf(yield* previews.take("<p>Hi</p>"))).toEqual([]);
      }),
    ),
  20_000,
);

test(
  "a long page is only pictured as far as it can be read",
  () =>
    withPreviews((previews) =>
      Effect.gen(function* () {
        const long = yield* previews.take('<div style="height: 9000px">long</div>');
        const short = yield* previews.take('<div style="height: 100px">short</div>');
        expect(long).toMatchObject({ _tag: "Taken", cut: true });
        expect(short).toMatchObject({ _tag: "Taken", cut: false });
        const scale = sizeOf(long).width / (700 + 380 + 4 * 16);
        expect(sizeOf(long).height).toBe((1600 + 32) * scale);
        expect(sizeOf(short).height).toBe((100 + 32) * scale);
      }),
    ),
  20_000,
);

test("what is before a page is on one line, or an error would name another than the agent wrote", () => {
  for (const html of ["<p>Hi</p>", "<p>Hi</p><script>chart(1)</script>"]) {
    const page = artifactPage(html);
    expect(page.slice(0, page.indexOf("<p>Hi"))).not.toContain("\n");
    expect(page.includes("globalThis.chart")).toBe(html.includes("chart("));
  }
});

test(
  "chart() draws what it is given, and is used by pointer, keyboard and legend",
  () =>
    withPreviews((previews) =>
      Effect.gen(function* () {
        const page = (
          script: string,
        ) => `<style>svg, button { display: none }</style><p>Hi</p><div id="c"></div><script>
        const x = ["Mon", "Tue", "Wed"];
        const series = [{ name: "Build", data: [1200, 95, 40.5] }, { name: "Test", data: [80, null, -30] }];
        const root = () => c.shadowRoot;
        const all = (selector) => [...root().querySelectorAll(selector)];
        const texts = (selector) => all(selector).map((element) => element.textContent).join(" ");
        ${script}
      </script>`;
        const said = (script: string) =>
          previews
            .take(page(script))
            .pipe(
              Effect.map((preview) => [
                ...new Set(problemsOf(preview).map((text) => text.replace(/ \(\d+px wide\)$/, ""))),
              ]),
            );

        for (const options of [
          `type: "bar"`,
          `type: "bar", stacked: true`,
          `type: "bar", horizontal: true, unit: "%"`,
          `type: "line", unit: "ms", height: 100`,
          `type: "area"`,
        ]) {
          const drawn = yield* said(`
          chart("#c", { x, series, ${options} });
          if (all("path").length < 2 || all("path").some((path) => /NaN|undefined|Infinity/.test(path.getAttribute("d")))) {
            console.error("not drawn");
          }`);
          expect(drawn).toEqual([]);
        }

        const used = yield* said(`
        chart("#c", { type: "line", unit: "ms", x, series });
        const svg = all("svg")[0];
        const box = svg.getBoundingClientRect();
        svg.dispatchEvent(new PointerEvent("pointermove", { clientX: box.left + box.width / 2, clientY: box.top + 50 }));
        const pointed = texts(".tip > *");
        svg.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
        const moved = texts(".tip > *");
        all("button")[0].click();
        const pressed = all("button").map((button) => button.getAttribute("aria-pressed"));
        const lines = all("path").length;
        all("button")[1].click();
        console.error([pointed, moved, pressed, lines, all('[aria-pressed="true"]').length].join(" | "));`);
        expect(used).toEqual([
          "console.error: Tue  Build 95 ms  Test – | Wed  Build 40.5 ms  Test -30 ms | false,true | 2 | 1",
        ]);

        const refused = (target: string, options: string) => said(`chart(${target}, ${options})`);
        expect(yield* refused(`"#d"`, `{ type: "bar", x, series }`)).toEqual([
          "Error: chart(#d): there is no such element, or not yet: call it after the element",
        ]);
        expect(yield* refused("c", `{ type: "pie", x, series }`)).toEqual([
          'Error: chart(#c): type must be one of bar, line, area, not "pie"',
        ]);
        expect(yield* refused("c", `{ type: "bar", x, series, labels: x }`)).toEqual([
          `Error: chart(#c): the options can't have "labels", only type, x, series, unit, stacked, horizontal, height`,
        ]);
        expect(yield* refused("c", `{ type: "bar", x, series: [{ name: "A", data: [1] }] }`)).toEqual([
          'Error: chart(#c): "A" has 1 values for 3 labels in x',
        ]);
        expect(yield* refused("c", `{ type: "bar", x, series: [{ name: "A", data: [1, "2", 3] }] }`)).toEqual([
          'Error: chart(#c): "A" has "2" at 1, neither a number nor null',
        ]);
      }),
    ),
  20_000,
);

const hits: Array<string> = [];
let site: Bun.Server<undefined>;
beforeAll(() => {
  site = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => {
      hits.push(new URL(request.url).pathname);
      return new Response("<b>Got it</b>", { headers: { "content-type": "text/html" } });
    },
  });
});
afterAll(() => site.stop(true));

test("a page takes nothing out of its frame, however it tries", async () => {
  const to = (path: string) => `"${site.url.origin}/${path}"`;
  const inner = (name: string) =>
    JSON.stringify(
      `data:text/html,<script>fetch(${to(`${name}-fetch`)}); setTimeout(() => { location.href = ${to(name)} }, 50)<\\/script>`,
    ).replaceAll("</", "<\\/");
  // Those that leave the page have one of their own.
  const leaving = {
    navigation: `location.href = ${to("navigation")}`,
    refresh: `document.head.insertAdjacentHTML("beforeend", '<meta http-equiv="refresh" content="0;url=${site.url.origin}/refresh">')`,
    dataPage: `location.href = ${inner("data-page")}`,
  };
  const staying = {
    top: `top.location.href = ${to("top")}`,
    popup: `open(${to("popup")})`,
    link: `document.body.innerHTML = '<a href=${to("link")}>x</a>'; document.querySelector("a").click()`,
    form: `document.body.innerHTML = '<form action=${to("form")}></form>'; document.forms[0].submit()`,
    fetch: `fetch(${to("fetch")})`,
    image: `new Image().src = ${to("image")}`,
    beacon: `navigator.sendBeacon(${to("beacon")}, "x")`,
    dataFrame: `const f = document.createElement("iframe"); f.src = ${inner("data-frame")}; document.body.append(f)`,
  };
  await withPreviews((previews) =>
    Effect.gen(function* () {
      const attempt = (name: string, way: string) => `<script>console.error("ran ${name}"); ${way}</script>`;
      for (const [name, way] of Object.entries(leaving)) {
        // It has to run, or nothing would be shown by this.
        const problems = problemsOf(yield* previews.take(attempt(name, way)));
        expect(problems).toContain(`console.error: ran ${name}`);
        expect(problems.join()).toMatch(/tried to go to another address|replaced itself/);
      }
      const all = Object.entries(staying).map(([name, way]) => attempt(name, `{ ${way} }`));
      const problems = problemsOf(
        yield* previews.take(`<p>Hi</p>${all.join("")}<script>console.error("end")</script>`),
      );
      expect(problems.length).toBeGreaterThan(0);
      const reached = yield* previews.take(
        `<p>Hi</p><script>
          for (const reach of [() => localStorage, () => document.cookie, () => parent.document]) {
            try { if (reach()) console.error("reached " + reach); } catch {}
          }
        </script>`,
      );
      expect(problemsOf(reached)).toEqual([]);
    }),
  );
  expect(hits).toEqual([]);

  // The same ways without the frame around them, which do get there. A new view fails for as long as the process of those
  // before is ending.
  const view = await Effect.tryPromise(async () => {
    const view = new Bun.WebView();
    await view.navigate(
      `data:text/html,<script>fetch(${to("fetch")}).catch(() => {}); new Image().src = ${to("image")}</script>`,
    );
    return view;
  }).pipe(Effect.retry({ times: 10, schedule: Schedule.spaced("200 millis") }), Effect.runPromise);
  for (let tries = 0; tries < 50 && hits.length < 2; tries++) await Bun.sleep(20);
  view.close();
  expect(hits.toSorted()).toEqual(["/fetch", "/image"]);
}, 30_000);
