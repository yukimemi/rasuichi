export interface Rules {
  call: boolean;
  playDrawn: boolean;
  multi: boolean;
  stack: boolean;
  stackMix: boolean;
  jumpIn: boolean;
  sevenZero: boolean;
  drawUntil: boolean;
  challenge: boolean;
  symbolFinish: boolean;
  playOn: boolean;
}

export type RuleFlag = keyof Rules;

export const DEFAULT_RULES: Rules = {
  call: true,
  playDrawn: true,
  multi: true,
  stack: true,
  stackMix: false,
  jumpIn: false,
  sevenZero: false,
  drawUntil: false,
  challenge: false,
  symbolFinish: false,
  playOn: false,
};

export interface RuleInfo {
  key: RuleFlag;
  name: string;
  description: string;
  /** The rule does nothing unless this holds. */
  needs?: (rules: Rules) => boolean;
}

export const RULE_GROUPS: { title: string; rules: RuleInfo[] }[] = [
  {
    title: "定番",
    rules: [
      { key: "call", name: "ラスイチ宣言", description: "残り1枚で言い忘れて、指摘されたら2枚引く" },
      { key: "stack", name: "ドロー重ね", description: "+2には+2、+4には+4を重ねて次の人へ回せる" },
      {
        key: "stackMix",
        name: "+2と+4をまぜて重ねる",
        description: "+2に+4も、+4に+2も重ねられる",
        needs: (r) => r.stack,
      },
      { key: "multi", name: "まとめ出し", description: "同じ数字や記号を何枚でも一度に出せる" },
      { key: "playDrawn", name: "引いてすぐ出し", description: "引いたカードが出せるなら、その場で出せる" },
    ],
  },
  {
    title: "もっと荒れるルール",
    rules: [
      { key: "jumpIn", name: "割り込み", description: "色も数字も同じカードなら、自分の番でなくても出せる" },
      { key: "sevenZero", name: "7で交換、0で回す", description: "7は誰かと、0は全員で手札を入れかえる" },
      { key: "drawUntil", name: "出せるまで引く", description: "出せるカードが来るまで引き続ける" },
      {
        key: "challenge",
        name: "チャレンジ",
        description: "場の色を持っているのに出した+4を見破れる。外すと2枚追加",
      },
    ],
  },
  {
    title: "勝敗",
    rules: [
      { key: "symbolFinish", name: "記号あがり禁止", description: "最後の1枚は数字でないと出せない" },
      { key: "playOn", name: "最後まで勝負", description: "1人あがっても、順位が決まるまで続ける" },
    ],
  },
];

const FLAGS = RULE_GROUPS.flatMap((g) => g.rules.map((r) => r.key));

/** Applies an untrusted patch, keeping only known keys with valid values. */
export function mergeRules(rules: Rules, patch: unknown): Rules {
  if (typeof patch !== "object" || patch === null) return rules;
  const input = patch as Record<string, unknown>;
  const next = { ...rules };
  for (const key of FLAGS) {
    const value = input[key];
    if (typeof value === "boolean") next[key] = value;
  }
  return next;
}
