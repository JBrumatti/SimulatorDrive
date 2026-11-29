import type { TurnSignal } from "./protocol";

const STATES: readonly TurnSignal[] = ["off", "left", "right", "both"];

export function toggleTurnSignal(current: TurnSignal, side: "left" | "right"): TurnSignal {
  return STATES[STATES.indexOf(current) ^ (side === "left" ? 1 : 2)];
}
