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
let lastSessions = null;

function signal(node, label, tone = "idle") {
  setText(node, label);
  node.dataset.tone = tone;
}

function stopReason(reason) {
  return reason ? STOP_REASONS[reason] ?? reason : "—";
}

function renderSession(session) {
  const card = element("session-template").content.cloneNode(true);
  const field = (name) => card.querySelector(`[data-field="${name}"]`);

  setText(field("id"), session.id);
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
  }
  setText(field("lastDrive"), timeOf(session.lastDriveAt));

  if (robot.mode === "simulated") {
    setText(field("wheels"), `${robot.left.toFixed(2)} / ${robot.right.toFixed(2)}`);
    setText(field("stop"), stopReason(robot.stopReason));
  } else {
    field("wheelsGroup").hidden = true;
    field("stopGroup").hidden = true;
  }
  return card;
}

function renderSessions(sessions) {
  const signature = JSON.stringify(sessions);
  if (signature === lastSessions) return;
  lastSessions = signature;
  if (sessions.length) {
    element("sessions").replaceChildren(...sessions.map(renderSession));
    return;
  }
  const empty = document.createElement("p");
  empty.className = "empty";
  empty.textContent = "Nenhuma sessão ativa. Entra como Driver ou Camera para acompanhar a ligação.";
  element("sessions").replaceChildren(empty);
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

async function getStatus(path) {
  const response = await fetch(path, { signal: AbortSignal.timeout(4000), cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function refreshStatus() {
  try {
    const { server, robot, sessions } = await getStatus("/api/monitor");
    renderRobot(robot);
    renderSessions(sessions);
    setText(element("robot-mode"), server.robotMode === "thymio" ? "Thymio Wireless" : "Simulado");
    setText(element("session-count"), sessions.length);
    const devices = sessions.reduce((count, session) => count + Number(session.driverConnected) + Number(session.cameraConnected), 0);
    setText(element("device-count"), devices);
    setText(element("server-updated"), `Última atualização às ${timeOf(server.updatedAt)}`);
    signal(element("server-live"), "Servidor ligado", "active");
  } catch {
    signal(element("server-live"), "Ligação ao painel interrompida", "error");
  }
}

async function refreshLog() {
  if (!followsLog) return;
  const heading = element("log-status");
  const output = element("log-lines");
  try {
    const log = await getStatus("/api/monitor/log");
    if (!followsLog) return;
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
  } catch {
    if (followsLog) setText(heading, "Não foi possível atualizar o log");
  }
}

element("log-follow").addEventListener("click", (event) => {
  followsLog = !followsLog;
  setText(event.currentTarget, followsLog ? "Pausar log" : "Retomar log");
  setText(element("log-status"), followsLog ? "A atualizar" : "Em pausa");
});

async function refresh() {
  await Promise.all([refreshStatus(), refreshLog()]);
  window.setTimeout(refresh, 1000);
}

void refresh();
