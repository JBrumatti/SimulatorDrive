import { useEffect, useRef, useState } from "react";
import type { MotionAck, RotationRate } from "../services/protocol";
import { requestMotionAccess, subscribeToRotation } from "../services/sensors";

export interface MotionStatusProps {
  acknowledgment: (MotionAck & { at: number }) | null;
  sendSample: (rate: RotationRate) => number | null;
}

const ACCESS_ERRORS = {
  denied: "Permissão de movimento recusada pelo navegador.",
  "secure-context-required": "O navegador bloqueia o giroscópio neste endereço. Usa HTTPS ou localhost com encaminhamento de porta no Android.",
  unsupported: "Este navegador não disponibiliza leituras de movimento.",
};

const DATA_TIMEOUT_MS = 3000;

export function MotionStatus({ acknowledgment, sendSample }: MotionStatusProps) {
  const capture = useRef<AbortController | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [clock, setClock] = useState(0);
  const [firstSeq, setFirstSeq] = useState<number | null>(null);
  const [hasReadings, setHasReadings] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => capture.current?.abort(), []);

  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setClock(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  async function start() {
    if (capture.current) return;
    const controller = new AbortController();
    capture.current = controller;
    const { signal } = controller;
    const onVisibilityChange = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", onVisibilityChange, { signal });
    window.addEventListener("pagehide", stop, { signal });
    setRequesting(true);
    setError(null);

    const access = await requestMotionAccess();
    if (signal.aborted) return;
    setRequesting(false);
    if (access !== "granted") {
      stop();
      setError(ACCESS_ERRORS[access]);
      return;
    }

    const now = performance.now();
    setClock(now);
    setStartedAt(now);
    let firstReading = true;
    let firstSent = true;
    subscribeToRotation((rate) => {
      if (document.hidden) return;
      if (firstReading) {
        firstReading = false;
        setHasReadings(true);
      }
      const seq = sendSample(rate);
      if (firstSent && seq !== null) {
        firstSent = false;
        setFirstSeq(seq);
      }
    }, signal);
  }

  function stop() {
    capture.current?.abort();
    capture.current = null;
    setRequesting(false);
    setStartedAt(null);
    setFirstSeq(null);
    setHasReadings(false);
  }

  const ack = acknowledgment && firstSeq !== null && acknowledgment.seq >= firstSeq
    ? acknowledgment : null;
  let label = "Ativa a leitura e gira o celular para testar o envio.";
  if (startedAt !== null) {
    if (clock - (ack?.at ?? startedAt) > DATA_TIMEOUT_MS) {
      label = hasReadings ? "Sem dados recentes" : "Sem leituras válidas do giroscópio";
    } else {
      label = ack ? "Dados recebidos pelo PC" : "A aguardar leituras";
    }
  }

  return (
    <section className="motion-panel" aria-labelledby="motion-title">
      <h2 id="motion-title">Giroscópio</h2>
      <p role={error ? "alert" : "status"}>{error ?? label}</p>
      {ack && <p className="hint">Amostras confirmadas nesta ligação: {ack.received}</p>}
      {startedAt === null
        ? <button className="primary" type="button" onClick={start} disabled={requesting}>
            {requesting ? "A pedir acesso…" : "Ativar giroscópio"}
          </button>
        : <button className="secondary" type="button" onClick={stop}>Parar leitura</button>}
    </section>
  );
}
