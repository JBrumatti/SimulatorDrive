export type PedalDirection = 1 | -1;

const RAMP_MS = 3000;

export class Pedals {
  private pointers = new Map<number, PedalDirection>();
  private blocked = false;
  private value = 0;
  private updatedAt: number | null = null;
  private awaitingZero = false;

  get pressed() {
    return this.pointers.size > 0;
  }

  clear() {
    this.pointers.clear();
    this.blocked = false;
    this.value = 0;
    this.updatedAt = null;
    this.awaitingZero = false;
  }

  press(pointerId: number, direction: PedalDirection, now: number, armed: boolean, zeroConfirmed: boolean) {
    this.update(now, zeroConfirmed);
    this.pointers.set(pointerId, direction);
    if (!armed || new Set(this.pointers.values()).size > 1) {
      this.blocked = true;
      this.value = 0;
      this.awaitingZero = false;
    }
  }

  release(pointerId: number, now: number, zeroConfirmed: boolean) {
    this.update(now, zeroConfirmed);
    this.pointers.delete(pointerId);
    if (this.pointers.size === 0) this.blocked = false;
  }

  update(now: number, zeroConfirmed: boolean): number {
    const elapsed = this.updatedAt === null ? 0 : Math.max(0, now - this.updatedAt);
    this.updatedAt = now;
    if (this.blocked) return this.value = 0;

    const direction = this.pointers.values().next().value as PedalDirection | undefined;
    if (this.value !== 0 && direction !== Math.sign(this.value)) {
      const nextMagnitude = Math.max(0, Math.abs(this.value) - elapsed / RAMP_MS);
      this.value = Math.sign(this.value) * nextMagnitude;
      if (nextMagnitude === 0 && direction) this.awaitingZero = true;
      return this.value;
    }
    if (!direction) return this.value = 0;
    if (this.awaitingZero) {
      if (!zeroConfirmed) return 0;
      this.awaitingZero = false;
      return 0;
    }
    this.value = direction * Math.min(1, Math.abs(this.value) + elapsed / RAMP_MS);
    return this.value;
  }
}
