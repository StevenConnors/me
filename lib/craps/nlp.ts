import type { BetType } from './schemas';

export type DealerOperation =
  | { kind: 'place'; betType: BetType; amount: number }
  | { kind: 'remove'; betType: BetType }
  | { kind: 'press'; betType: BetType }
  | { kind: 'clear_all' }
  | { kind: 'roll' };

export type DealerParseResult =
  | { ok: true; operations: DealerOperation[]; summary: string }
  | { ok: false; error: string };

const WORD_NUMBERS: Record<string, number> = {
  a: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  twentyfive: 25,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  seventyfive: 75,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  nickel: 5,
  dime: 10,
  quarter: 25,
};

function normalizeSpokenNumbers(input: string): string {
  let text = input
    .toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[$€£,.!?]/g, ' ')
    .replace(/\bdollars?\b|\bbucks?\b|\bchips?\b/g, ' ')
    .replace(/\bfor\s+me\b|\bplease\b|\boh\b|\bhey\s+dealer\b|\bdealer\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Compound tens + ones like "twenty five" -> "25", "thirty five" -> "35"
  text = text.replace(
    /\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(one|two|three|four|five|six|seven|eight|nine)\b/g,
    (_, tens: string, ones: string) =>
      String((WORD_NUMBERS[tens] ?? 0) + (WORD_NUMBERS[ones] ?? 0)),
  );

  // "two hundred" -> "200", "a hundred" -> "100"
  text = text.replace(
    /\b(a|one|two|three|four|five|six|seven|eight|nine|ten)\s+hundred\b/g,
    (_, mult: string) => String((WORD_NUMBERS[mult] ?? 1) * 100),
  );

  // "a nickel" -> "5", "a quarter" -> "25"
  text = text.replace(
    /\b(?:a\s+)?(nickel|dime|quarter)\b/g,
    (_, coin: string) => String(WORD_NUMBERS[coin] ?? 5),
  );

  // Replace standalone number words (except "a" which is too generic)
  text = text.replace(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)\b/g,
    (word) => String(WORD_NUMBERS[word] ?? word),
  );

  return text.replace(/\s+/g, ' ').trim();
}

const PLACE_MAP: Record<number, BetType> = {
  4: 'place_4',
  5: 'place_5',
  6: 'place_6',
  8: 'place_8',
  9: 'place_9',
  10: 'place_10',
};

const HARD_MAP: Record<number, BetType> = {
  4: 'hard_4',
  6: 'hard_6',
  8: 'hard_8',
  10: 'hard_10',
};

