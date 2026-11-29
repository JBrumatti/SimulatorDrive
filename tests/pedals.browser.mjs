/** Browser integration against a simulated WebSocket; never connects to TDM. */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";

const { chromium } = await import(process.env.SMARTDRIVE_PLAYWRIGHT_MODULE || "playwright");
const origin = process.env.SMARTDRIVE_PEDALS_ORIGIN || "http://127.0.0.1:8878";
const output = "/tmp/smartdrive-pedals-ui";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.SMARTDRIVE_CHROME || "/usr/bin/google-chrome", headless: true });
const errors = [];

async function setup({ delayedArm = false, delayedSignal = false, rejectSignal = false, delayedHorn = false, missingSD = false, width = 844, height = 390, beta = 0, waitReady = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  const messages = [];
  let blockZero = false;
  let turnSignal = 'off', turnSignalRequested = 'off';
  let hornActive = false, hornRequested = false, hornError = null;
  let socket, currentArm, phase = "idle", wheels = [0, 0], stopReason = null, epoch = 0;
  const status = () => socket.send(JSON.stringify({
    type: "status", driverConnected: true, cameraConnected: false, cameraStreaming: false,
    pairId: null, captureId: null, stopAlert: null, armId: currentArm,
    robot: { mode: "thymio", left: wheels[0], right: wheels[1], phase, detail: "", stopReason, turnSignal, turnSignalRequested, hornActive, hornRequested, hornError },
  }));
  await page.routeWebSocket("**/api/ws/**", (route) => {
    socket = route;
    route.onMessage((text) => {
      const message = JSON.parse(text);
      messages.push(message);
      if (message.type === 'horn') {
        assert.equal(typeof message.active,'boolean');
        hornError = message.active && missingSD ? 'sd-missing' : null;
        hornRequested = message.active && !missingSD;
        hornActive = delayedHorn ? false : hornRequested;
        status();
      } else if (message.type === "turn-signal") {
        if (rejectSignal) {
          socket.send(JSON.stringify({type:'error',code:'invalid-message',recoverable:true,command:'turn-signal'}));
          return;
        }
        assert.ok(['off','left','right','both'].includes(message.side));
        turnSignalRequested = message.side;
        turnSignal = delayedSignal ? 'off' : message.side;
        status();
      } else if (message.type === "arm") {
        assert.equal(message.control, "pedals");
        currentArm = `mock-${++epoch}`;
        phase = "arming";
        stopReason = null;
        status();
      } else if (message.type === "drive") {
        assert.equal(message.armId, currentArm);
        if (phase === "arming") {
          assert.equal(message.throttle, 0);
          assert.equal(message.steering, 0);
          if (delayedArm) return;
          phase = "armed";
        }
        if (blockZero && message.throttle === 0) return;
        wheels = [Math.round(message.throttle * 100), Math.round(message.throttle * 100)];
        status();
      } else if (message.type === "stop") {
        hornActive = hornRequested = false;
        turnSignal = turnSignalRequested = 'off';
        currentArm = undefined;
        wheels = [0, 0];
        phase = "idle";
        stopReason = message.reason;
        status();
      }
    });
    status();
  });
  await page.addInitScript((beta) => {
    window.__sensor = { enabled: true, beta, gamma: -90, angle: 90 };
    Object.defineProperty(screen.orientation, "angle", { get: () => window.__sensor.angle });
    Object.defineProperty(screen.orientation, "type", { get: () => window.__sensor.angle === 0 ? "portrait-primary" : "landscape-primary" });
    setInterval(() => {
      if (!window.__sensor.enabled) return;
      const event = new Event("deviceorientation");
      Object.assign(event, { beta: window.__sensor.beta, gamma: window.__sensor.gamma });
      window.dispatchEvent(event);
    }, 35);
  }, beta);
  await page.goto(origin);
  await page.bringToFront();
  await page.getByLabel("Identificador da sessão", { exact: true }).fill("pedals-browser");
  await page.getByRole("radio", { name: "Driver", exact: true }).check();
  await page.getByRole("button", { name: "Entrar na sessão", exact: true }).click();
  await page.getByRole("button", { name: "Ativar direção", exact: true }).click();
  assert.equal(await page.getByRole("button", { name: "Armar marcha", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "STOP", exact: true }).count(), 0);
  assert.equal(await page.locator('.stop-bar, .has-stop').count(),0);
  const accelerator = page.getByRole("button", { name: "Acelerador", exact: true });
  const brake = page.getByRole("button", { name: "Travão / Ré", exact: true });
  const command = page.getByLabel("Comando de velocidade", { exact: true });
  const value = async () => parseInt(await command.innerText(), 10);
  if (waitReady) await page.waitForFunction(() => !document.querySelector('.pedal-accelerator').disabled, null, {timeout: 4000});
  assert.equal(messages.filter((m) => m.type === "arm").length, 0, "activation alone cannot request motion");
  async function armed() {
    await hold(accelerator);
    await page.getByText("Pedais ativos", { exact: true }).waitFor();
    await page.mouse.up();
    await awaitZero(page);
  }
  async function hold(locator) {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  }
  return { context, page, messages, accelerator, brake, command, value, armed, hold,
    confirmHorn: () => { hornActive = hornRequested; status(); },
    finishHorn: () => { hornActive = hornRequested = false; status(); },
    confirmSignal: () => { turnSignal = turnSignalRequested; status(); },
    sendSensors: (overrides = {}) => socket.send(JSON.stringify({ type: "sensors", reference: 5000,
      staleAfterMs: 1000, ageMs: 0, raw: [0,1350,2650,3950,5000,0,3949],
      percent: [0,27,53,79,100,0,78.98], ...overrides })),
    blockZero: () => { blockZero = true; },
    obstacleStop: () => { hornActive = hornRequested = false; turnSignal = turnSignalRequested = 'off'; currentArm = undefined; phase = "stopping"; stopReason = "obstacle-detected"; status(); },
    confirmObstacleStop: () => { phase = "idle"; wheels = [0,0]; status(); },
    confirmZero: () => { blockZero = false; wheels = [0,0]; status(); },
    drop: () => socket.close(), confirmArm: () => { phase = "armed"; status(); } };
}

async function awaitZero(page) {
  await page.waitForFunction(() => document.querySelector('.pedal-command').textContent.trim().startsWith('0%'));
  await page.waitForTimeout(80); // Allow the rounded percentage to reach exact zero and its acknowledgement.
}

async function assertAccessible(page, names) {
  assert.equal(await page.getByRole('button',{name:'STOP',exact:true}).count(),0);
  for (const name of names) {
    const button = page.getByRole("button", { name, exact: true });
    assert.ok(await button.isVisible(), name);
    assert.ok(await button.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2);
      return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth && element.contains(hit);
    }), `${name} accessible`);
  }
}

