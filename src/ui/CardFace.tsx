import {
  type Card,
  type Color,
  COLOR_MARKS,
  COLORS,
  colorOf,
  DRAW_TWO,
  REVERSE,
  SKIP,
  valueOf,
  WILD,
  WILD_FOUR,
} from "../game/cards.ts";

function Symbol({ value }: { value: number }) {
  switch (value) {
    case SKIP:
      return (
        <svg viewBox="0 0 24 24" className="glyph">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M6 18 18 6" />
        </svg>
      );
    case REVERSE:
      return (
        <svg viewBox="0 0 24 24" className="glyph">
          <path d="M4 9h14m-5-5 5 5-5 5M20 16H6m5-5-5 5 5 5" />
        </svg>
      );
    case DRAW_TWO:
      return "+2";
    case WILD_FOUR:
      return "+4";
    case WILD:
      return "色";
    default:
      return String(value);
  }
}

/** `tint` shows which colour a wild card was played as. */
export function CardFace({ card, tint }: { card: Card; tint?: Color }) {
  const value = valueOf(card);
  const color = colorOf(card);
  return (
    <span className="card" data-color={color ?? tint ?? "wild"} data-wild={color === null}>
      <span className="card-index">
        <b>
          <Symbol value={value} />
        </b>
        {color !== null && <i>{COLOR_MARKS[color]}</i>}
      </span>
      {color === null ? (
        <span className="card-quarters">
          {COLORS.map((c) => (
            <i key={c} data-color={c}>
              {COLOR_MARKS[c]}
            </i>
          ))}
        </span>
      ) : (
        <span className="card-pip">
          <Symbol value={value} />
        </span>
      )}
    </span>
  );
}
