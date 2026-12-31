import { type CSSProperties, useEffect, useState } from "react";
import {
  type Card,
  COLOR_MARKS,
  COLOR_NAMES,
  COLORS,
  isWild,
  valueOf,
} from "../game/cards.ts";
import { type Field, type Illegal, resolvePlay, usableCards } from "../game/plays.ts";
import type { ClientMessage, PlayerView, RoomView, TableView } from "../game/protocol.ts";
import type { RoomClient, Snapshot } from "../net/roomClient.ts";
import { Hand } from "./Hand.tsx";
import { Pile } from "./Pile.tsx";

const WHY: Record<Illegal, string> = {
  single: "1枚ずつ出そう",
  mixed: "同じ数字でそろえて",
  drawnOnly: "出せるのは、いま引いたカードだけ",
  penalty: "ドローカードを重ねるか、引くか",
  noMatch: "色か数字を合わせて",
  symbolFinish: "記号ではあがれない! 1枚引こう",
  jumpIn: "割り込めるのは、場とまったく同じカードだけ",
};

/** What this player can do right now. */
type Mode = "watch" | "turn" | "jumpIn";

export function Table({ client, snapshot }: { client: RoomClient; snapshot: Snapshot }) {
  const [picked, setPicked] = useState<readonly Card[]>([]);
  const [armed, setArmed] = useState(false);
  const [choosingColor, setChoosingColor] = useState(false);
  /** Whose forgotten call this player has already shouted about. */
  const [shoutedAt, setShoutedAt] = useState<string | null>(null);
  const { view, pile, busy, gifts, status } = snapshot;
  const table = view?.table;
  if (!view || !table) return null;

  const { players, you, rules } = view;
  const me = players.find((p) => p.id === you);
  const seated = players.filter((p) => !p.waiting);
  const mySeat = seated.findIndex((p) => p.id === you);
  const others = [...seated.slice(mySeat + 1), ...seated.slice(0, Math.max(0, mySeat))];
  // Tap order matters: the last card of a set decides the colour.
  const chosen = picked.filter((c) => table.hand.includes(c));

  const myTurn = table.waitingFor.includes(you);
  const acting = !busy && myTurn;
  // The turn can slip away (a jump-in, the clock) with the colours still open.
  if (choosingColor && !myTurn) setChoosingColor(false);
  // A shout may be lost to a pause or a dropped line; offer the button again.
  if (shoutedAt !== null && (shoutedAt !== table.uncalled || view.paused || status !== "online"))
    setShoutedAt(null);
  const field: Field = {
    rules,
    top: table.top,
    color: table.color,
    penalty: table.penalty?.kind ?? null,
    drawn: table.drawn,
    jumping: !myTurn,
  };
  const mayPlay =
    !busy && !table.swapper && (myTurn || (rules.jumpIn && !table.penalty));
  const playable = mayPlay ? usableCards(table.hand, field) : null;
  const mode: Mode = acting ? "turn" : playable?.size ? "jumpIn" : "watch";
  const usable = mode === "watch" ? null : playable;

  const send = (message: ClientMessage) => {
    client.send(message);
    setPicked([]);
    setArmed(false);
    setChoosingColor(false);
  };
  const toggle = (card: Card) => {
    setChoosingColor(false);
    if (chosen.includes(card)) return setPicked(chosen.filter((c) => c !== card));
    // A card that cannot join the set starts a new one.
    const joins = rules.multi && chosen.length > 0 && valueOf(chosen[0]) === valueOf(card);
    setPicked(joins ? [...chosen, card] : [card]);
  };
  const shout = (message: ClientMessage) => {
    client.send(message);
    setShoutedAt(table.uncalled);
  };
  const mayShout = table.uncalled !== null && shoutedAt !== table.uncalled;
  const draw = () => send({ t: "draw" });
  const canDraw = acting && !table.swapper && table.drawn === null;

  return (
    <div className="table">
      <ul className="seats" data-count={others.length}>
        {others.map((p) => (
          <Seat key={p.id} player={p} active={table.waitingFor.includes(p.id)} />
        ))}
      </ul>

      <div className="center">
        <svg className="orbit" data-dir={table.dir} viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r="92" />
          <path d="m100 0 14 8-14 8zM100 200l-14-8 14-8z" />
        </svg>
        <button
          type="button"
          id="deck"
          className="deck"
          aria-label="山札から引く"
          data-ready={canDraw && usable?.size === 0}
          disabled={!canDraw}
          onClick={draw}
        >
          <span className="card-back" />
        </button>
        <Pile plays={pile} color={table.color} />
        <p className="current" data-color={table.color}>
          <span>{COLOR_MARKS[table.color]}</span>
          {COLOR_NAMES[table.color]}
        </p>
        {table.penalty && <p className="owed">+{table.penalty.count}</p>}
        {mayShout && !busy && table.uncalled !== you && me && !me.waiting && (
          <button type="button" className="shout shout-catch" onClick={() => shout({ t: "catch" })}>
            言ってない!
          </button>
        )}
        {mayShout && table.uncalled === you && (
          <button type="button" className="shout" onClick={() => shout({ t: "call" })}>
            ラスイチ!
          </button>
        )}
      </div>

      <section className="mine" data-active={acting}>
        {table.deadline !== null && acting && (
          <Fuse key={table.deadline} ms={table.deadline - client.clock.now()} />
        )}
        <Actions
          view={view}
          table={table}
          field={field}
          me={me}
          chosen={chosen}
          mode={mode}
          stuck={usable?.size === 0}
          armed={armed}
          choosingColor={choosingColor}
          onArm={setArmed}
          onChooseColor={setChoosingColor}
          onSend={send}
        />
        <Hand
          cards={table.hand}
          selected={chosen}
          usable={usable}
          gifts={gifts}
          round={view.round}
          onToggle={toggle}
        />
        {me && <MyPlate player={me} />}
      </section>
    </div>
  );
}

