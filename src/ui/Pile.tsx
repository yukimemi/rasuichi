import { useLayoutEffect, useRef } from "react";
import type { Color } from "../game/cards.ts";
import type { Thrown } from "../net/roomClient.ts";
import { CardFace } from "./CardFace.tsx";

export function Pile({ plays, color }: { plays: readonly Thrown[]; color: Color }) {
  return (
    <div id="pile" className="pile">
      {plays.map((play, i) => (
        <Throw key={play.key} play={play} depth={plays.length - 1 - i} color={color} />
      ))}
    </div>
  );
}

function Throw({ play, depth, color }: { play: Thrown; depth: number; color: Color }) {
  const ref = useRef<HTMLDivElement>(null);
  const { key, by, cards } = play;
  // Any fixed scatter will do, as long as a card keeps its own.
  const tilt = ((key * 47) % 25) - 12;
  const dx = ((key * 31) % 17) - 8;
  const dy = ((key * 23) % 13) - 6;

  useLayoutEffect(() => {
    const el = ref.current;
    const from = document.querySelector(by === null ? "#deck" : `[data-seat="${by}"]`)?.getBoundingClientRect();
    if (!el || !from) return;
    const here = el.getBoundingClientRect();
    const x = from.x + from.width / 2 - (here.x + here.width / 2);
    const y = from.y + from.height / 2 - (here.y + here.height / 2);
    const flight = el.animate(
      [
        { translate: `${x}px ${y}px`, scale: 0.5, rotate: `${tilt * 9}deg`, opacity: 0.4 },
        { translate: "0 0", scale: 1.32, rotate: "0deg", opacity: 1, offset: 0.62, easing: "cubic-bezier(.6,0,1,.6)" },
        { translate: "0 0", scale: 1, rotate: "0deg", opacity: 1 },
      ],
      { duration: 210, easing: "cubic-bezier(.2,.7,.3,1)" },
    );
    return () => flight.cancel();
  }, [by, tilt]);

  return (
    <div
      ref={ref}
      className="thrown"
      data-depth={Math.min(depth, 2)}
      style={{ transform: `translate(${dx}px, ${dy}px) rotate(${tilt}deg)` }}
    >
      {cards.map((card) => (
        <CardFace key={card} card={card} tint={depth === 0 ? color : undefined} />
      ))}
    </div>
  );
}
