// Smoke test of the whole app in headless Chrome: opens every screen, taps through the main
// flows and fails on any console error or uncaught exception.
//
//   CHROME=/path/to/chrome node tests/smoke.mjs [web-dir] [screenshot-dir]
//
// Without generated content (a checkout without the CI content build) the screens that need it
// show their "missing" states; requests for generated/… files are not counted as errors.

import { serve, launch } from "./browser.mjs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] || "web";
const shots = process.argv[3] || process.env.SCREENSHOTS || null;
if (shots) mkdirSync(shots, { recursive: true });

const server = await serve(dir);
const browser = await launch();
const failures = [];
let page;

async function step(name, fn) {
  const before = page.errors.length;
  try {
    await fn();
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
  }
  const errors = page.errors.slice(before);
  if (errors.length) failures.push(`${name}: ${errors.join(" | ")}`);
  if (shots) await page.screenshot(join(shots, name.replace(/[^a-z0-9]+/gi, "-") + ".png")).catch(() => {});
  console.log((errors.length ? "✗ " : "✓ ") + name);
}

const screen = () => "document.querySelector('.view:not([hidden])')";
const shows = (selector) => `!!document.querySelector('.view:not([hidden]) ${selector}')`;

try {
  page = await browser.page(server.url);
  await step("boot", async () => {
    await page.waitFor("!document.getElementById('boot')", 15000);
    await page.waitFor(shows(".tab-header, .topbar"), 10000);
  });

  for (const route of ["learn", "stories", "characters", "dictionary", "translate"]) {
    await step(`tab ${route}`, async () => {
      await page.eval(`location.hash = '#/${route}'`);
      await page.waitFor(`learnChinese.route === '${route}' && ${screen()}?.children.length > 0`, 10000);
      await page.waitFor(`!${screen()}.querySelector('.loading')`, 8000).catch(() => {});
    });
  }

  await step("swipe between tabs", async () => {
    await page.eval("location.hash = '#/learn'");
    await page.waitFor("learnChinese.route === 'learn'");
    await page.swipe(-250);
    await page.waitFor("learnChinese.route === 'stories'", 3000);
    await page.swipe(250);
    await page.waitFor("learnChinese.route === 'learn'", 3000);
  });

  await step("open the first lesson", async () => {
    await page.eval("location.hash = '#/learn'");
    const id = await page.eval("fetch('content/course/course.json').then(r => r.json()).then(c => c.units[0].lessons[0].id)");
    await page.eval(`location.hash = '#/lesson/${id}'`);
    await page.waitFor(`learnChinese.route.startsWith('lesson/') && ${shows("button")}`, 10000);
  });

  await step("lesson asks before leaving", async () => {
    // Tap the first "Continue"-like primary button a few times to start the lesson.
    for (let i = 0; i < 3; i++) await page.click(".view:not([hidden]) .btn-primary").catch(() => {});
    await page.eval("history.back()");
    await page.waitFor("!!document.querySelector('dialog[open]') || !learnChinese.route.startsWith('lesson/')", 5000);
    const asked = await page.eval("!!document.querySelector('dialog[open]')");
    if (asked) {
      await page.click("dialog[open] .btn-danger, dialog[open] .btn-primary");
      await page.waitFor("!learnChinese.route.startsWith('lesson/')", 5000);
    }
  });

  await step("review lesson", async () => {
    await page.eval("location.hash = '#/lesson/review'");
    await page.waitFor(`learnChinese.route === 'lesson/review' && ${screen()}?.textContent.length > 0`, 10000);
    await page.eval("location.hash = '#/learn'");
    await page.waitFor("!learnChinese.route.startsWith('lesson/') || !!document.querySelector('dialog[open]')", 5000);
    if (await page.eval("!!document.querySelector('dialog[open]')")) await page.click("dialog[open] .btn-danger, dialog[open] .btn-primary");
  });

  await step("story", async () => {
    const id = await page.eval("fetch('content/stories/stories.json').then(r => r.json()).then(s => s.stories[0].id)");
    await page.eval(`location.hash = '#/story/${id}'`);
    await page.waitFor(`learnChinese.route.startsWith('story/') && ${screen()}?.querySelector('[lang="zh-CN"]')`, 10000);
  });

  await step("pictures and quiz", async () => {
    const id = await page.eval("fetch('content/stories/pictures.json').then(r => r.json()).then(p => p.categories[0].id)");
    await page.eval(`location.hash = '#/pictures/${id}'`);
    await page.waitFor(`${screen()}?.querySelector('.picture, img')`, 10000);
    await page.eval(`location.hash = '#/pictures/${id}/quiz'`);
    await page.waitFor(`learnChinese.route.endsWith('/quiz') && ${screen()}?.querySelector('button')`, 10000);
  });

  for (const route of ["pinyin", "pinyin-chart", "tone-typing", "write/" + encodeURIComponent("你"), "word/" + encodeURIComponent("你好"), "about", "install"]) {
    await step(`page ${route}`, async () => {
      await page.eval(`location.hash = '#/${route}'`);
      await page.waitFor(`${screen()}?.children.length > 0 && !${screen()}.querySelector('.loading')`, 10000).catch(() => {});
      await page.waitFor(`${screen()}?.children.length > 0`, 5000);
    });
  }

  await step("dictionary search", async () => {
    await page.eval("location.hash = '#/dictionary'");
    await page.waitFor(shows("input"));
    await page.eval("document.querySelector('.view:not([hidden]) input').focus()");
    await page.type("nihao");
    await page.eval("new Promise(r => setTimeout(r, 800))");
  });

  await step("text size", async () => {
    await page.eval("learnChinese.store.setTextScale(1.3)");
    const size = await page.eval("getComputedStyle(document.documentElement).fontSize");
    if (size !== "20.8px") throw new Error("text size not applied: " + size);
    await page.eval("learnChinese.store.setTextScale(1)");
  });
} finally {
  page?.close();
  await browser.close();
  server.close();
}

if (failures.length) {
  console.error("\nSmoke test failed:\n" + failures.map((f) => "  - " + f).join("\n"));
  process.exit(1);
}
console.log("\nSmoke test passed.");