function parseSingleClause(rawClause: string, defaultAmount: number): DealerParseResult {
  const text = normalizeSpokenNumbers(rawClause);
  if (!text) {
    return { ok: false, error: 'Empty command.' };
  }

  // Roll command
  if (/^(roll|roll\s+dice|shoot|throw\s+dice|roll\s+em)$/.test(text)) {
    return { ok: true, operations: [{ kind: 'roll' }], summary: 'Roll the dice' };
  }

  // Clear all bets (only when the whole clause has no specific bet target)
  if (
    /^(?:(?:clear|pull|remove|cancel|take\s+down)\s+(?:all(?:\s+(?:of\s+)?my)?(?:\s+bets?)?|(?:my\s+)?bets|everything)|take\s+everything\s+down)$/.test(
      text,
    )
  ) {
    return {
      ok: true,
      operations: [{ kind: 'clear_all' }],
      summary: 'Clear all active bets',
    };
  }

  // Take down / remove specific bet
  if (/\b(take\s+down|remove|pull|turn\s+off|cancel|clear)\b/.test(text)) {
    const target = detectTargetBet(text);
    if (!target) {
      return {
        ok: false,
        error: `Couldn't tell which bet to take down from "${rawClause}".`,
      };
    }
    return {
      ok: true,
      operations: [{ kind: 'remove', betType: target }],
      summary: `Take down ${target}`,
    };
  }

  // Press existing bet
  if (/\bpress\b/.test(text)) {
    const target = detectTargetBet(text);
    if (!target) {
      return {
        ok: false,
        error: `Couldn't tell which bet to press from "${rawClause}". Try "press 6" or "press hard 8".`,
      };
    }
    return {
      ok: true,
      operations: [{ kind: 'press', betType: target }],
      summary: `Press ${target}`,
    };
  }

  // Multi-bet shortcuts: "60 across" / "10 each across" / "44 inside" / "all hardways 10" / "ats 10"
  if (/\bacross\b/.test(text) && !/\bbonus/.test(text)) {
    const numMatch = text.match(/\b(\d+)\b/);
    const num = numMatch ? Number.parseInt(numMatch[1], 10) : defaultAmount;
    const isEach = /\beach\b/.test(text);
    const perNumber = isEach ? num : Math.max(1, Math.floor(num / 6));
    const types: BetType[] = [
      'place_4',
      'place_5',
      'place_6',
      'place_8',
      'place_9',
      'place_10',
    ];
    return {
      ok: true,
      operations: types.map((betType) => ({ kind: 'place', betType, amount: perNumber })),
      summary: `Place $${perNumber} each across (4, 5, 6, 8, 9, 10)`,
    };
  }

  if (/\binside\b/.test(text)) {
    const numMatch = text.match(/\b(\d+)\b/);
    const num = numMatch ? Number.parseInt(numMatch[1], 10) : defaultAmount;
    const isEach = /\beach\b/.test(text);
    const perNumber = isEach ? num : Math.max(1, Math.floor(num / 4));
    const types: BetType[] = ['place_5', 'place_6', 'place_8', 'place_9'];
    return {
      ok: true,
      operations: types.map((betType) => ({ kind: 'place', betType, amount: perNumber })),
      summary: `Place $${perNumber} each inside (5, 6, 8, 9)`,
    };
  }

  if (/\ball\s+hard(?:way)?s?\b|\bhardways\b/.test(text)) {
    const numMatch = text.match(/\b(\d+)\b/);
    const amount = numMatch ? Number.parseInt(numMatch[1], 10) : defaultAmount;
    const types: BetType[] = ['hard_4', 'hard_6', 'hard_8', 'hard_10'];
    return {
      ok: true,
      operations: types.map((betType) => ({ kind: 'place', betType, amount })),
      summary: `Place $${amount} on all hardways`,
    };
  }

  if (/\bats\b|\ball\s+tall\s+small\b|\bbonuses\b/.test(text)) {
    const numMatch = text.match(/\b(\d+)\b/);
    const amount = numMatch ? Number.parseInt(numMatch[1], 10) : defaultAmount;
    const types: BetType[] = ['bonus_small', 'bonus_tall', 'bonus_all'];
    return {
      ok: true,
      operations: types.map((betType) => ({ kind: 'place', betType, amount })),
      summary: `Place $${amount} each on Small, Tall, and All`,
    };
  }

  // Hardway single: "10 hard 8", "hard 8 for 10", "put 15 on hard 6"
  const hardAfter = text.match(/\bhard(?:way)?\s+(4|6|8|10)\b/);
  if (hardAfter) {
    const hardNum = Number.parseInt(hardAfter[1], 10);
    const betType = HARD_MAP[hardNum];
    const remaining = text.replace(hardAfter[0], ' ');
    const amtMatch = remaining.match(/\b(\d+)\b/);
    const amount = amtMatch ? Number.parseInt(amtMatch[1], 10) : defaultAmount;
    if (betType && amount > 0) {
      return {
        ok: true,
        operations: [{ kind: 'place', betType, amount }],
        summary: `Place $${amount} on Hard ${hardNum}`,
      };
    }
  }

  // Named non-numeric bets
  const namedPatterns: Array<{ pattern: RegExp; betType: BetType; label: string }> = [
    {
      pattern: /\b(don'?t\s+pass\s+odds|dont\s+pass\s+odds|lay\s+odds)\b/,
      betType: 'dont_pass_odds',
      label: "Don't Pass Odds",
    },
    {
      pattern: /\b(pass\s+odds|behind\s+(?:the\s+)?pass|take\s+odds|\bodds\b)\b/,
      betType: 'pass_odds',
      label: 'Pass Odds',
    },
    {
      pattern: /\b(don'?t\s+pass|dont\s+pass)\b/,
      betType: 'dont_pass',
      label: "Don't Pass",
    },
    {
      pattern: /\b(pass\s+line|\bpass\b)\b/,
      betType: 'pass',
      label: 'Pass Line',
    },
    {
      pattern: /\b(don'?t\s+come|dont\s+come)\b/,
      betType: 'dont_come',
      label: "Don't Come",
    },
    {
      pattern: /\bcome\b/,
      betType: 'come',
      label: 'Come',
    },
    {
      pattern: /\bfield\b/,
      betType: 'field',
      label: 'Field',
    },
    {
      pattern: /\b(any\s+7|any\s+seven|big\s+red)\b/,
      betType: 'any_7',
      label: 'Any 7',
    },
    {
      pattern: /\b(any\s+craps|crap\s+check|\bcraps\b)\b/,
      betType: 'any_craps',
      label: 'Any Craps',
    },
    {
      pattern: /\bhorn\b/,
      betType: 'horn',
      label: 'Horn',
    },
    {
      pattern: /\b(all\s+small|\bsmall\b)\b/,
      betType: 'bonus_small',
      label: 'All Small',
    },
    {
      pattern: /\b(all\s+tall|\btall\b)\b/,
      betType: 'bonus_tall',
      label: 'All Tall',
    },
    {
      pattern: /\b(make\s+em\s+all|make\s+'em\s+all|\ball\s+bonus\b|\bon\s+all\b)\b/,
      betType: 'bonus_all',
      label: "Make 'Em All",
    },
  ];

  for (const { pattern, betType, label } of namedPatterns) {
    const match = text.match(pattern);
    if (match) {
      const remaining = text.replace(match[0], ' ');
      const amtMatch = remaining.match(/\b(\d+)\b/);
      const amount = amtMatch ? Number.parseInt(amtMatch[1], 10) : defaultAmount;
      if (amount > 0) {
        return {
          ok: true,
          operations: [{ kind: 'place', betType, amount }],
          summary: `Place $${amount} on ${label}`,
        };
      }
    }
  }

  // Place bets by number:
  // "put 30 on 4", "30 on the 4", "bet 24 on 6", "30 on 4 and 10"
  const amountOnTarget = text.match(
    /\b(\d+)\s+(?:on|for|to)\s+(?:the\s+)?(4|5|6|8|9|10)\b/,
  );
  if (amountOnTarget) {
    const amount = Number.parseInt(amountOnTarget[1], 10);
    const pointNum = Number.parseInt(amountOnTarget[2], 10);
    const betType = PLACE_MAP[pointNum];
    if (betType && amount > 0) {
      return {
        ok: true,
        operations: [{ kind: 'place', betType, amount }],
        summary: `Place $${amount} on Place ${pointNum}`,
      };
    }
  }

  // "place 6 for 30", "4 for 25", "buy 10 for 50"
  const targetForAmount = text.match(
    /\b(?:place|buy|bet)?\s*(?:the\s+)?(4|5|6|8|9|10)\s+(?:for|at|with)\s+(\d+)\b/,
  );
  if (targetForAmount) {
    const pointNum = Number.parseInt(targetForAmount[1], 10);
    const amount = Number.parseInt(targetForAmount[2], 10);
    const betType = PLACE_MAP[pointNum];
    if (betType && amount > 0) {
      return {
        ok: true,
        operations: [{ kind: 'place', betType, amount }],
        summary: `Place $${amount} on Place ${pointNum}`,
      };
    }
  }

  // "place 30 4" or "put 30 6"
  const verbAmountTarget = text.match(/\b(?:put|place|bet)\s+(\d+)\s+(4|5|6|8|9|10)\b/);
  if (verbAmountTarget) {
    const amount = Number.parseInt(verbAmountTarget[1], 10);
    const pointNum = Number.parseInt(verbAmountTarget[2], 10);
    const betType = PLACE_MAP[pointNum];
    if (betType && amount > 0) {
      return {
        ok: true,
        operations: [{ kind: 'place', betType, amount }],
        summary: `Place $${amount} on Place ${pointNum}`,
      };
    }
  }

  return {
    ok: false,
    error: `Didn't understand "${rawClause}". Try "put 30 on 4", "25 pass line", "10 hard 8", "15 field", or "60 across".`,
  };
}

function detectTargetBet(text: string): BetType | null {
  const hardMatch = text.match(/\bhard(?:way)?\s+(4|6|8|10)\b/);
  if (hardMatch) {
    return HARD_MAP[Number.parseInt(hardMatch[1], 10)] ?? null;
  }
  if (/\bdon'?t\s+pass\s+odds\b|\bdont\s+pass\s+odds\b/.test(text)) return 'dont_pass_odds';
  if (/\bpass\s+odds\b|\bodds\b/.test(text)) return 'pass_odds';
  if (/\bdon'?t\s+pass\b|\bdont\s+pass\b/.test(text)) return 'dont_pass';
  if (/\bpass\b/.test(text)) return 'pass';
  if (/\bdon'?t\s+come\b|\bdont\s+come\b/.test(text)) return 'dont_come';
  if (/\bcome\b/.test(text)) return 'come';
  if (/\bfield\b/.test(text)) return 'field';
  if (/\bany\s+7\b|\bany\s+seven\b/.test(text)) return 'any_7';
  if (/\bany\s+craps\b|\bcraps\b/.test(text)) return 'any_craps';
  if (/\bhorn\b/.test(text)) return 'horn';
  if (/\bsmall\b/.test(text)) return 'bonus_small';
  if (/\btall\b/.test(text)) return 'bonus_tall';
  if (/\b(make\s+'?em\s+all|all\s+bonus|bonus\s+all)\b/.test(text)) return 'bonus_all';

  const placeMatch = text.match(/\b(4|5|6|8|9|10)\b/);
  if (placeMatch) {
    return PLACE_MAP[Number.parseInt(placeMatch[1], 10)] ?? null;
  }

  if (/\ball\b/.test(text) && !/\ball\s+(?:of\s+)?(?:my\s+)?bets?\b/.test(text)) {
    return 'bonus_all';
  }
  return null;
}

/**
 * Parses natural-language / spoken craps commands, including compound commands
 * separated by "and" or commas (e.g. "put 30 on 4 and 25 on pass line").
 */
export function parseDealerCommand(
  rawInput: string,
  defaultAmount = 10,
): DealerParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Say or type a bet, like "put 30 on 4".' };
  }

  // Split compound clauses on "," or " and " unless it's the ATS combo phrase "all tall and small"
  const clauses = /\ball\s+tall\s+(?:and\s+)?small\b/i.test(trimmed)
    ? [trimmed]
    : trimmed
        .split(/\s*(?:,|;|\band\b)\s*/i)
        .map((c) => c.trim())
        .filter((c) => normalizeSpokenNumbers(c).length > 0);

  if (clauses.length === 0) {
    return { ok: false, error: 'Say or type a bet, like "put 30 on 4".' };
  }

  const operations: DealerOperation[] = [];
  const summaries: string[] = [];

  for (const clause of clauses) {
    const parsed = parseSingleClause(clause, defaultAmount);
    if (!parsed.ok) {
      return parsed;
    }
    operations.push(...parsed.operations);
    summaries.push(parsed.summary);
  }

  return {
    ok: true,
    operations,
    summary: summaries.join('; '),
  };
}
