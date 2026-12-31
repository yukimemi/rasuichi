import { type Color, COLOR_MARKS, COLOR_NAMES, colorOf, isSymbol } from "../game/cards.ts";
import type { GameEvent } from "../game/engine.ts";
import type { RoomView } from "../game/protocol.ts";
import { particles } from "./particles.ts";

export interface Banner {
  key: number;
  text: string;
  sub?: string;
  tone: "crimson" | "gold" | "cyan" | "violet" | "steel" | "red" | "yellow" | "green" | "blue";
  /** `slam` owns the screen; `strip` is a passing remark. */
  size: "slam" | "strip";
  ms: number;
}

const GOLD = ["#ffd75e", "#fff3c4", "#ff9f1c"];
const CRIMSON = ["#ff2e55", "#ff7b3d", "#ffd1a8"];
const VIOLET = ["#c78bff", "#ffffff", "#5a3bff"];
const PARTY = ["#ff2e55", "#ffd75e", "#38e8ff", "#7dff9b", "#c78bff", "#ffffff"];
/** By card colour, brightest first. */
const SPARKS: Record<Color, string[]> = {
  0: ["#ff4d5e", "#ffb3a8", "#ff8a3d"],
  1: ["#ffd23f", "#fff3c4", "#ffa51f"],
  2: ["#2fe08a", "#c9ffe0", "#9dff5a"],
  3: ["#4aa3ff", "#cfe6ff", "#38e8ff"],
};
const TONES = ["red", "yellow", "green", "blue"] as const;

const calm = matchMedia("(prefers-reduced-motion: reduce)");

function shake(power: number, ms: number) {
  if (calm.matches) return;
  const stage = document.getElementById("stage");
  const frames = Array.from({ length: 9 }, (_, i) => {
    const left = 1 - i / 8;
    const x = (Math.random() * 2 - 1) * power * left;
    const y = (Math.random() * 2 - 1) * power * left;
    return { transform: `translate(${x}px, ${y}px) rotate(${x * 0.04}deg)` };
  });
  stage?.animate(frames, { duration: ms, easing: "linear" });
}

function flash(color: string, peak: number, ms: number) {
  if (calm.matches) return;
  document
    .getElementById("flash")
    ?.animate(
      [
        { background: color, opacity: peak },
        { background: color, opacity: 0 },
      ],
      { duration: ms, easing: "ease-out" },
    );
}

function buzz(pattern: number[]) {
  navigator.vibrate?.(pattern);
}

const middleOf = (element: Element | null | undefined) => {
  const rect = element?.getBoundingClientRect();
  return rect && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
};

const pileCenter = () =>
  middleOf(document.getElementById("pile")) ?? { x: innerWidth / 2, y: innerHeight * 0.42 };

const seatCenter = (id: string) =>
  middleOf(document.querySelector(`[data-seat="${id}"]`)) ?? pileCenter();

/** Sends face-down cards across the table, all landing within the beat. */
function fly(from: { x: number; y: number }, to: { x: number; y: number }, count: number) {
  const layer = document.getElementById("flights");
  if (!layer || document.hidden) return;
  const shown = Math.min(count, 14);
  const gap = Math.min(70, 420 / shown);
  for (let i = 0; i < shown; i++) {
    const card = document.createElement("div");
    card.className = "card-back flying";
    layer.append(card);
    const spin = (Math.random() * 2 - 1) * 200;
    const flight = card.animate(
      [
        { transform: `translate(${from.x}px, ${from.y}px) translate(-50%, -50%)`, opacity: 1 },
        {
          transform: `translate(${to.x}px, ${to.y}px) translate(-50%, -50%) rotate(${spin}deg) scale(0.45)`,
          opacity: 0.9,
        },
      ],
      { duration: 330, delay: i * gap, easing: "cubic-bezier(.3,.1,.3,1)", fill: "backwards" },
    );
    flight.onfinish = flight.oncancel = () => card.remove();
  }
}

let nextKey = 1;

function banner(
  size: Banner["size"],
  tone: Banner["tone"],
  text: string,
  sub?: string,
  ms = size === "slam" ? 1200 : 750,
): Banner {
  return { key: nextKey++, size, tone, text, sub, ms };
}

