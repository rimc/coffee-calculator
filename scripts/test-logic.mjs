#!/usr/bin/env node
// Headless smoke test - extracts pure logic from coffee-calculator.html
// and runs the same assertions runTests() runs in the browser.

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(resolve(__dirname, "..", "index.html"), "utf8");

// Extract the style and script bodies.
const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
if (!styleMatch) { console.error("no <style> block found"); process.exit(2); }
const css = styleMatch[1];

const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error("no <script> block found"); process.exit(2); }
const script = m[1];

// Strip browser-only sections so Node can eval the pure logic and DOM builders.
let trimmed = script
  .replace(/window\.addEventListener[\s\S]*$/, "")
  .replace(/document\.addEventListener[\s\S]*?\}\);\s*/g, "")
  // The renderTests call references `document.body`; we'll skip it.
  .replace(/if \(location\.search[\s\S]*?\}\s*$/, "");

// Minimal DOM stub so renderSetup / renderBrew / buildTimerSvg can execute in Node.
const sandbox = `
function makeNode(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    className: "",
    id: "",
    disabled: false,
    style: {},
    attrs: {},
    children: [],
    _text: "",
    set innerHTML(v) { this._text = v; if (v === "") this.children = []; },
    get innerHTML() { return this._text; },
    set textContent(v) { this._text = String(v); this.children = []; },
    get textContent() {
      return this._text + this.children.map(c => c.textContent || "").join("");
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === "id") this.id = String(v);
      if (k === "class") this.className = String(v);
    },
    getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
  };
}
const localStorage = { getItem: () => null, setItem: () => {} };
const window = {};
const document = {
  addEventListener: () => {},
  createElement: tag => makeNode(tag),
  createElementNS: (_ns, tag) => makeNode(tag),
  createTextNode: text => ({ textContent: String(text), children: [] }),
};
`;

eval(sandbox + trimmed + `
globalThis._tests = {
  RECIPES, derive, currentStepFor, clampDose, doseFromCups, cupsFromDose,
  maxCups, paceAt, renderSetup, renderBrew, buildTimerSvg, state,
};
`);

const {
  RECIPES, derive, currentStepFor, clampDose, doseFromCups, cupsFromDose,
  maxCups, paceAt, renderSetup, renderBrew, buildTimerSvg, state,
} = globalThis._tests;

let pass = 0, fail = 0;
function eq(label, actual, expected) {
  const ok = (typeof actual === "number" && Math.abs(actual - expected) < 0.5)
          || actual === expected;
  if (ok) { pass++; console.log("PASS  " + label); }
  else    { fail++; console.error("FAIL  " + label + " (got " + actual + ", expected " + expected + ")"); }
}

const po = derive(RECIPES.pourOver, 20);
eq("pourOver(20).water === 333", Math.round(po.water), 333);
eq("pourOver(20).bloomLow === 40", po.bloomLow, 40);
eq("pourOver(20).bloomHigh === 60", po.bloomHigh, 60);
eq("pourOver(20).pour1 === 200", Math.round(po.pour1), 200);
eq("pourOver(20).pour2 === 333", Math.round(po.pour2), 333);

const fp = derive(RECIPES.frenchPress, 30);
eq("frenchPress(30).water === 470", Math.round(fp.water), 470);

const ic = derive(RECIPES.iced, 32.5);
eq("iced(32.5).hotWater === 300", Math.round(ic.hotWater), 300);
eq("iced(32.5).ice === 200", Math.round(ic.ice), 200);
eq("iced(32.5).water === 500", Math.round(ic.water), 500);

const cb = derive(RECIPES.coldBrew, 80);
eq("coldBrew(80).water === 1400", Math.round(cb.water), 1400);

const poSteps = RECIPES.pourOver.steps;
eq("currentStepFor(po, 0) === 0", currentStepFor(poSteps, 0), 0);
eq("currentStepFor(po, 44) === 0", currentStepFor(poSteps, 44), 0);
eq("currentStepFor(po, 45) === 1", currentStepFor(poSteps, 45), 1);
eq("currentStepFor(po, 75) === 2", currentStepFor(poSteps, 75), 2);
eq("currentStepFor(po, 105) === 3", currentStepFor(poSteps, 105), 3);

eq("clampDose(0) === 5", clampDose(0), 5);
eq("clampDose(300) === 200", clampDose(300), 200);
eq("clampDose(20) === 20", clampDose(20), 20);

