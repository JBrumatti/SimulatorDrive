import { createPreview } from "./preview.js";

const element = (id) => document.getElementById(id);
const setText = (node, value) => {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
};
const time = new Intl.DateTimeFormat("pt-PT", { timeStyle: "medium" });
const dateTime = new Intl.DateTimeFormat("pt-PT", { dateStyle: "short", timeStyle: "medium" });
const timeOf = (value) => value == null ? "—" : time.format(value);

const DRIVE_PHASES = {
  idle: "Desarmado",
  arming: "A armar",
  armed: "Marcha armada",
  stopping: "A parar",
  unavailable: "Indisponível",
  unconfirmed: "Paragem sem confirmação",
};
const VIDEO_STATES = {
  playing: ["Vídeo em direto", "active"],
  stalled: ["Sem novos fotogramas", "error"],
  blocked: ["Reprodução bloqueada no Driver", "error"],
  failed: ["Falha na ligação de vídeo", "error"],
};
const STOP_REASONS = {
  operator: "STOP acionado pelo Driver",
  "input-unavailable": "Inclinação indisponível",
  "watchdog-timeout": "Prazo de comando expirado",
  "driver-disconnected": "Driver desligado",
  "thymio-link-lost": "Ligação ao Thymio perdida",
  "sequence-limit": "Limite da sequência atingido",
  "server-shutdown": "Servidor encerrado",
};

let followsLog = true;
const sessionCards = new Map();
let selectedId = null;
let wantsPreview = false;
let requestedCapture = null;
let previewState = "closed";
let panelReady = false;

function signal(node, label, tone = "idle") {
  setText(node, label);
  node.dataset.tone = tone;
}

function stopReason(reason) {
  return reason ? STOP_REASONS[reason] ?? reason : "—";
}

function updateSession(card, session) {
  const field = (name) => card.querySelector(`[data-field="${name}"]`);

  setText(field("id"), session.id);
  const select = field("select");
  const selected = session.id === selectedId;
  setText(select, selected ? "Selecionada" : "Selecionar");
  select.setAttribute("aria-pressed", String(selected));
  select.setAttribute("aria-label", `Selecionar sessão ${session.id}`);
  signal(field("drive"), DRIVE_PHASES[session.drivePhase], session.drivePhase === "armed" ? "active" : "idle");
  signal(field("driver"), session.driverConnected ? "Ligado" : "Desligado", session.driverConnected ? "active" : "idle");
  signal(field("camera"), session.cameraConnected ? "Ligada" : "Desligada", session.cameraConnected ? "active" : "idle");

  if (!session.cameraConnected) {
    signal(field("video"), "Camera desligada");
  } else if (!session.cameraStreaming) {
    signal(field("video"), "Captura desativada");
  } else if (!session.driverConnected) {
    signal(field("video"), "Captura ativa · à espera do Driver");
  } else {
    signal(field("video"), ...(VIDEO_STATES[session.video] ?? ["Captura ativa · a aguardar vídeo"]));
  }

  const { motion, robot } = session;
  if (motion) {
    const unit = motion.received === 1 ? "amostra" : "amostras";
    setText(field("motion"), `${motion.received} ${unit} · ${timeOf(motion.at)}`);
    const { alpha, beta, gamma } = motion.rotationRate;
    const rate = (value) => value == null ? "—" : value.toFixed(1);
    setText(field("rotation"), `α ${rate(alpha)} · β ${rate(beta)} · γ ${rate(gamma)} °/s`);
    field("rotation").hidden = false;
  } else {
    setText(field("motion"), "Sem amostras");
    field("rotation").hidden = true;
  }
  setText(field("lastDrive"), timeOf(session.lastDriveAt));

  const simulated = robot.mode === "simulated";
  field("wheelsGroup").hidden = field("stopGroup").hidden = !simulated;
  if (simulated) {
    setText(field("wheels"), `${robot.left.toFixed(2)} / ${robot.right.toFixed(2)}`);
    setText(field("stop"), stopReason(robot.stopReason));
  }
}