function Seat({ player, active }: { player: PlayerView; active: boolean }) {
  const offline = !player.bot && !player.connected;
  const { place, cards, points } = player;
  return (
    <li className="seat" data-seat={player.id} data-active={active} data-out={place !== null}>
      <span className="seat-face">
        {player.avatar}
        {place === null && (
          <b key={cards} className="seat-count" data-low={cards === 1}>
            {cards}
          </b>
        )}
      </span>
      <span className="seat-name">{player.name}</span>
      <span className="seat-note">
        {place !== null ? `${place}位` : offline ? "通信中…" : points ? `${points}点` : ""}
      </span>
    </li>
  );
}

function MyPlate({ player }: { player: PlayerView }) {
  return (
    <div className="plate" data-seat={player.id}>
      <span>{player.avatar}</span>
      <b>{player.name}</b>
      {player.points > 0 && <span className="plate-points">{player.points}点</span>}
      <span className="plate-count">残り {player.cards}枚</span>
    </div>
  );
}

function Actions({
  view,
  table,
  field,
  me,
  chosen,
  mode,
  stuck,
  armed,
  choosingColor,
  onArm,
  onChooseColor,
  onSend,
}: {
  view: RoomView;
  table: TableView;
  field: Field;
  me: PlayerView | undefined;
  chosen: readonly Card[];
  mode: Mode;
  stuck: boolean;
  armed: boolean;
  choosingColor: boolean;
  onArm: (on: boolean) => void;
  onChooseColor: (on: boolean) => void;
  onSend: (message: ClientMessage) => void;
}) {
  const nameOf = (id: string) => view.players.find((p) => p.id === id)?.name ?? "";

  if (me?.waiting) return <p className="prompt">次の勝負から参加できます</p>;
  if (me?.place) return <p className="prompt">{me.place}位であがり! みんなの勝負を見届けよう</p>;
  if (mode === "watch") {
    const waiting = table.waitingFor.filter((id) => id !== view.you).map(nameOf);
    return (
      <p className="prompt prompt-quiet">
        {waiting.length ? `${waiting.join("・")} ${table.swapper ? "が交換相手を選択中…" : "の番"}` : "…"}
      </p>
    );
  }

  if (table.swapper === view.you)
    return (
      <>
        <p className="prompt">7で交換! 誰の手札とかえる?</p>
        <div className="trades">
          {view.players
            .filter((p) => p.id !== view.you && !p.waiting && p.place === null)
            .map((p) => (
              <button type="button" key={p.id} className="btn" onClick={() => onSend({ t: "swap", to: p.id })}>
                {p.avatar} {p.name} <small>{p.cards}枚</small>
              </button>
            ))}
        </div>
      </>
    );

  const play = chosen.length ? resolvePlay(chosen, field, table.hand.length) : null;
  const legal = Array.isArray(play);
  const left = table.hand.length - chosen.length;
  const submit = (color?: (typeof COLORS)[number]) =>
    onSend({ t: "play", cards: [...chosen], color, call: armed });

  if (choosingColor && legal)
    return (
      <>
        <p className="prompt">何色にする?</p>
        <div className="colors">
          {COLORS.map((c) => (
            <button
              type="button"
              key={c}
              data-color={c}
              aria-label={COLOR_NAMES[c]}
              onClick={() => submit(c)}
            >
              <span>{COLOR_MARKS[c]}</span>
              {COLOR_NAMES[c]}
            </button>
          ))}
        </div>
      </>
    );

  const { penalty, drawn } = table;
  const refused = typeof play === "string" ? WHY[play] : null;
  const prompt =
    refused ??
    (mode === "jumpIn"
      ? "同じカードを持ってる! 割り込める"
      : penalty
        ? stuck
          ? `+${penalty.count} をくらった…`
          : `+${penalty.count}! 重ねて次へ回せる`
        : drawn !== null
          ? "引いたカードが出せる!"
          : stuck
            ? "出せるカードがない… 1枚引こう"
            : "あなたの番!");
  // The last card needs no colour, so do not hold up the finish.
  const needsColor = legal && isWild(chosen[0]) && left > 0;
  const trading = field.rules.sevenZero && legal && (valueOf(chosen[0]) === 7 || valueOf(chosen[0]) === 0);
  return (
    <>
      <p className="prompt" data-warn={refused !== null}>
        {prompt}
      </p>
      {field.rules.call && legal && left === 1 && !trading && (
        <button type="button" className="arm" aria-pressed={armed} onClick={() => onArm(!armed)}>
          {armed ? "「ラスイチ!」と言って出す" : "「ラスイチ!」を言う?"}
        </button>
      )}
      <div className="buttons">
        {mode === "turn" &&
          (drawn !== null ? (
            <button type="button" className="btn btn-pass" onClick={() => onSend({ t: "pass" })}>
              出さない
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-pass"
              data-stuck={stuck}
              onClick={() => onSend({ t: "draw" })}
            >
              {penalty ? `${penalty.count}枚引く` : "引く"}
            </button>
          ))}
        {mode === "turn" && penalty?.challengeable && (
          <button type="button" className="btn btn-dare" onClick={() => onSend({ t: "challenge" })}>
            チャレンジ!
          </button>
        )}
        <button
          type="button"
          className="btn btn-go"
          disabled={!legal}
          onClick={() => (needsColor ? onChooseColor(true) : submit())}
        >
          {mode === "jumpIn" ? "割り込む!" : chosen.length > 1 ? `${chosen.length}枚 出す!` : "出す!"}
        </button>
      </div>
    </>
  );
}

/** Burns down to the turn limit. */
function Fuse({ ms }: { ms: number }) {
  const [length] = useState(Math.max(0, ms));
  const [urgent, setUrgent] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setUrgent(true), Math.max(0, length - 6000));
    return () => clearTimeout(timer);
  }, [length]);
  return (
    <div className="fuse" data-urgent={urgent} style={{ "--ms": `${length}ms` } as CSSProperties} />
  );
}