// Step targetFn outputs at default dose
eq("po step 1 target", RECIPES.pourOver.steps[1].targetFn(20), "Pour to 200 g");
eq("po step 2 target", RECIPES.pourOver.steps[2].targetFn(20), "Pour to 333 g");
eq("fp step 0 target", RECIPES.frenchPress.steps[0].targetFn(30), "Add 470 g hot water");
eq("iced step 0 target", RECIPES.iced.steps[0].targetFn(32.5), "Ice 200 g, bloom 65-98 g");
eq("iced step 1 target", RECIPES.iced.steps[1].targetFn(32.5), "Pour to 300 g hot water");

// Cups: 1 cup = 240 ml brewed, grounds absorb 2 g water per g
eq("doseFromCups(po, 1) === 16.5", doseFromCups(RECIPES.pourOver, 1), 16.5);
eq("doseFromCups(iced, 2) === 36", doseFromCups(RECIPES.iced, 2), 36);
eq("doseFromCups(fp, 2) === 35", doseFromCups(RECIPES.frenchPress, 2), 35);
eq("cupsFromDose(po, 16.5)*10 === 10", Math.round(cupsFromDose(RECIPES.pourOver, 16.5) * 10), 10);
eq("doseFromCups never exceeds max", doseFromCups(RECIPES.pourOver, maxCups(RECIPES.pourOver)) <= 200, true);
eq("doseFromCups(coldBrew, 100) clamps to 200", doseFromCups(RECIPES.coldBrew, 100), 200);

// Pour pace: each pour spread evenly across its whole step
eq("pace po(20) t=0 bloom not paced", paceAt(RECIPES.pourOver, 20, 0), null);
eq("pace po(20) t=44.99 bloom not paced", paceAt(RECIPES.pourOver, 20, 44.99), null);
eq("pace po(20) t=45 starts at bloom 50", paceAt(RECIPES.pourOver, 20, 45).target, 50);
eq("pace iced(32.5) t=10 bloom not paced", paceAt(RECIPES.iced, 32.5, 10), null);
eq("pace po(20) t=57.5 === 112.4", paceAt(RECIPES.pourOver, 20, 57.5).target, 112.4);
eq("pace po(20) t=100 === 310.8", paceAt(RECIPES.pourOver, 20, 100).target, 310.8);
eq("pace po(20) t=110 is null (drawdown)", paceAt(RECIPES.pourOver, 20, 110), null);
eq("pace po(60) t=60 === 374.7", paceAt(RECIPES.pourOver, 60, 60).target, 374.7);
eq("pace fp(30) fill not paced", paceAt(RECIPES.frenchPress, 30, 10), null);
eq("pace fp(30) t=300 is null (stir)", paceAt(RECIPES.frenchPress, 30, 300), null);
eq("pace iced(32.5) t=100 === 181.5", paceAt(RECIPES.iced, 32.5, 100).target, 181.5);

// ---------- Mobile viewport layout assertions ----------
function cssBlock(selectorPattern) {
  const re = new RegExp(selectorPattern + "\\s*\\{([^}]*)\\}");
  const hit = css.match(re);
  return hit ? hit[1] : "";
}

const appCss = cssBlock("#app");
eq("#app locks viewport height to 100dvh", /height:\s*100dvh\s*;/.test(appCss), true);
eq("#app includes 100vh fallback", /height:\s*100vh\s*;/.test(appCss), true);
eq("#app hides outer overflow", /overflow:\s*hidden\s*;/.test(appCss), true);
eq("#app gap tightened to 12px", /gap:\s*12px\s*;/.test(appCss), true);

const panelCss = cssBlock("\\.setup,\\s*\\.brew");
eq(".setup/.brew flex column fills #app with min-height: 0",
  /flex:\s*1\s*;/.test(panelCss) && /min-height:\s*0\s*;/.test(panelCss), true);
eq(".setup/.brew gap tightened to 12px", /gap:\s*12px\s*;/.test(panelCss), true);

const bodyCss = cssBlock("\\.screen-body");
eq(".screen-body scrolls inner content only",
  /flex:\s*1\s*;/.test(bodyCss) &&
  /min-height:\s*0\s*;/.test(bodyCss) &&
  /overflow-y:\s*auto\s*;/.test(bodyCss), true);

