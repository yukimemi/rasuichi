interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  life: number;
  age: number;
  size: number;
  spin: number;
  color: string;
  shape: "spark" | "paper" | "ember";
}

interface Ring {
  x: number;
  y: number;
  radius: number;
  age: number;
  life: number;
  color: string;
  width: number;
}

interface Cut {
  y: number;
  angle: number;
  age: number;
  life: number;
  color: string;
}

export interface Burst {
  x: number;
  y: number;
  count: number;
  colors: readonly string[];
  speed: number;
  shape?: Particle["shape"];
  /** Radians either side of straight up; a full circle by default. */
  spread?: number;
  gravity?: number;
  life?: number;
  size?: number;
}

const MAX_PARTICLES = 700;

/** Everything that flies. Draws only while something is alive. */
class Particles {
  private canvas: HTMLCanvasElement | null = null;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private cuts: Cut[] = [];
  private frame = 0;
  private last = 0;

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const resize = () => {
      const scale = Math.min(devicePixelRatio, 2);
      canvas.width = innerWidth * scale;
      canvas.height = innerHeight * scale;
      canvas.getContext("2d")?.setTransform(scale, 0, 0, scale, 0, 0);
    };
    resize();
    addEventListener("resize", resize);
    return () => {
      removeEventListener("resize", resize);
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.canvas = null;
    };
  }

  burst(b: Burst) {
    // Frames stop while hidden, so these would pile up and all go off at once.
    if (document.hidden) return;
    const spread = b.spread ?? Math.PI;
    for (let i = 0; i < b.count && this.particles.length < MAX_PARTICLES; i++) {
      const angle = -Math.PI / 2 + (Math.random() * 2 - 1) * spread;
      const speed = b.speed * (0.25 + Math.random() * 0.75);
      this.particles.push({
        x: b.x,
        y: b.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: b.gravity ?? 500,
        drag: b.shape === "paper" ? 1.8 : 2.4,
        life: (b.life ?? 0.9) * (0.6 + Math.random() * 0.4),
        age: 0,
        size: (b.size ?? 3) * (0.6 + Math.random() * 0.8),
        spin: Math.random() * Math.PI * 2,
        color: b.colors[Math.floor(Math.random() * b.colors.length)],
        shape: b.shape ?? "spark",
      });
    }
    this.wake();
  }

  ring(x: number, y: number, radius: number, color: string, width = 10, life = 0.6) {
    if (document.hidden) return;
    this.rings.push({ x, y, radius, color, width, life, age: 0 });
    this.wake();
  }

  cut(color: string, angle: number, y = innerHeight * 0.42) {
    if (document.hidden) return;
    this.cuts.push({ y, angle, color, age: 0, life: 0.45 });
    this.wake();
  }

  private wake() {
    if (this.frame || !this.canvas) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.draw);
  }

  private draw = (now: number) => {
    const g = this.canvas?.getContext("2d");
    if (!g) return;
    // A frame's timestamp can predate the call that asked for it.
    const dt = Math.max(0, Math.min(0.05, (now - this.last) / 1000));
    this.last = now;
    g.clearRect(0, 0, innerWidth, innerHeight);
    g.globalCompositeOperation = "lighter";

    for (const ring of this.rings) {
      ring.age += dt;
      const t = Math.min(1, ring.age / ring.life);
      const eased = 1 - (1 - t) ** 3;
      g.globalAlpha = 1 - t;
      g.strokeStyle = ring.color;
      g.lineWidth = ring.width * (1 - t) + 0.5;
      g.beginPath();
      g.arc(ring.x, ring.y, ring.radius * eased, 0, Math.PI * 2);
      g.stroke();
    }

    for (const cut of this.cuts) {
      cut.age += dt;
      const t = Math.min(1, cut.age / cut.life);
      const reach = Math.hypot(innerWidth, innerHeight);
      const head = Math.min(1, t * 4) * reach - reach / 2;
      const thick = 16 * (1 - t) ** 2;
      g.save();
      g.translate(innerWidth / 2, cut.y);
      g.rotate(cut.angle);
      g.globalAlpha = 1 - t ** 3;
      g.fillStyle = cut.color;
      g.beginPath();
      g.moveTo(-reach / 2, 0);
      g.quadraticCurveTo(0, -thick, head, 0);
      g.quadraticCurveTo(0, thick, -reach / 2, 0);
      g.fill();
      g.restore();
    }

    for (const p of this.particles) {
      p.age += dt;
      const fade = Math.exp(-p.drag * dt);
      p.vx *= fade;
      p.vy = p.vy * fade + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const left = Math.max(0, 1 - p.age / p.life);
      g.fillStyle = p.color;
      if (p.shape === "paper") {
        p.spin += dt * 9;
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = Math.min(1, left * 3);
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.spin * 0.6);
        g.scale(1, Math.cos(p.spin));
        g.fillRect(-p.size, -p.size * 0.6, p.size * 2, p.size * 1.2);
        g.restore();
        g.globalCompositeOperation = "lighter";
      } else if (p.shape === "spark") {
        g.globalAlpha = left;
        g.strokeStyle = p.color;
        g.lineWidth = p.size * left;
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
        g.stroke();
      } else {
        g.globalAlpha = left;
        g.beginPath();
        g.arc(p.x, p.y, p.size * left, 0, Math.PI * 2);
        g.fill();
      }
    }

    this.particles = this.particles.filter((p) => p.age < p.life && p.y < innerHeight + 40);
    this.rings = this.rings.filter((r) => r.age < r.life);
    this.cuts = this.cuts.filter((c) => c.age < c.life);
    if (this.particles.length || this.rings.length || this.cuts.length) {
      this.frame = requestAnimationFrame(this.draw);
    } else {
      g.clearRect(0, 0, innerWidth, innerHeight);
      this.frame = 0;
    }
  };
}

export const particles = new Particles();
