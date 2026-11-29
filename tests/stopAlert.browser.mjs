import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const { chromium } = await import(process.env.SMARTDRIVE_PLAYWRIGHT_MODULE || "playwright");
const origin = process.env.SMARTDRIVE_TEST_ORIGIN || "http://127.0.0.1:8875";
const output = "/tmp/smartdrive-stop-ui";
await mkdir(output, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.SMARTDRIVE_CHROME || "/usr/bin/google-chrome",
  headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});

async function join(page, session, role) {
  await page.goto(origin);
  await page.getByLabel("Identificador da sessão", { exact: true }).fill(session);
  await page.getByRole("radio", { name: role, exact: true }).check();
  await page.getByRole("button", { name: "Entrar na sessão", exact: true }).click();
  await page.getByRole("button", { name: "Sair da sessão", exact: true }).waitFor();
}

async function assertControls(page) {
  assert.equal(await page.getByRole('button',{name:'STOP',exact:true}).count(),0);
  for (const name of ["Acelerador", "Travão / Ré", "Sair do ecrã inteiro"]) {
    const button = page.getByRole("button", { name, exact: true });
    assert.ok(await button.isVisible(), `${name} tem de estar visível`);
    assert.ok(await button.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return rect.top >= 0 && rect.bottom <= innerHeight && element.contains(hit);
    }), `${name} tem de continuar acessível`);
  }
}

try {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, permissions: ["camera"] });
  const camera = await context.newPage();
  const driver = await context.newPage();
  await driver.setViewportSize({ width: 390, height: 844 });
  const errors = [];
  camera.on("pageerror", (error) => errors.push(error.message));
  driver.on("pageerror", (error) => errors.push(error.message));
  await camera.route("**/vision_bundle.mjs", (route) => route.fulfill({
    contentType: "application/javascript",
    headers: { "access-control-allow-origin": "*" },
    body: `
      export const FilesetResolver = { forVisionTasks: async () => ({}) };
      export const ObjectDetector = { createFromOptions: async () => ({
        detectForVideo() {
          if (globalThis.__stopFail) throw new Error("falha simulada");
          const score = globalThis.__stopScore || 0;
          return { detections: score ? [{categories: [{categoryName: "stop sign", score}]}] : [] };
        },
        close() {},
      }) };
    `,
  }));

  await join(camera, "stop-browser", "Camera");
  await camera.getByRole("button", { name: "Ativar câmara", exact: true }).click();
  await camera.getByText("Deteção STOP ativa", { exact: true }).waitFor();
  await camera.evaluate(() => { globalThis.__stopScore = 0.9; });
  await camera.locator(".traffic-alert").waitFor();

  // O Driver entra depois da deteção, pelo WebSocket real do servidor de ensaio.
  await join(driver, "stop-browser", "Driver");
  await driver.locator(".traffic-alert").waitFor();
  await driver.getByText("Vídeo em direto", { exact: true }).waitFor({ timeout: 15000 });
  assert.ok(await driver.locator(".traffic-alert").evaluate((element) => {
    const alert = element.getBoundingClientRect();
    const screen = document.querySelector(".video-screen").getBoundingClientRect();
    return alert.top >= screen.top && alert.bottom <= screen.bottom;
  }), "O aviso normal tem de ficar dentro do vídeo");
  assert.equal(await driver.locator('.stop-bar').count(),0);
  await driver.screenshot({ path: `${output}/driver-normal.png` });
  await driver.setViewportSize({ width: 844, height: 390 });
  await driver.getByRole("button", { name: "Ecrã inteiro", exact: true }).click();
  await driver.locator(".video-view.is-fullscreen").waitFor();
  const native = await driver.evaluate(() => !!document.fullscreenElement);
  await assertControls(driver);
  await driver.screenshot({ path: `${output}/driver-fullscreen.png` });

  await camera.evaluate(() => { globalThis.__stopScore = 0; });
  await driver.locator(".traffic-alert").waitFor({ state: "detached" });
  await camera.locator(".traffic-alert").waitFor({ state: "detached" });
  await driver.getByRole("button", { name: "Sair do ecrã inteiro", exact: true }).click();

  // Também verificar o fallback usado quando a API nativa está indisponível.
  await driver.evaluate(() => { Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true }); });
  await driver.getByRole("button", { name: "Ecrã inteiro", exact: true }).click();
  await driver.locator(".video-view.is-fullscreen").waitFor();
  assert.equal(await driver.evaluate(() => document.fullscreenElement), null);
  await camera.evaluate(() => { globalThis.__stopScore = 0.9; });
  await driver.locator(".traffic-alert").waitFor();
  await assertControls(driver);
  await driver.screenshot({ path: `${output}/driver-expanded.png` });

  // Uma falha do detetor limpa ambos os avisos e preserva o vídeo.
  await camera.evaluate(() => { globalThis.__stopFail = true; });
  await camera.getByText("Deteção STOP indisponível", { exact: true }).waitFor();
  await driver.locator(".traffic-alert").waitFor({ state: "detached" });
  await driver.getByText("Vídeo em direto", { exact: true }).waitFor();
  await camera.getByRole("button", { name: "Desativar câmara", exact: true }).click();
  assert.equal(await driver.locator(".traffic-alert").count(), 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: "passed", nativeFullscreen: native,
    verified: ["late-driver", "camera-driver-relay", "normal", "fullscreen", "expanded", "clear", "detector-failure", "video-preserved", "controls-accessible-no-stop"], output }));
  await context.close();

  // Smoke test com o MediaPipe e o modelo reais; câmara sintética sem sinal STOP.
  const realContext = await browser.newContext({ permissions: ["camera"] });
  const real = await realContext.newPage();
  const runtimeErrors = [];
  real.on("console", (message) => { if (message.type() === "error") runtimeErrors.push(message.text()); });
  await join(real, "stop-real-runtime", "Camera");
  await real.getByRole("button", { name: "Ativar câmara", exact: true }).click();
  try {
    await real.getByText("Deteção STOP ativa", { exact: true }).waitFor({ timeout: 45000 });
    await real.waitForTimeout(1200);
    assert.equal(await real.getByText("Deteção STOP indisponível", { exact: true }).count(), 0);
    console.log(JSON.stringify({ realRuntime: "passed", source: "fake-camera-without-stop", runtimeErrors }));
  } catch (error) {
    console.log(JSON.stringify({ realRuntime: "failed", runtimeErrors, page: await real.locator("body").innerText() }));
    throw error;
  }
  await realContext.close();
} finally {
  await browser.close();
}