const btnCss = cssBlock("\\.btn-primary,\\s*\\.btn-secondary");
const btnMinH = Number((btnCss.match(/min-height:\s*(\d+)px/) || [])[1]);
const btnPadV = Number((btnCss.match(/padding:\s*(\d+)px\s+\d+px/) || [])[1]);
eq("CTA button min-height stays between 44px touch floor and 64px",
  btnMinH >= 44 && btnMinH <= 64, true);
eq("CTA button vertical padding trimmed to <= 20px",
  btnPadV >= 14 && btnPadV <= 20, true);
eq("CTA button does not shrink in short viewports",
  /flex-shrink:\s*0\s*;/.test(btnCss), true);

const amountRowCss = cssBlock("\\.amount-row");
const rowPadV = Number((amountRowCss.match(/padding:\s*(\d+)px\s+0/) || [])[1]);
eq(".amount-row vertical padding tightened on Setup", rowPadV >= 6 && rowPadV <= 9, true);

const timerCircleCss = cssBlock("\\.timer-circle");
const circleW = Number((timerCircleCss.match(/width:\s*(\d+)px/) || [])[1]);
const circleH = Number((timerCircleCss.match(/height:\s*(\d+)px/) || [])[1]);
eq(".timer-circle scaled down cleanly for mobile Brew fit",
  circleW === circleH && circleW >= 170 && circleW <= 200, true);

const timerSvg = buildTimerSvg(RECIPES.pourOver, 45);
eq("timer SVG preserves 0 0 220 220 viewBox for crisp scaling",
  timerSvg.getAttribute("viewBox"), "0 0 220 220");

