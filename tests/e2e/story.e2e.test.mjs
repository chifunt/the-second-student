// End-to-end checks against the production build (`npm run test:e2e` builds
// first). Desktop runs in installed Google Chrome; the phone profile runs in
// Playwright's WebKit (`npx playwright-core install webkit` once).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { chromium, devices, webkit } from "playwright-core";
import { preview } from "vite";

const root = fileURLToPath(new URL("../..", import.meta.url));
const SCENES = [
  "title-scene",
  "email-scene",
  "panic-button-scene",
  "panic-chat-scene",
  "deliberate-workflow-scene",
  "boundary-scene",
  "skill-gap-scene",
  "split-experience-scene",
  "dependency-scene",
  "companion-scene",
  "final-paywall-scene",
];
const OVERLAY_AND_SETTLE_MS = 4800;

let server;
let baseUrl;

before(async () => {
  assert.ok(existsSync(`${root}dist/index.html`), "run `npm run build` first");
  server = await preview({ root, logLevel: "error", preview: { port: 0, open: false } });
  baseUrl = server.resolvedUrls.local[0];
});

after(async () => {
  await new Promise((resolve) => server?.httpServer.close(resolve));
});

async function launch(kind) {
  if (kind === "phone") {
    const browser = await webkit.launch();
    return { browser, context: await browser.newContext({ ...devices["iPhone 13"] }) };
  }

  const browser = await chromium
    .launch({ channel: "chrome" })
    .catch(() => chromium.launch());
  const [width, height] = kind === "laptop" ? [1280, 720] : [1440, 900];
  return { browser, context: await browser.newContext({ viewport: { width, height } }) };
}