function renderSessions(ordered) {
  const list = element("sessions");
  const view = element("preview");
  if (selectedId === null && ordered.length) selectedId = ordered[0].id;
  for (const [id, card] of sessionCards) {
    if (!sessions.has(id)) {
      card.remove();
      sessionCards.delete(id);
    }
  }
  let next = list.firstElementChild;
  for (const session of ordered) {
    let card = sessionCards.get(session.id);
    if (!card) {
      card = element("session-template").content.firstElementChild.cloneNode(true);
      card.querySelector('[data-field="select"]').addEventListener("click", () => selectSession(session.id));
      sessionCards.set(session.id, card);
    }
    updateSession(card, session);
    if (card !== next) list.insertBefore(card, next);
    next = card.nextElementSibling;
  }
  const empty = element("sessions-empty");
  empty.hidden = ordered.length > 0;
  setText(empty, "Nenhuma sessão ativa. Entra como Driver ou Camera para acompanhar a ligação.");
  const owner = sessionCards.get(selectedId) ?? element("preview-home");
  if (view.parentElement !== owner) owner.append(view);
  view.hidden = selectedId === null;
  const title = sessions.has(selectedId) ? "Pré-visualização no PC" : `Sessão ${selectedId}`;
  setText(element("preview-title"), title);
  reconcilePreview();
}

function renderRobot(robot) {
  element("physical-details").hidden = robot == null;
  if (!robot) {
    signal(element("thymio-link"), "Em simulação");
    return;
  }

  const link = element("thymio-link");
  if (robot.phase === "unavailable") {
    signal(link, "Indisponível", "error");
  } else if (robot.phase === "unconfirmed") {
    signal(link, "Paragem sem confirmação", "error");
  } else {
    signal(link, `Ligado · ${DRIVE_PHASES[robot.phase]}`, "active");
  }
  setText(element("thymio-detail"), robot.detail);
  setText(element("thymio-left"), robot.left ?? "—");
  setText(element("thymio-right"), robot.right ?? "—");
  setText(element("thymio-stop"), stopReason(robot.stopReason));
}

const sessions = new Map();
let currentLog = null;
let retryMs = 500;
let activeSocket = null;

const PREVIEW_LABELS = {
  connecting: ["A ligar vídeo"],
  playing: ["Vídeo em direto", "active"],
  blocked: ["Reprodução em pausa"],
  busy: ["A câmara já está aberta noutra aba", "error"],
  failed: ["Falha no vídeo", "error"],
  disconnected: ["Ligação ao painel interrompida", "error"],
  "camera-offline": ["Camera desligada"],
  "capture-off": ["Captura desativada"],
  "capture-on": ["Captura ativa"],
};

const preview = createPreview({
  video: element("preview-video"),
  send(message) {
    if (!panelReady || activeSocket?.readyState !== WebSocket.OPEN) return false;
    activeSocket.send(JSON.stringify(message));
    return true;
  },
  onChange(status) {
    previewState = status;
    renderPreviewStatus();
  },
});

function renderPreviewStatus() {
  const session = sessions.get(selectedId);
  let status = previewState;
  if (!panelReady) status = "disconnected";
  else if (!session?.cameraConnected) status = "camera-offline";
  else if (!session.cameraStreaming || status === "camera-unavailable") status = "capture-off";
  else if (!wantsPreview || status === "closed") status = "capture-on";

  signal(element("preview-status"), ...PREVIEW_LABELS[status]);
  element("preview-open").hidden = wantsPreview;
  element("preview-close").hidden = !wantsPreview;
  element("preview-play").hidden = status !== "blocked";
  element("preview-retry").hidden = !wantsPreview || (status !== "failed" && status !== "busy");
}

function reconcilePreview() {
  const capture = wantsPreview && panelReady ? sessions.get(selectedId)?.captureId ?? null : null;
  if (capture !== requestedCapture) {
    requestedCapture = capture;
    if (capture === null) preview.close();
    else preview.open(selectedId);
  }
  renderPreviewStatus();
}

function selectSession(id) {
  if (selectedId === id) return;
  wantsPreview = false;
  reconcilePreview();
  selectedId = id;
  renderSessions(orderedSessions());
}