// ---------- Step divider SVG & theme contrast assertions ----------
function parseCssVars(block) {
  const vars = {};
  const re = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match;
  while ((match = re.exec(block)) !== null) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function resolveVar(rawValue, vars) {
  const mVar = (rawValue || "").trim().match(/^var\((--[a-z0-9-]+)\)$/i);
  return mVar ? vars[mVar[1]] : (rawValue || "").trim();
}

function parseHexColor(hex) {
  const clean = (hex || "").replace(/^#/, "").trim();
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean;
  if (!/^[0-9a-f]{6}$/i.test(full)) {
    throw new Error("Expected hex color, got: " + hex);
  }
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexColor(hex).map(v => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const lightRootMatch = css.match(/^\s*:root\s*\{([^}]*)\}/m);
const darkRootMatch = css.match(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/m);
const lightVars = parseCssVars(lightRootMatch ? lightRootMatch[1] : "");
const darkVars = { ...lightVars, ...parseCssVars(darkRootMatch ? darkRootMatch[1] : "") };

const timerBlockCss = cssBlock("\\.timer-block");
const timerTrackCss = cssBlock("\\.timer-track");
const timerProgressCss = cssBlock("\\.timer-progress");
const cutoutCss = cssBlock("\\.timer-tick-cutout");
const tickCss = cssBlock("\\.timer-tick");

const blockBgToken = (timerBlockCss.match(/background:\s*([^;]+);/) || [])[1]?.trim();
const trackStrokeToken = (timerTrackCss.match(/stroke:\s*([^;]+);/) || [])[1]?.trim();
const progressStrokeToken = (timerProgressCss.match(/stroke:\s*([^;]+);/) || [])[1]?.trim();
const cutoutStrokeToken = (cutoutCss.match(/stroke:\s*([^;]+);/) || [])[1]?.trim();
const tickStrokeToken = (tickCss.match(/stroke:\s*([^;]+);/) || [])[1]?.trim();

const trackWidth = Number((timerTrackCss.match(/stroke-width:\s*([0-9.]+)\s*;/) || [])[1]);
const cutoutWidth = Number((cutoutCss.match(/stroke-width:\s*([0-9.]+)\s*;/) || [])[1]);
const tickWidth = Number((tickCss.match(/stroke-width:\s*([0-9.]+)\s*;/) || [])[1]);

eq(".timer-tick-cutout matches .timer-block surface token",
  cutoutStrokeToken === "var(--surface)" && blockBgToken === "var(--surface)", true);
eq(".timer-tick uses var(--fg-muted) token",
  tickStrokeToken, "var(--fg-muted)");
eq(".timer-tick-cutout stroke-width in 6..7 range and wider than ring stroke",
  cutoutWidth >= 6 && cutoutWidth <= 7 && cutoutWidth >= trackWidth, true);
eq(".timer-tick stroke-width in 2.5..3 range with clear cutout flanks",
  tickWidth >= 2.5 && tickWidth <= 3 && (cutoutWidth - tickWidth) >= 3, true);

for (const [themeName, vars] of [["light", lightVars], ["dark", darkVars]]) {
  const surfaceHex = resolveVar(cutoutStrokeToken, vars);
  const trackHex = resolveVar(trackStrokeToken, vars);
  const progressHex = resolveVar(progressStrokeToken, vars);
  const tickHex = resolveVar(tickStrokeToken, vars);

  const tickVsSurface = contrastRatio(tickHex, surfaceHex);
  const tickVsTrack = contrastRatio(tickHex, trackHex);
  const progressVsCutout = contrastRatio(progressHex, surfaceHex);

  eq(`${themeName} theme .timer-tick vs --surface contrast >= 3.5:1 (${tickVsSurface.toFixed(2)}:1)`,
    tickVsSurface >= 3.5, true);
  eq(`${themeName} theme .timer-tick vs --surface-2 track contrast >= 3.5:1 (${tickVsTrack.toFixed(2)}:1)`,
    tickVsTrack >= 3.5, true);
  eq(`${themeName} theme --accent arc vs --surface cutout contrast >= 3.5:1 (${progressVsCutout.toFixed(2)}:1)`,
    progressVsCutout >= 3.5, true);
}

function verifySvgDividers(recipe, expectedBoundaries) {
  const svg = buildTimerSvg(recipe, 30);
  const kids = svg.children;
  eq(`${recipe.id} SVG starts with track then progress arc beneath dividers`,
    kids[0]?.getAttribute("class") === "timer-track" &&
    kids[1]?.getAttribute("class") === "timer-progress", true);

  const dividerNodes = kids.slice(2);
  eq(`${recipe.id} SVG renders ${expectedBoundaries} two-layer divider pair(s)`,
    dividerNodes.length, expectedBoundaries * 2);

  let pairsAligned = true;
  for (let i = 0; i < dividerNodes.length; i += 2) {
    const under = dividerNodes[i];
    const over = dividerNodes[i + 1];
    if (!under || !over ||
        under.tagName !== "LINE" || over.tagName !== "LINE" ||
        under.getAttribute("class") !== "timer-tick-cutout" ||
        over.getAttribute("class") !== "timer-tick") {
      pairsAligned = false;
      break;
    }
    for (const coord of ["x1", "y1", "x2", "y2"]) {
      if (under.getAttribute(coord) !== over.getAttribute(coord)) {
        pairsAligned = false;
      }
    }
    // Verify radial span crosses the r=100 ring (stroke-width 6 -> 97..103)
    const r1 = Math.hypot(Number(over.getAttribute("x1")) - 110, Number(over.getAttribute("y1")) - 110);
    const r2 = Math.hypot(Number(over.getAttribute("x2")) - 110, Number(over.getAttribute("y2")) - 110);
    if (!(r1 <= 94 && r2 >= 106)) pairsAligned = false;
  }
  eq(`${recipe.id} dividers paint cutout underneath aligned tick across ring`,
    pairsAligned, true);
}

verifySvgDividers(RECIPES.pourOver, 2);
verifySvgDividers(RECIPES.frenchPress, 1);
verifySvgDividers(RECIPES.iced, 2);

state.recipeId = "pourOver";
state.dose = 20;
const setupPo = renderSetup(RECIPES.pourOver);
eq("renderSetup(pourOver) separates scrollable screen-body and pinned Start button",
  setupPo.children.length === 2 &&
  setupPo.children[0].className === "screen-body" &&
  setupPo.children[1].className === "btn-primary" &&
  setupPo.children[1].textContent === "Start brew", true);

const setupCb = renderSetup(RECIPES.coldBrew);
eq("renderSetup(coldBrew) renders screen-body without a Start button",
  setupCb.children.length === 1 && setupCb.children[0].className === "screen-body", true);

state.startedAt = Date.now() - 50000;
state.currentStepIndex = 1;
const brewPo = renderBrew(RECIPES.pourOver);
eq("renderBrew(pourOver) separates scrollable screen-body and pinned Stop button",
  brewPo.children.length === 2 &&
  brewPo.children[0].className === "screen-body" &&
  brewPo.children[1].className === "btn-secondary" &&
  brewPo.children[1].textContent === "Stop", true);

console.log("\nTotal: " + pass + " pass, " + fail + " fail");
process.exit(fail === 0 ? 0 : 1);
