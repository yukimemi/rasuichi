const WINDOW_S = 2;
/** Clear of timer jitter, but inside the gap between 44.1 and 48 kHz. */
const TOLERANCE = 0.05;

/**
 * Compares the audio clock with the real one. When a phone changes its sample
 * rate mid-song (a microphone, Bluetooth) or cannot keep up, sound comes out
 * stretched and the audio clock runs slow by just as much.
 */
export class PaceCheck {
  private from: { audio: number; real: number } | null = null;
  private strikes = 0;

  reset() {
    this.from = null;
    this.strikes = 0;
  }

  /** Takes both clocks, in seconds; true once they disagree for two windows running. */
  isOff(audio: number, real: number): boolean {
    this.from ??= { audio, real };
    const elapsed = real - this.from.real;
    if (elapsed >= WINDOW_S) {
      const pace = (audio - this.from.audio) / elapsed;
      this.strikes = Math.abs(pace - 1) > TOLERANCE ? this.strikes + 1 : 0;
      this.from = { audio, real };
    }
    return this.strikes >= 2;
  }
}