function orderedSessions() {
  return [...sessions.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

element("preview-open").addEventListener("click", () => {
  wantsPreview = true;
  reconcilePreview();
  element("preview-close").focus();
});
element("preview-close").addEventListener("click", () => {
  wantsPreview = false;
  reconcilePreview();
  element("preview-open").focus();
});
element("preview-retry").addEventListener("click", () => {
  requestedCapture = null;
  reconcilePreview();
  element("preview-close").focus();
});
element("preview-play").addEventListener("click", () => {
  preview.play();
  element("preview-close").focus();
});

function updateSummary({ robotMode, robot, updatedAt }, sessionsChanged) {
  if (robotMode !== undefined) {
    setText(element("robot-mode"), robotMode === "thymio" ? "Thymio Wireless" : "Simulado");
  }
  if (robot !== undefined) renderRobot(robot);
  if (sessionsChanged) {
    const ordered = orderedSessions();
    renderSessions(ordered);
    const devices = ordered.reduce((count, session) => count + Number(session.driverConnected) + Number(session.cameraConnected), 0);
    setText(element("session-count"), ordered.length);
    setText(element("device-count"), devices);
  }
  setText(element("server-updated"), `Última atualização às ${timeOf(updatedAt)}`);
}

function renderLog() {
  if (!followsLog || !currentLog) return;
  const heading = element("log-status");
  const output = element("log-lines");
  const log = currentLog;
  setText(element("log-source"), log.source);
  if (log.state === "missing") {
    setText(output, "O ficheiro de log ainda não existe.");
    setText(heading, "À espera de novas escritas");
    return;
  }
  if (log.state === "unreadable") {
    setText(output, "O servidor não conseguiu ler o ficheiro de log.");
    setText(heading, "Falha de leitura");
    return;
  }
  setText(output, log.lines.length ? log.lines.join("\n") : "O ficheiro existe e está vazio.");
  output.scrollTop = output.scrollHeight;
  const updated = `A seguir · Última escrita ${dateTime.format(log.modifiedAt)}`;
  setText(heading, log.limited ? `${updated} · Conteúdo limitado pelo tamanho das linhas` : updated);
}

function applySnapshot(message) {
  sessions.clear();
  for (const session of message.sessions) sessions.set(session.id, session);
  currentLog = message.log;
  updateSummary(message, true);
  renderLog();
}

function applyDelta(message) {
  if (message.sessions) {
    for (const id of message.sessions.remove) sessions.delete(id);
    for (const session of message.sessions.upsert) sessions.set(session.id, session);
  }
  updateSummary(message, !!message.sessions);
  if (!message.log) return;
  const change = message.log;
  if (change.kind === "replace") {
    currentLog = change.value;
  } else {
    currentLog = {
      ...currentLog, lines: [...currentLog.lines.slice(change.drop), ...change.lines],
      modifiedAt: change.modifiedAt, limited: change.limited,
    };
  }
  renderLog();
}

element("log-follow").addEventListener("click", (event) => {
  followsLog = !followsLog;
  setText(event.currentTarget, followsLog ? "Pausar log" : "Retomar log");
  if (followsLog) renderLog();
  else setText(element("log-status"), "Em pausa");
});

function connect() {
  const url = new URL("/api/monitor/ws", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const socket = activeSocket = new WebSocket(url);
  let ready = false;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!ready && message.type === "snapshot") {
      ready = panelReady = true;
      applySnapshot(message);
      retryMs = 500;
      signal(element("server-live"), "Servidor ligado", "active");
    } else if (ready && message.type === "delta") {
      applyDelta(message);
    } else if (ready && message.type.startsWith("preview-")) {
      preview.receive(message);
    }
  };
  socket.onclose = () => {
    activeSocket = null;
    panelReady = false;
    reconcilePreview();
    signal(element("server-live"), "Ligação ao painel interrompida", "error");
    window.setTimeout(connect, retryMs);
    retryMs = Math.min(retryMs * 2, 5_000);
  };
}

connect();
