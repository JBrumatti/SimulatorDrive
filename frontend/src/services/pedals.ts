export const ACCELERATION_MS = 3000;
export const COAST_MS = 2000;
export const BRAKE_MS = 500;

export type Pedal = "accelerator" | "brake";
type Direction = 1 | -1;

/** Signed command ramp. A direction change always needs a new stopped gesture. */
export class PedalRamp {
  magnitude = 0;
  acceleratorHeld = false;
  brakeHeld = false;
  direction: Direction = 1;
  private action: "drive" | "brake" | "coast" = "coast";
  private engaged: Pedal | null = null;
  private blocked = false;
  private at: number | null = null;

  advance(now: number) {
    if (!Number.isFinite(now)) return;
    const elapsed = this.at === null ? 0 : Math.max(0, now - this.at);
    this.at = Math.max(this.at ?? now, now);
    const rate = this.action === "brake" ? -1 / BRAKE_MS
      : this.action === "drive" ? 1 / ACCELERATION_MS : -1 / COAST_MS;
    this.magnitude = Math.max(0, Math.min(1, this.magnitude + elapsed * rate));
    if (this.magnitude < 1e-10) this.magnitude = 0;
    if (this.magnitude > 1 - 1e-10) this.magnitude = 1;
  }

  press(pedal: Pedal, now: number, wheelsStopped = false) {
    this.advance(now);
    if (pedal === "accelerator" ? this.acceleratorHeld : this.brakeHeld) return;
    if (pedal === "accelerator") this.acceleratorHeld = true;
    else this.brakeHeld = true;
    if ((this.acceleratorHeld && this.brakeHeld) || this.blocked) {
      this.blocked = true;
      this.action = "brake";
      this.engaged = null;
      return;
    }
    this.engaged = pedal;
    const requestedDirection = pedal === "accelerator" ? 1 : -1;
    if (this.magnitude === 0 && wheelsStopped) {
      this.direction = requestedDirection;
      this.action = "drive";
    } else if (this.magnitude > 0 && this.direction === requestedDirection) {
      this.action = "drive";
    } else {
      // A held braking gesture never turns into a direction change at zero.
      this.action = "brake";
    }
  }

  release(pedal: Pedal, now: number) {
    this.advance(now);
    if (pedal === "accelerator") this.acceleratorHeld = false;
    else this.brakeHeld = false;
    if (this.blocked) {
      if (!this.acceleratorHeld && !this.brakeHeld) {
        this.blocked = false;
        this.action = "coast";
      }
    } else if (this.engaged === pedal) {
      this.engaged = null;
      this.action = "coast";
    }
  }

  stop() {
    this.magnitude = 0;
    this.acceleratorHeld = false;
    this.brakeHeld = false;
    this.action = "coast";
    this.engaged = null;
    this.blocked = false;
    this.at = null;
  }

  canStart(wheelsStopped: boolean) {
    return wheelsStopped && this.magnitude === 0 && !this.acceleratorHeld && !this.brakeHeld;
  }

  snapshot() {
    return { magnitude: this.magnitude, acceleratorHeld: this.acceleratorHeld,
      brakeHeld: this.brakeHeld, direction: this.direction };
  }
}