/** Fires the visuals of one event and returns what to shout about it. */
export function stageEvent(event: GameEvent, view: RoomView): Banner | null {
  const who = (id: string) => view.players.find((p) => p.id === id)?.name ?? "";
  const mine = "by" in event && event.by === view.you;
  const center = pileCenter();

  switch (event.type) {
    case "deal":
      return banner("slam", "gold", `第${view.round}戦`, "いざ、勝負", 1500);

    case "play": {
      const n = event.cards.length;
      const color = colorOf(event.cards[n - 1]);
      const colors = color === null ? PARTY : SPARKS[color];
      const strong = event.cards.some(isSymbol);
      // Land with the card, not when it leaves the hand.
      setTimeout(() => {
        particles.burst({
          ...center,
          count: 12 + n * 12 + (strong ? 18 : 0),
          colors,
          speed: 300 + n * 120 + (strong ? 150 : 0),
        });
        if (strong || n > 1) particles.ring(center.x, center.y, 80 + n * 40, colors[0], 7, 0.45);
        shake(2 + n * 3 + (strong ? 3 : 0), 180);
      }, 130);
      if (mine) buzz([18]);
      return null;
    }

    case "wild": {
      const colors = SPARKS[event.color];
      flash(colors[0], event.four ? 0.6 : 0.4, 500);
      particles.ring(center.x, center.y, innerHeight * 0.5, colors[0], 22, 0.7);
      particles.burst({ ...center, count: 70, colors, speed: 900 });
      return banner(
        "strip",
        TONES[event.color],
        `${COLOR_MARKS[event.color]} ${COLOR_NAMES[event.color]}!`,
        event.four ? "+4 のおまけつき" : undefined,
      );
    }

    case "stack": {
      const heat = Math.min(1, event.total / 16);
      flash("#ff1744", 0.3 + heat * 0.4, 450);
      shake(8 + heat * 16, 420);
      particles.burst({ ...center, count: 50 + event.total * 8, colors: CRIMSON, speed: 700 + heat * 700 });
      buzz([30 + event.total * 5]);
      return banner(
        "slam",
        "crimson",
        `+${event.total}`,
        event.total >= 10 ? "もう誰にも止められない" : "どんどん重なる!",
        880,
      );
    }

    case "draw": {
      const deck = middleOf(document.getElementById("deck")) ?? center;
      fly(deck, seatCenter(event.by), event.count);
      if (event.why === "turn") return event.count > 2 ? banner("strip", "steel", `${event.count}枚引いた`, who(event.by), 640) : null;
      if (mine) buzz(Array.from({ length: Math.min(event.count, 8) * 2 }, () => 28));
      if (event.why === "fine") return null;
      shake(4 + event.count, 400);
      return banner("strip", "crimson", `${event.count}枚ドロー!`, who(event.by), 640);
    }

    case "skip":
      particles.cut("#ffffff", -0.3);
      return banner("strip", "steel", "スキップ", `${who(event.who)} はお休み`, 680);

    case "reverse":
      particles.ring(center.x, center.y, 260, "#7dff9b", 12);
      particles.ring(center.x, center.y, 150, "#ffffff", 8, 0.4);
      return banner("strip", "cyan", "リバース", event.dir === 1 ? "右回り ↻" : "左回り ↺", 720);

    case "jumpIn":
      particles.cut("#ffffff", -0.5);
      particles.cut("#c78bff", 0.4);
      flash("#c78bff", 0.4, 350);
      shake(12, 300);
      return banner("slam", "violet", "割り込み!", who(event.by), 680);

    case "swap": {
      const [a, b] = [seatCenter(event.by), seatCenter(event.to)];
      fly(a, b, 6);
      fly(b, a, 6);
      flash("#7a5cff", 0.4, 400);
      return banner("slam", "violet", "手札交換", `${who(event.by)} ⇄ ${who(event.to)}`, 1080);
    }

    case "rotate": {
      const seats = view.players.filter((p) => !p.waiting && p.place === null).map((p) => seatCenter(p.id));
      const step = view.table?.dir ?? 1;
      seats.forEach((from, i) => fly(from, seats[(i + step + seats.length) % seats.length], 4));
      flash("#7a5cff", 0.4, 400);
      return banner("slam", "violet", "全員交換", "手札がぐるっと回る!", 1080);
    }

    case "call": {
      const at = seatCenter(event.by);
      flash("#ffd75e", 0.45, 400);
      shake(10, 350);
      particles.ring(at.x, at.y, innerWidth * 0.8, GOLD[0], 18, 0.7);
      particles.burst({ ...at, count: 80, colors: GOLD, speed: 900 });
      if (mine) buzz([40, 30, 80]);
      return banner("slam", "gold", "ラスイチ!", who(event.by), 930);
    }

    case "caught": {
      const at = seatCenter(event.target);
      flash("#ff1744", 0.5, 500);
      shake(16, 450);
      particles.burst({ ...at, count: 90, colors: CRIMSON, speed: 900 });
      if (event.target === view.you) buzz([200]);
      return banner("slam", "crimson", "言い忘れ!", `${who(event.by)} が ${who(event.target)} を指摘`, 1180);
    }

    case "challenge":
      particles.cut("#ffffff", -0.5);
      setTimeout(() => {
        flash(event.success ? "#c78bff" : "#0a0716", 0.6, 500);
        shake(14, 400);
        if (event.success) particles.burst({ ...center, count: 110, colors: VIOLET, speed: 1000 });
      }, 220);
      return event.success
        ? banner("slam", "violet", "見破った!", `${who(event.target)} のハッタリだった`, 1450)
        : banner("slam", "steel", "シロだった", `${who(event.by)} は2枚追加…`, 1450);

    case "finish": {
      const at = seatCenter(event.by);
      const first = event.place === 1;
      flash("#fff1c2", 0.6, 600);
      shake(14, 500);
      for (let i = 0; i < 3; i++)
        particles.ring(center.x, center.y, innerHeight * (0.35 + i * 0.25), GOLD[i], 20, 0.8 + i * 0.2);
      particles.burst({ ...at, count: first ? 160 : 60, colors: first ? GOLD : PARTY, speed: 1000, life: 1.5 });
      if (mine) {
        buzz([40, 40, 40, 40, 140]);
        for (const x of [0, innerWidth])
          particles.burst({ x, y: innerHeight * 0.7, count: 90, colors: PARTY, speed: 1500, shape: "paper", size: 5, life: 2.6, spread: 0.7, gravity: 620 });
      }
      return banner(
        "slam",
        first ? "gold" : "cyan",
        first ? "あがり!" : `${event.place}位!`,
        `${who(event.by)} +${event.points}点`,
        1800,
      );
    }

    case "over":
      return banner("slam", "gold", "決着", undefined, 900);

    case "pass":
      return null;
  }
}

/** Confetti for the standings screen. */
export function celebrate() {
  for (const [x, delay] of [[0, 0], [innerWidth, 160], [innerWidth / 2, 420]] as const)
    setTimeout(
      () =>
        particles.burst({ x, y: innerHeight * 0.65, count: 80, colors: PARTY, speed: 1500, shape: "paper", size: 5, life: 3, spread: 0.8, gravity: 520 }),
      delay,
    );
}