async function openStory(context, query = "") {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on(
    "console",
    (message) => message.type() === "error" && errors.push(message.text()),
  );
  await page.goto(`${baseUrl}${query}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  return { page, errors };
}

const sceneTop = (page, id) =>
  page.evaluate((sceneId) => {
    const scene = document.getElementById(sceneId);
    const anchor = scene.parentElement?.classList.contains("pin-spacer")
      ? scene.parentElement
      : scene;
    return Math.round(anchor.getBoundingClientRect().top + window.scrollY);
  }, id);

const jumpTo = async (page, id) => {
  const top = await sceneTop(page, id);
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
  return top;
};

// Visible scene content cut off by the scene box (scene boxes clip overflow).
const clippedScenes = (page) =>
  page.evaluate((ids) => {
    return ids.filter((id) => {
      const scene = document.getElementById(id);
      const pinned = scene.parentElement?.classList.contains("pin-spacer");
      return !pinned && scene.scrollHeight > scene.clientHeight + 1;
    });
  }, SCENES);

for (const kind of ["desktop", "laptop", "phone"]) {
  describe(`${kind} story`, () => {
    let browser;
    let context;

    before(async () => {
      ({ browser, context } = await launch(kind));
    });

    after(async () => {
      await browser?.close();
    });

    test("entrypoint renders all scenes in order without errors or overflow", async () => {
      const { page, errors } = await openStory(context);
      const ids = await page.$$eval("main section.scene", (scenes) =>
        scenes.map((s) => s.id),
      );
      assert.deepEqual(ids, SCENES);
      assert.equal(await page.title(), "The Second Student");
      assert.equal(await page.locator("text=Vite + TypeScript").count(), 0);
      const overflowX = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      assert.ok(overflowX <= 0, `horizontal overflow ${overflowX}px`);
      assert.deepEqual(errors, []);
      await page.close();
    });

    test("no scene clips its content", async () => {
      const { page } = await openStory(context, "?motion=off");
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(await clippedScenes(page), []);
      await page.close();
    });

    test("opening the email lands on scene 01 and stays there", async () => {
      const { page, errors } = await openStory(context);
      await page.getByRole("button", { name: /open the email/i }).click();
      await page.waitForTimeout(OVERLAY_AND_SETTLE_MS);
      const target = await sceneTop(page, "email-scene");
      const scrollY = await page.evaluate(() => Math.round(window.scrollY));
      assert.ok(
        Math.abs(scrollY - target) <= 24,
        `scrollY ${scrollY}, email at ${target}`,
      );
      assert.equal(await page.evaluate(() => location.hash), "#email-scene");
      assert.deepEqual(errors, []);
      await page.close();
    });

    test("landing on later scenes is stable after their entry slates finish", async () => {
      const { page } = await openStory(context);
      await page.getByRole("button", { name: /open the email/i }).click();
      await page.waitForTimeout(1500);

      for (const id of [
        "deliberate-workflow-scene",
        "dependency-scene",
        "final-paywall-scene",
      ]) {
        const target = await jumpTo(page, id);
        await page.waitForTimeout(OVERLAY_AND_SETTLE_MS);
        const scrollY = await page.evaluate(() => Math.round(window.scrollY));
        assert.ok(
          Math.abs(scrollY - target) <= 24,
          `${id}: scrollY ${scrollY} vs ${target}`,
        );
        assert.equal(await page.evaluate(() => location.hash), `#${id}`);
        const dismissed = await page.$eval(`#${id}`, (scene) =>
          scene.classList.contains("entry-overlay-dismissed"),
        );
        assert.ok(dismissed, `${id} entry slate finished`);
      }
      await page.close();
    });

    test("about drawer is out of the tab order until opened", async () => {
      const { page } = await openStory(context);
      const drawer = page.locator("#about-drawer");
      const toggle = page.locator(".about-toggle");
      assert.equal(await drawer.evaluate((el) => el.inert), true);
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      await toggle.click();
      assert.equal(await drawer.evaluate((el) => el.inert), false);
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.equal(await page.evaluate(() => document.activeElement?.className), "close");
      await page.keyboard.press("Escape");
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.equal(
        await page.evaluate(() =>
          document.activeElement?.classList.contains("about-toggle"),
        ),
        true,
      );
      await page.close();
    });

    test("reduced motion shows every scene's content", async () => {
      const { page } = await openStory(context, "?motion=off");
      const hidden = await page.evaluate(() =>
        [...document.querySelectorAll(".scene-inner")]
          .filter((inner) => {
            const style = getComputedStyle(inner);
            return style.visibility === "hidden" || Number(style.opacity) < 0.99;
          })
          .map((inner) => inner.closest(".scene").id),
      );
      assert.deepEqual(hidden, []);
      await page.close();
    });

    test("reduced motion keeps story beats and the ending reachable", async () => {
      const { page } = await openStory(context, "?motion=off");
      const opacity = (selector) =>
        page.$eval(selector, (el) => Number(getComputedStyle(el).opacity));
      assert.equal(await opacity("#panic-button-scene .s2-overlay .callout"), 1);
      assert.equal(await opacity("#final-paywall-scene .continue-slot"), 1);
      await jumpTo(page, "final-paywall-scene");
      await page.locator("#final-paywall-scene .continue-btn").click();
      await page.waitForTimeout(2400);
      const classes = await page.$eval("#final-paywall-scene", (scene) => [
        ...scene.classList,
      ]);
      assert.ok(classes.includes("gated"), "paywall shown");
      assert.ok(classes.includes("final-second-line-visible"), "final question shown");
      await page.close();
    });

    if (kind === "desktop") {
      test("progress dots navigate and mark the current scene", async () => {
        const { page } = await openStory(context);
        await page.getByRole("button", { name: /open the email/i }).click();
        await page.waitForTimeout(1200);
        await page.getByRole("button", { name: /Go to scene 5:/ }).click();
        await page.waitForTimeout(2200);
        assert.equal(await page.evaluate(() => location.hash), "#boundary-scene");
        const current = await page.$$eval(
          ".progress button[aria-current='step']",
          (dots) => dots.map((dot) => dot.dataset.target),
        );
        assert.deepEqual(current, ["boundary-scene"]);
        await page.close();
      });

      test("scene 07 pins and scrubs both perspectives into view", async () => {
        const { page } = await openStory(context);
        await page.getByRole("button", { name: /open the email/i }).click();
        await page.waitForTimeout(1000);
        const top = await jumpTo(page, "split-experience-scene");
        const pinned = await page.$eval("#split-experience-scene", (scene) =>
          scene.parentElement.classList.contains("pin-spacer"),
        );
        assert.ok(pinned);
        const range = await page.evaluate(() => window.innerHeight * 2.2);
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: "instant" }),
          top + range,
        );
        await page.waitForTimeout(1600);
        const opacities = await page.$$eval(
          "#split-experience-scene .split-side",
          (sides) => sides.map((side) => Number(getComputedStyle(side).opacity)),
        );
        assert.deepEqual(opacities, [1, 1]);
        await page.close();
      });
    }

    if (kind === "phone") {
      test("panic email is readable straight away (no data-focus wash)", async () => {
        const { page } = await openStory(context);
        await page.getByRole("button", { name: /open the email/i }).click();
        await page.waitForTimeout(1000);
        await jumpTo(page, "panic-button-scene");
        await page.waitForTimeout(600);
        const wash = await page.$eval(
          "#panic-button-scene .data-focus-wash",
          (el) => getComputedStyle(el).display,
        );
        assert.equal(wash, "none");
        const visible = await page.$eval("#panic-button-scene .mail-window", (el) => {
          const rect = el.getBoundingClientRect();
          return (
            rect.top < window.innerHeight && Number(getComputedStyle(el).opacity) > 0.9
          );
        });
        assert.ok(visible);
        await page.close();
      });

      test("chat playback does not shift the scenes below it", async () => {
        const { page } = await openStory(context);
        await page.getByRole("button", { name: /open the email/i }).click();
        await page.waitForTimeout(1000);
        await jumpTo(page, "panic-chat-scene");
        await page.waitForTimeout(400);
        const before = await sceneTop(page, "deliberate-workflow-scene");
        await page.waitForTimeout(9000);
        const after = await sceneTop(page, "deliberate-workflow-scene");
        assert.ok(Math.abs(after - before) <= 2, `next scene moved ${after - before}px`);
        await page.close();
      });

      test("scene 07 stacks without a pin and reveals both perspectives on scroll", async () => {
        const { page } = await openStory(context);
        await page.getByRole("button", { name: /open the email/i }).click();
        await page.waitForTimeout(1000);
        await jumpTo(page, "split-experience-scene");
        const pinned = await page.$eval("#split-experience-scene", (scene) =>
          scene.parentElement.classList.contains("pin-spacer"),
        );
        assert.equal(pinned, false);
        const bottom = await page.$eval(
          "#split-experience-scene",
          (scene) =>
            scene.getBoundingClientRect().bottom + window.scrollY - window.innerHeight,
        );
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: "instant" }),
          bottom,
        );
        await page.waitForTimeout(1600);
        const opacities = await page.$$eval(
          "#split-experience-scene .split-side",
          (sides) => sides.map((side) => Number(getComputedStyle(side).opacity)),
        );
        assert.deepEqual(opacities, [1, 1]);
        await page.close();
      });
    }
  });
}
