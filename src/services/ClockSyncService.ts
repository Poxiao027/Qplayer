export interface SyncClock {
  paused: boolean;
  time: number;
  rate: number;
  timestamp: number;
}

export interface ClockSyncCallbacks {
  onSeekNeeded: (time: number) => void;
  onMicroAdjust: (rate: number) => void;
  onRateReset: () => void;
}

export class ClockSyncService {
  private clock: SyncClock = { paused: true, time: 0, rate: 1, timestamp: 0 };
  private lastAdjust = 0;

  updateClock(clock: SyncClock) {
    this.clock = clock;
  }

  getTargetTime(): number {
    const c = this.clock;
    if (c.paused) return c.time;
    const elapsed = (Date.now() - c.timestamp) / 1000;
    return c.time + elapsed * c.rate;
  }

  computeCorrection(localTime: number, callbacks: ClockSyncCallbacks) {
    const target = this.getTargetTime();
    const drift = localTime - target;

    if (Math.abs(drift) > 2) {
      callbacks.onSeekNeeded(target);
      callbacks.onRateReset();
      return;
    }

    if (Math.abs(drift) < 0.05) {
      this.lastAdjust = 0;
      callbacks.onRateReset();
      return;
    }

    const correction = -drift * 0.06;
    const clamped = Math.max(-0.05, Math.min(0.05, correction));
    const adjRate = 1.0 + clamped;
    callbacks.onMicroAdjust(adjRate);
  }

  getClock(): SyncClock {
    return this.clock;
  }

  reset() {
    this.clock = { paused: true, time: 0, rate: 1, timestamp: 0 };
    this.lastAdjust = 0;
  }
}

export function makeClockSnapshot(time: number, rate: number, paused: boolean): SyncClock {
  return {
    paused,
    time,
    rate,
    timestamp: Date.now(),
  };
}