try {
  const sound = await setup({delayedHorn:true});
  const horn = sound.page.getByRole('button',{name:'Buzina',exact:true});
  await horn.click();
  await sound.page.getByText('A confirmar buzina…',{exact:true}).waitFor();
  assert.equal(await horn.getAttribute('data-playing'),'false');
  assert.equal(sound.messages.filter(m=>m.type==='arm').length,0);
  sound.confirmHorn();
  await sound.page.waitForFunction(()=>document.querySelector('.horn-button').dataset.playing==='true');
  await horn.click();
  await sound.page.waitForFunction(()=>document.querySelector('.horn-button').getAttribute('aria-pressed')==='false');
  await horn.click();
  await sound.page.getByText('A confirmar buzina…',{exact:true}).waitFor();
  sound.confirmHorn();
  await sound.page.getByRole('button',{name:'Ecrã inteiro',exact:true}).click();
  await sound.page.locator('.is-fullscreen').waitFor();
  await assertAccessible(sound.page,['Buzina','Pisca esquerdo','Pisca direito','Acelerador','Travão / Ré','Sair do ecrã inteiro']);
  await sound.page.screenshot({path:`${output}/horn-fullscreen.png`});
  await sound.page.getByRole('button',{name:'Sair do ecrã inteiro',exact:true}).click();
  await sound.page.evaluate(()=>Object.defineProperty(document,'fullscreenEnabled',{value:false,configurable:true}));
  await sound.page.getByRole('button',{name:'Ecrã inteiro',exact:true}).click();
  await sound.page.locator('.is-fullscreen').waitFor();
  await assertAccessible(sound.page,['Buzina','Acelerador','Travão / Ré','Sair do ecrã inteiro']);
  await sound.page.screenshot({path:`${output}/horn-expanded.png`});
  await sound.hold(sound.accelerator);
  await sound.page.waitForTimeout(250);
  const beforeEnd = await sound.value();
  sound.finishHorn();
  await sound.page.waitForTimeout(200);
  assert.ok(await sound.value() > beforeEnd,'ending sound does not reset the pedal');
  assert.equal(sound.messages.filter(m=>m.type==='arm').length,1);
  await sound.page.mouse.up();
  await horn.click();
  await sound.page.getByText('A confirmar buzina…',{exact:true}).waitFor();
  sound.confirmHorn();
  sound.obstacleStop();
  await sound.page.waitForFunction(()=>document.querySelector('.horn-button').getAttribute('aria-pressed')==='false');
  assert.equal(await sound.value(),0);
  await sound.context.close();

  const noCard = await setup({missingSD:true});
  await noCard.page.getByRole('button',{name:'Buzina',exact:true}).click();
  await noCard.page.getByText('Cartão microSD não detetado. Insere-o com o Thymio desligado.',{exact:true}).waitFor();
  assert.equal(await noCard.accelerator.isEnabled(),true);
  assert.equal(noCard.messages.filter(m=>m.type==='arm').length,0);
  await noCard.context.close();

  // Indicator buttons blink after confirmation; sensors show only telemetry.
  const blinkers = await setup({delayedSignal:true});
  const blinkerPage = blinkers.page;
  const leftSignal = blinkerPage.getByRole('button',{name:'Pisca esquerdo',exact:true});
  const rightSignal = blinkerPage.getByRole('button',{name:'Pisca direito',exact:true});
  const activeSignals = blinkerPage.locator('.turn-signal-controls [data-blinking="true"]');
  const zeroSensors = () => blinkers.sendSensors({raw:Array(7).fill(0),percent:Array(7).fill(0)});
  const levels = () => blinkerPage.locator('[data-sensor]').evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.level)));
  const iconSizes = await blinkerPage.locator('.turn-signal-icon').evaluateAll(nodes=>nodes.map(n=>{
    const svg=n.getBoundingClientRect(), path=n.querySelector('path').getBoundingClientRect();
    return [svg.width,svg.height,path.width,path.height,getComputedStyle(n).strokeWidth];
  }));
  assert.deepEqual(iconSizes[0],iconSizes[1], 'both arrows have identical visible dimensions');
  zeroSensors();
  await blinkerPage.waitForFunction(()=>document.querySelector('.proximity-panel').dataset.fresh==='true');
  await leftSignal.click();
  await blinkerPage.getByText('A confirmar pisca…',{exact:true}).waitFor();
  assert.equal(await activeSignals.count(),0);
  assert.equal(blinkers.messages.filter(m=>m.type==='arm').length,0);
  blinkers.confirmSignal();
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca esquerdo"]').dataset.blinking==='true');
  assert.deepEqual(await levels(),Array(7).fill(0));
  const firstFill=await leftSignal.evaluate(el=>getComputedStyle(el).backgroundColor);
  await blinkerPage.waitForTimeout(520);
  assert.notEqual(await leftSignal.evaluate(el=>getComputedStyle(el).backgroundColor), firstFill);
  assert.equal(await blinkerPage.locator('.turn-signal-controls').evaluate(el=>getComputedStyle(el).getPropertyValue('--turn-signal-color').trim()),'#ffbf00');
  assert.deepEqual(await levels(),Array(7).fill(0), 'blinker cannot activate proximity segments');
  await rightSignal.click();
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca direito"]').getAttribute('aria-pressed')==='true');
  blinkers.confirmSignal();
  await blinkerPage.waitForFunction(()=>document.querySelectorAll('.turn-signal-controls [data-blinking="true"]').length===2);
  assert.equal(await leftSignal.getAttribute('aria-pressed'),'true');
  assert.equal(await rightSignal.getAttribute('aria-pressed'),'true');
  zeroSensors();
  assert.deepEqual(await levels(),Array(7).fill(0));
  assert.ok(await blinkerPage.locator('.sensor-segment, .thymio-outline').evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).animationName==='none')));
  blinkers.sendSensors();
  await blinkerPage.waitForFunction(()=>document.querySelector('[data-sensor="4"]').dataset.level==='3');
  assert.deepEqual(await levels(),[0,1,2,3,3,0,2], 'real readings still update with both indicators on');
  await leftSignal.click();
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca esquerdo"]').getAttribute('aria-pressed')==='false');
  blinkers.confirmSignal();
  await blinkerPage.waitForFunction(()=>document.querySelectorAll('.turn-signal-controls [data-blinking="true"]').length===1);
  assert.equal(await rightSignal.getAttribute('data-blinking'),'true');
  await rightSignal.click();
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca direito"]').getAttribute('aria-pressed')==='false');
  blinkers.confirmSignal();
  await blinkerPage.waitForFunction(()=>document.querySelectorAll('.turn-signal-controls [data-blinking="true"]').length===0);
  assert.equal(await rightSignal.getAttribute('aria-pressed'),'false');
  await leftSignal.click();
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca esquerdo"]').getAttribute('aria-pressed')==='true');
  blinkers.confirmSignal();
  await rightSignal.click();
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca direito"]').getAttribute('aria-pressed')==='true');
  blinkers.confirmSignal();
  await blinkerPage.waitForFunction(()=>document.querySelectorAll('.turn-signal-controls [data-blinking="true"]').length===2);
  zeroSensors();
  await blinkerPage.waitForFunction(()=>document.querySelector('[data-sensor="4"]').dataset.level==='0');
  await blinkerPage.getByRole('button',{name:'Ecrã inteiro',exact:true}).click();
  await blinkerPage.locator('.is-fullscreen').waitFor();
  await assertAccessible(blinkerPage,['Pisca esquerdo','Pisca direito','Acelerador','Travão / Ré','Sair do ecrã inteiro']);
  zeroSensors();
  await blinkerPage.screenshot({path:`${output}/blinkers-fullscreen.png`});
  await blinkerPage.getByRole('button',{name:'Sair do ecrã inteiro',exact:true}).click();
  await blinkerPage.evaluate(()=>Object.defineProperty(document,'fullscreenEnabled',{value:false,configurable:true}));
  await blinkerPage.getByRole('button',{name:'Ecrã inteiro',exact:true}).click();
  await blinkerPage.locator('.is-fullscreen').waitFor();
  await assertAccessible(blinkerPage,['Pisca esquerdo','Pisca direito','Acelerador','Travão / Ré','Sair do ecrã inteiro']);
  await blinkerPage.screenshot({path:`${output}/blinkers-expanded.png`});
  await blinkers.hold(blinkers.accelerator);
  await blinkerPage.waitForTimeout(250);
  const beforeSignal=await blinkers.value();
  await rightSignal.dispatchEvent('click');
  await blinkerPage.waitForFunction(()=>document.querySelector('[aria-label="Pisca direito"]').getAttribute('aria-pressed')==='false');
  blinkers.confirmSignal();
  await blinkerPage.waitForTimeout(200);
  assert.ok(await blinkers.value() > beforeSignal, 'indicator status does not cancel the pedal');
  assert.equal(blinkers.messages.filter(m=>m.type==='arm').length,1);
  await blinkerPage.mouse.up();
  blinkers.obstacleStop();
  await blinkerPage.waitForFunction(()=>document.querySelectorAll('.turn-signal-controls [data-blinking="true"]').length===0);
  assert.equal(await blinkers.value(),0);
  await blinkers.context.close();

  const refusedSignal=await setup({rejectSignal:true});
  await refusedSignal.page.getByRole('button',{name:'Pisca esquerdo',exact:true}).click();
  await refusedSignal.page.getByText('Pisca indisponível. O robô está ocupado ou a parar.',{exact:true}).waitFor();
  assert.equal(await refusedSignal.page.locator('.turn-signal-controls [data-blinking="true"]').count(),0);
  assert.equal(await refusedSignal.accelerator.isEnabled(),true);
  await refusedSignal.context.close();

  // Real UI, simulated telemetry: seven sensors, exact thirds and stale readings.
  const sensors = await setup();
  const panel = sensors.page.locator('.proximity-panel');
  assert.equal(await panel.getAttribute('data-fresh'), 'false');
  assert.equal(await panel.locator('[data-sensor]').count(), 7);
  assert.equal(await panel.locator('.sensor-segment').count(), 21);
  assert.equal(await panel.locator('figcaption, .proximity-legend').count(), 0);
  sensors.sendSensors();
  await sensors.page.waitForFunction(() => document.querySelector('.proximity-panel').dataset.fresh === 'true');
  assert.deepEqual(await panel.locator('[data-sensor]').evaluateAll(nodes => nodes.map(n => Number(n.dataset.level))), [0,1,2,3,3,0,2]);
  assert.deepEqual(await panel.locator('[data-sensor]').evaluateAll(nodes => nodes.map(n => n.querySelectorAll('[data-filled="true"]').length)), [0,1,2,3,3,0,2]);
  assert.equal(sensors.messages.filter(m => m.type === 'arm').length, 0);
  await sensors.page.screenshot({path:`${output}/proximity-landscape.png`});
  sensors.sendSensors({ageMs:1200});
  await sensors.page.waitForFunction(() => document.querySelector('.proximity-panel').dataset.fresh === 'false');
  assert.ok((await panel.locator('[data-sensor]').evaluateAll(nodes => nodes.map(n => n.dataset.level))).every(level => level === 'unknown'));
  sensors.sendSensors();
  await sensors.page.waitForFunction(() => document.querySelector('.proximity-panel').dataset.fresh === 'true');
  await sensors.page.waitForTimeout(1250);
  assert.equal(await panel.getAttribute('data-fresh'), 'false');
  await sensors.context.close();

  // Server-side obstacle stop clears the held pedal; only a new gesture restarts.
  const obstacle = await setup();
  await obstacle.hold(obstacle.accelerator);
  await obstacle.page.waitForFunction(() => document.querySelector('.pedal-command').textContent.trim().startsWith('100%'));
  obstacle.sendSensors();
  obstacle.obstacleStop();
  await obstacle.page.getByText('Obstáculo detetado!!!!', {exact:true}).waitFor();
  await awaitZero(obstacle.page);
  assert.equal(await obstacle.page.getByText('Paragem automática', {exact:true}).count(), 1);
  const obstacleMark=obstacle.messages.length;
  await obstacle.page.waitForTimeout(200);
  obstacle.confirmObstacleStop();
  await obstacle.page.waitForTimeout(250);
  assert.equal(await obstacle.value(), 0);
  assert.equal(obstacle.messages.filter(m => m.type === 'arm').length, 1);
  assert.ok(obstacle.messages.slice(obstacleMark).every(m => m.type !== 'drive' || m.throttle === 0));
  await obstacle.page.mouse.up();
  await obstacle.page.locator('.video-view').screenshot({path:`${output}/obstacle-normal.png`});
  await obstacle.page.getByRole('button', {name:'Ecrã inteiro',exact:true}).click();
  await obstacle.page.locator('.is-fullscreen').waitFor();
  await assertAccessible(obstacle.page, ['Acelerador','Travão / Ré','Sair do ecrã inteiro']);
  await obstacle.page.screenshot({path:`${output}/obstacle-fullscreen.png`});
  await obstacle.page.getByRole('button', {name:'Sair do ecrã inteiro',exact:true}).click();
  await obstacle.page.evaluate(() => Object.defineProperty(document, 'fullscreenEnabled', {value:false,configurable:true}));
  await obstacle.page.getByRole('button', {name:'Ecrã inteiro',exact:true}).click();
  await obstacle.page.locator('.is-fullscreen').waitFor();
  await assertAccessible(obstacle.page, ['Acelerador','Travão / Ré','Sair do ecrã inteiro']);
  await obstacle.page.screenshot({path:`${output}/obstacle-expanded.png`});
  await obstacle.hold(obstacle.accelerator);
  await obstacle.page.waitForTimeout(250);
  assert.ok(await obstacle.value() > 0);
  assert.equal(obstacle.messages.filter(m => m.type === 'arm').length, 2);
  assert.equal(await obstacle.page.locator('.obstacle-alert').count(), 0);
  await obstacle.page.mouse.up();
  await obstacle.context.close();

  // Starting with an already-turned wheel never requires a centre gesture.
  const turning = await setup({ beta: 35, delayedArm: true });
  assert.equal(await turning.accelerator.isDisabled(), false);
  assert.equal(await turning.page.getByText("Centro validado", {exact:true}).count(), 0);
  assert.equal(turning.messages.some((m) => m.type === "arm"), false);
  await turning.hold(turning.accelerator);
  await turning.page.waitForTimeout(160);
  assert.ok(turning.messages.some((m) => m.type === "arm"));
  assert.ok(turning.messages.filter((m) => m.type === "drive").every((m) => m.throttle === 0 && m.steering === 0));
  await turning.page.evaluate(() => { window.__sensor.beta = 70; });
  await turning.page.waitForTimeout(120);
  assert.equal(turning.messages.filter((m) => m.type === "stop").length, 0);
  turning.confirmArm();
  await turning.page.waitForTimeout(250);
  assert.ok(await turning.value() > 0);
  assert.ok(turning.messages.some((m) => m.type === "drive" && m.throttle > 0 && m.steering === 1));
  await turning.page.mouse.up();
  await awaitZero(turning.page);
  assert.equal(await turning.accelerator.isDisabled(), false);
  assert.equal(await turning.value(), 0);
  const restart = turning.messages.length;
  await turning.hold(turning.accelerator);
  await turning.page.waitForTimeout(250);
  assert.ok(turning.messages.slice(restart).some((m) => m.type === "drive" && m.throttle > 0 && m.steering === 1));
  await turning.page.mouse.up();
  await turning.context.close();

  const leftStart = await setup({ beta:-70 });
  await leftStart.hold(leftStart.brake);
  await leftStart.page.waitForTimeout(250);
  assert.ok(leftStart.messages.some((m) => m.type === "drive" && m.throttle < 0 && m.steering === -1));
  await leftStart.page.mouse.up();
  await leftStart.context.close();

  const pause = await setup();
  await pause.armed();
  await pause.hold(pause.accelerator);
  await pause.page.waitForTimeout(150);
  await pause.page.evaluate(() => { window.__sensor.enabled = false; });
  await pause.page.waitForTimeout(300);
  assert.equal(pause.messages.filter((m) => m.type === "stop").length, 0);
  assert.ok(await pause.value() > 0);
  await pause.page.evaluate(() => { window.__sensor.enabled = true; });
  await pause.page.mouse.up();
  await pause.context.close();

  const h = await setup();
  const { page, accelerator, brake, messages } = h;
  await h.armed();
  await page.evaluate(() => { window.__sensor.gamma = -30; });
  await page.waitForTimeout(160);
  assert.equal(await h.value(), 0, "pitch alone cannot accelerate");
  await h.hold(accelerator);
  for (let sample=0; sample<5; sample++) {
    h.sendSensors();
    await page.waitForTimeout(180);
  }
  assert.ok(await h.value() >= 25 && await h.value() <= 40, "progressive acceleration");
  assert.equal(await page.getByRole("button", { name: "Ré", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Frente", exact: true }).count(), 0);
  await page.mouse.move(5, 5);
  await page.mouse.up(); // Release outside, with pointer capture.
  const released = await h.value();
  await page.waitForTimeout(250);
  assert.ok(await h.value() < released, "release coasts down");
  await awaitZero(page);
  await brake.focus();
  await page.keyboard.down(" ");
  await page.keyboard.down(" "); // Repeat does not stack acceleration.
  await page.waitForTimeout(400);
  assert.ok(messages.some((m) => m.type === "drive" && m.throttle < 0));
  await page.keyboard.up(" ");

  // Accelerator during reverse motion only brakes, even if held after reaching zero.
  let since = messages.length;
  await h.hold(accelerator);
  await page.waitForTimeout(500);
  assert.equal(await h.value(), 0);
  assert.ok(messages.slice(since).filter((m) => m.type === "drive").every((m) => m.throttle <= 0));
  await page.mouse.up();
  await awaitZero(page);
  await h.hold(accelerator);
  await page.waitForTimeout(500);
  assert.ok(await h.value() > 0);
  await page.mouse.up();

  // Brake while travelling forward cannot reverse in the same held gesture.
  since = messages.length;
  await h.hold(brake);
  await page.waitForTimeout(500);
  assert.equal(await h.value(), 0);
  assert.ok(messages.slice(since).filter((m) => m.type === "drive").every((m) => m.throttle >= 0));
  await page.mouse.up();
  await awaitZero(page);
  await h.hold(brake);
  await page.waitForTimeout(300);
  assert.ok(messages.slice(since).some((m) => m.type === "drive" && m.throttle < 0));
  await page.mouse.up();
  await awaitZero(page);

  // Keyboard holds accelerator while a pointer presses brake (two inputs).
  await accelerator.focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(600);
  await h.hold(brake);
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.keyboard.up("Enter");
  await awaitZero(page);
  await h.hold(accelerator);
  await page.waitForTimeout(250);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await awaitZero(page);
  assert.equal(await h.value(), 0, "input loss clears command immediately");
  await page.mouse.up();
  assert.ok(messages.some((m) => m.type === "stop" && m.inputCause === "focus-lost"));
  await page.waitForFunction(()=>!document.querySelector('.pedal-accelerator').disabled);
  await h.armed();
  await page.waitForTimeout(160);
  assert.equal(await h.value(), 0, "rearming does not restore the old pedal");

  // Real touch contacts: both pedals held, brake released before accelerator.
  const cdp = await page.context().newCDPSession(page);
  const a = await accelerator.boundingBox(), b = await brake.boundingBox();
  const pa = { x: a.x+a.width/2, y: a.y+a.height/2, id: 1 };
  const pb = { x: b.x+b.width/2, y: b.y+b.height/2, id: 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pa] });
  await page.waitForTimeout(500);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pa, pb] });
  await page.waitForTimeout(300);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [pa] });
  await page.waitForTimeout(200);
  assert.equal(await h.value(), 0, "brake priority persists until a new accelerator gesture");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

  // Pointer cancellation and lost capture clear a held accelerator.
  for (const event of ["pointercancel", "lostpointercapture"]) {
    await accelerator.evaluate((element) => element.addEventListener("pointerdown", (event) => { window.__pointerId = event.pointerId; }, { once: true }));
    await h.hold(accelerator);
    await page.waitForTimeout(200);
    await accelerator.evaluate((element, type) => {
      if (type === "lostpointercapture") element.releasePointerCapture(window.__pointerId);
      else element.dispatchEvent(new PointerEvent(type, { pointerId: window.__pointerId, bubbles: true }));
    }, event);
    await page.mouse.up();
    await awaitZero(page);
    assert.equal(await accelerator.getAttribute("aria-pressed"), "false");
  }

  await page.getByRole("button", { name: "Ecrã inteiro", exact: true }).click();
  await page.locator(".is-fullscreen").waitFor();
  await assertAccessible(page, ["Acelerador", "Travão / Ré", "Sair do ecrã inteiro"]);
  h.sendSensors();
  await page.waitForFunction(() => document.querySelector('.proximity-panel').dataset.fresh === 'true');
  await page.screenshot({ path: `${output}/driver-fullscreen.png` });
  await page.getByRole("button", { name: "Sair do ecrã inteiro", exact: true }).click();
  await page.evaluate(() => Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true }));
  await page.getByRole("button", { name: "Ecrã inteiro", exact: true }).click();
  await page.locator(".is-fullscreen").waitFor();
  await assertAccessible(page, ["Acelerador", "Travão / Ré", "Sair do ecrã inteiro"]);
  h.sendSensors();
  await page.waitForFunction(() => document.querySelector('.proximity-panel').dataset.fresh === 'true');
  await page.screenshot({ path: `${output}/driver-expanded.png` });
  await page.getByRole("button", { name: "Sair do ecrã inteiro", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${output}/driver-portrait.png` });
  await h.context.close();

  // Releasing before confirmation must never produce delayed acceleration.
  const delayed = await setup({ delayedArm: true });
  await delayed.hold(delayed.accelerator);
  await delayed.page.waitForTimeout(200);
  assert.equal(await delayed.value(), 0);
  assert.ok(delayed.messages.some((m) => m.type === "arm"));
  await delayed.page.mouse.up();
  delayed.confirmArm();
  await delayed.page.waitForTimeout(200);
  assert.equal(await delayed.value(), 0, "released gesture cannot start after delayed confirmation");
  assert.ok(delayed.messages.filter((m) => m.type === "drive").every((m) => m.throttle === 0));
  await delayed.context.close();

  // A held first gesture starts only after confirmation; no retroactive ramp.
  const held = await setup({ delayedArm: true });
  await held.hold(held.accelerator);
  await held.page.waitForTimeout(350);
  assert.equal(await held.value(), 0);
  held.confirmArm();
  await held.page.waitForTimeout(150);
  assert.ok(await held.value() > 0 && await held.value() < 12);
  await held.page.mouse.up();
  await held.context.close();

  // Brake while waiting cancels the start and remains effective after confirmation.
  const braking = await setup({ delayedArm: true });
  await braking.hold(braking.accelerator);
  await braking.page.waitForTimeout(100);
  await braking.brake.focus();
  await braking.page.keyboard.down(" ");
  braking.confirmArm();
  await braking.page.waitForTimeout(180);
  assert.equal(await braking.value(), 0);
  await braking.page.mouse.up();
  await braking.page.keyboard.up(" ");
  await braking.context.close();

  // Both contacts while authorizing reverse cancel its initiating gesture.
  const brakeFirst = await setup({ delayedArm: true });
  const contacts = await brakeFirst.page.context().newCDPSession(brakeFirst.page);
  const rb = await brakeFirst.brake.boundingBox();
  const ra = await brakeFirst.accelerator.boundingBox();
  const touchBrake = {x:rb.x+rb.width/2,y:rb.y+rb.height/2,id:1};
  const touchGas = {x:ra.x+ra.width/2,y:ra.y+ra.height/2,id:2};
  await contacts.send("Input.dispatchTouchEvent", { type:"touchStart", touchPoints:[touchBrake] });
  await contacts.send("Input.dispatchTouchEvent", { type:"touchStart", touchPoints:[touchBrake,touchGas] });
  await brakeFirst.page.waitForTimeout(160);
  assert.equal(brakeFirst.messages.filter((m) => m.type === "arm").length, 1);
  brakeFirst.confirmArm();
  await brakeFirst.page.waitForTimeout(160);
  assert.equal(await brakeFirst.value(), 0);
  assert.ok(brakeFirst.messages.filter((m) => m.type === "drive").every((m) => m.throttle === 0));
  await contacts.send("Input.dispatchTouchEvent", { type:"touchEnd", touchPoints:[] });
  await brakeFirst.context.close();

  // Reverse can be the first gesture, but release before authorization cancels it.
  for (const keepHeld of [false, true]) {
    const reverse = await setup({delayedArm:true});
    await reverse.hold(reverse.brake);
    await reverse.page.waitForTimeout(120);
    assert.equal(await reverse.value(), 0);
    if (!keepHeld) await reverse.page.mouse.up();
    reverse.confirmArm();
    await reverse.page.waitForTimeout(180);
    const drives = reverse.messages.filter((m) => m.type === "drive");
    if (keepHeld) assert.ok(drives.some((m) => m.throttle < 0));
    else assert.ok(drives.every((m) => m.throttle === 0));
    await reverse.page.mouse.up();
    await reverse.context.close();
  }

  // A zero ramp with old nonzero wheel acknowledgements cannot start reverse.
  const lag = await setup();
  await lag.armed();
  await lag.hold(lag.accelerator);
  await lag.page.waitForTimeout(400);
  lag.blockZero();
  await lag.page.mouse.up();
  await awaitZero(lag.page);
  const mark = lag.messages.length;
  await lag.hold(lag.brake);
  await lag.page.waitForTimeout(180);
  assert.equal(await lag.value(), 0);
  lag.confirmZero();
  await lag.page.waitForTimeout(180);
  assert.equal(await lag.value(), 0, "late zero cannot turn a braking gesture into reverse");
  assert.ok(lag.messages.slice(mark).filter((m) => m.type === "drive").every((m) => m.throttle === 0));
  await lag.page.mouse.up();
  await lag.hold(lag.brake);
  await lag.page.waitForTimeout(200);
  assert.ok(lag.messages.slice(mark).some((m) => m.type === "drive" && m.throttle < 0));
  await lag.page.mouse.up();
  await lag.context.close();

  // Cancellation and capture loss before confirmation cannot leave a start queued.
  for (const type of ["pointercancel", "lostpointercapture"]) {
    const cancelled = await setup({ delayedArm:true });
    await cancelled.accelerator.evaluate((element) => element.addEventListener("pointerdown", (event) => { window.__pointerId=event.pointerId; }, {once:true}));
    await cancelled.hold(cancelled.accelerator);
    await cancelled.page.waitForTimeout(100);
    await cancelled.accelerator.evaluate((element, type) => {
      if (type === "lostpointercapture") element.releasePointerCapture(window.__pointerId);
      else element.dispatchEvent(new PointerEvent(type, {pointerId:window.__pointerId,bubbles:true}));
    }, type);
    // Chrome delivers lostpointercapture on the next pointer update.
    await cancelled.page.mouse.move(5, 5);
    await cancelled.page.waitForFunction(() => document.querySelector('.pedal-accelerator').getAttribute('aria-pressed') === 'false');
    cancelled.confirmArm();
    await cancelled.page.waitForTimeout(180);
    assert.equal(await cancelled.value(), 0);
    assert.ok(cancelled.messages.filter((m) => m.type === "drive").every((m) => m.throttle === 0), JSON.stringify({type,messages:cancelled.messages}));
    await cancelled.page.mouse.up();
    await cancelled.context.close();
  }

  // Input loss during the pending confirmation clears the initiating gesture.
  const stopped = await setup({ delayedArm: true });
  await stopped.hold(stopped.accelerator);
  await stopped.page.waitForTimeout(120);
  await stopped.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  stopped.confirmArm();
  await stopped.page.waitForTimeout(180);
  assert.equal(await stopped.value(), 0);
  assert.ok(stopped.messages.filter((m) => m.type === "drive").every((m) => m.throttle === 0));
  await stopped.page.mouse.up();
  await stopped.context.close();

  // Each input failure must clear the command and require a fresh arm.
  for (const cause of ["reading-expired", "orientation-changed", "focus-lost", "page-hidden", "disconnected"]) {
    const t = await setup();
    await t.armed();
    await t.hold(t.accelerator);
    await t.page.waitForTimeout(180);
    if (cause === "reading-expired") await t.page.evaluate(() => { window.__sensor.enabled = false; });
    if (cause === "orientation-changed") await t.page.evaluate(() => {
      window.__sensor.angle = 0; window.dispatchEvent(new Event("orientationchange"));
    });
    if (cause === "focus-lost") await t.page.evaluate(() => window.dispatchEvent(new Event("blur")));
    if (cause === "page-hidden") await t.page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    if (cause === "disconnected") {
      t.drop();
      await t.page.getByText("A ligação ao servidor foi interrompida.", { exact: true }).waitFor();
    } else {
      // Focus can return immediately in this synthetic event. The stable
      // requirement is confirmed stop/no automatic restart, not a transient disabled button.
      for (let attempt=0; attempt<100 && !t.messages.some((m) => m.type === "stop" && m.inputCause === cause); attempt++) {
        await t.page.waitForTimeout(10);
      }
      const stopIndex = t.messages.findIndex((m) => m.type === "stop" && m.inputCause === cause);
      assert.ok(stopIndex >= 0, cause);
      if (cause === "reading-expired") {
        assert.equal(await t.page.getByText("As leituras da direção foram interrompidas.", {exact:false}).count(), 0);
      } else await t.page.getByRole("alert").waitFor();
      await t.page.waitForTimeout(180);
      assert.equal(await t.value(), 0, cause);
      assert.ok(t.messages.slice(stopIndex+1).filter((m) => m.type === "drive").every((m) => m.throttle === 0), cause);
    }
    await t.context.close();
  }
  assert.deepEqual(errors, []);
  const drives = messages.filter((m) => m.type === "drive");
  const sessions = Map.groupBy(drives, (m) => m.armId);
  for (const commands of sessions.values()) {
    assert.equal(commands[0].seq, 0);
    assert.equal(commands[0].throttle, 0);
    for (let i=1; i<commands.length; i++) assert.equal(commands[i].seq, commands[i-1].seq+1);
  }
  console.log(JSON.stringify({ result: "passed", checked: ["start-with-turned-wheel", "restart-with-turned-wheel", "reverse-with-turned-wheel", "full-steering-at-70", "turn-while-authorizing", "short-sensor-pause", "pitch", "ramp", "release-outside", "reverse", "no-selector", "brake-before-reverse", "new-gesture-to-reverse", "zero-ack-required", "reverse-auto-start", "keyboard", "brake-priority", "multi-touch", "cancel", "capture-loss", "automatic-stop", "no-stop-button", "hazards", "automatic-start", "delayed-release", "delayed-hold", "brake-during-start", "stop-during-start", "input-loss", "disconnect", "sequence", "fullscreen", "expanded"], output }));
} finally {
  await browser.close();
}
