interface Sample {
  rtt: number;
  offset: number;
}

const KEEP = 16;

/** Tracks the server's clock against this device's monotonic one. */
export class ServerClock {
  private samples: Sample[] = [];
  private offset = Date.now() - performance.now();

  /** `sent` and `received` are local, `server` is the server's stamp. */
  record(sent: number, server: number, received: number) {
    const rtt = received - sent;
    this.samples.push({ rtt, offset: server - (sent + rtt / 2) });
    if (this.samples.length > KEEP) this.samples.shift();
    // The quickest round trip had the least room for lopsided delay, so its
    // offset is the most trustworthy one in the window.
    this.offset = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
  }

  reset() {
    this.samples = [];
  }

  now() {
    return performance.now() + this.offset;
  }

  /** Server time to `performance.now()` time. */
  toLocal(serverTime: number) {
    return serverTime - this.offset;
  }
}
