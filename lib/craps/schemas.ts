import { z } from 'zod';

export const ROOM_ID_REGEX = /^[A-Z0-9]{6}$/;

export const RoomIdSchema = z.string().regex(ROOM_ID_REGEX, 'Invalid room code');

export const BetTypeSchema = z.enum([
  'pass',
  'dont_pass',
  'pass_odds',
  'dont_pass_odds',
  'come',
  'dont_come',
  'place_4',
  'place_5',
  'place_6',
  'place_8',
  'place_9',
  'place_10',
  'field',
  'hard_4',
  'hard_6',
  'hard_8',
  'hard_10',
  'any_7',
  'any_craps',
  'horn',
  'bonus_small',
  'bonus_tall',
  'bonus_all',
]);
export type BetType = z.infer<typeof BetTypeSchema>;

export const BetCategorySchema = z.enum([
  'passLine',
  'come',
  'place',
  'field',
  'hardways',
  'props',
  'bonuses',
]);
export type BetCategory = z.infer<typeof BetCategorySchema>;

export const BET_TYPE_TO_CATEGORY: Record<BetType, BetCategory> = {
  pass: 'passLine',
  dont_pass: 'passLine',
  pass_odds: 'passLine',
  dont_pass_odds: 'passLine',
  come: 'come',
  dont_come: 'come',
  place_4: 'place',
  place_5: 'place',
  place_6: 'place',
  place_8: 'place',
  place_9: 'place',
  place_10: 'place',
  field: 'field',
  hard_4: 'hardways',
  hard_6: 'hardways',
  hard_8: 'hardways',
  hard_10: 'hardways',
  any_7: 'props',
  any_craps: 'props',
  horn: 'props',
  bonus_small: 'bonuses',
  bonus_tall: 'bonuses',
  bonus_all: 'bonuses',
};

export const BET_LABELS: Record<BetType, string> = {
  pass: 'Pass Line',
  dont_pass: "Don't Pass",
  pass_odds: 'Pass Odds',
  dont_pass_odds: "Don't Pass Odds",
  come: 'Come',
  dont_come: "Don't Come",
  place_4: 'Place 4',
  place_5: 'Place 5',
  place_6: 'Place 6',
  place_8: 'Place 8',
  place_9: 'Place 9',
  place_10: 'Place 10',
  field: 'Field',
  hard_4: 'Hard 4',
  hard_6: 'Hard 6',
  hard_8: 'Hard 8',
  hard_10: 'Hard 10',
  any_7: 'Any 7',
  any_craps: 'Any Craps',
  horn: 'Horn',
  bonus_small: 'All Small',
  bonus_tall: 'All Tall',
  bonus_all: "Make 'Em All",
};

export const PLAYER_COLORS = [
  '#2563eb', // blue
  '#f59e0b', // amber
  '#e11d48', // rose
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#f97316', // orange
  '#ec4899', // pink
  '#14b8a6', // teal
] as const;

export const EnabledBetsSchema = z.object({
  passLine: z.boolean(),
  come: z.boolean(),
  place: z.boolean(),
  field: z.boolean(),
  hardways: z.boolean(),
  props: z.boolean(),
  bonuses: z.boolean(),
});
export type EnabledBets = z.infer<typeof EnabledBetsSchema>;

export const DEFAULT_ENABLED_BETS: EnabledBets = {
  passLine: true,
  come: true,
  place: true,
  field: true,
  hardways: true,
  props: true,
  bonuses: true,
};

export const RotationModeSchema = z.enum(['rotating', 'designated']);
export type RotationMode = z.infer<typeof RotationModeSchema>;

export const HouseModeSchema = z.enum(['bank', 'rotating', 'designated']);
export type HouseMode = z.infer<typeof HouseModeSchema>;

export const TableSettingsSchema = z.object({
  minBet: z.number().int().min(1).max(10_000),
  defaultBuyIn: z.number().int().min(10).max(1_000_000),
  shooterMode: RotationModeSchema,
  houseMode: HouseModeSchema,
  designatedShooterId: z.string().nullable(),
  designatedHouseId: z.string().nullable(),
  enabledBets: EnabledBetsSchema,
});
export type TableSettings = z.infer<typeof TableSettingsSchema>;

export const PlayerStatusSchema = z.enum(['pending', 'seated', 'rejected']);
export type PlayerStatus = z.infer<typeof PlayerStatusSchema>;

export const PlayerSchema = z.object({
  id: z.string().min(1).max(64),
  nickname: z.string().trim().min(1).max(24),
  seat: z.number().int().min(1).max(8),
  status: PlayerStatusSchema,
  bankroll: z.number().int(),
  totalBuyIn: z.number().int().min(0),
  color: z.string().min(4).max(16),
  isHost: z.boolean(),
  joinedAt: z.string(),
});
export type Player = z.infer<typeof PlayerSchema>;

export const BetSchema = z.object({
  id: z.string().min(1),
  playerId: z.string().min(1),
  type: BetTypeSchema,
  amount: z.number().int().min(1),
  comePoint: z.number().int().nullable().optional(),
});
export type Bet = z.infer<typeof BetSchema>;

export const PlayerRollSummarySchema = z.object({
  playerId: z.string(),
  nickname: z.string(),
  color: z.string(),
  profit: z.number().int(),
  returned: z.number().int(),
  details: z.array(z.string()),
});
export type PlayerRollSummary = z.infer<typeof PlayerRollSummarySchema>;

export const GamePhaseSchema = z.enum(['come_out', 'point']);
export type GamePhase = z.infer<typeof GamePhaseSchema>;

export const RollRecordSchema = z.object({
  id: z.string(),
  rollNumber: z.number().int().min(1),
  die1: z.number().int().min(1).max(6),
  die2: z.number().int().min(1).max(6),
  total: z.number().int().min(2).max(12),
  isHard: z.boolean(),
  shooterId: z.string(),
  shooterName: z.string(),
  callout: z.string(),
  phaseBefore: GamePhaseSchema,
  pointBefore: z.number().int().nullable(),
  phaseAfter: GamePhaseSchema,
  pointAfter: z.number().int().nullable(),
  houseDelta: z.number().int(),
  playerSummaries: z.array(PlayerRollSummarySchema),
  timestamp: z.string(),
});
export type RollRecord = z.infer<typeof RollRecordSchema>;

export const BonusProgressSchema = z.object({
  smallHit: z.array(z.number().int()),
  tallHit: z.array(z.number().int()),
});
export type BonusProgress = z.infer<typeof BonusProgressSchema>;

export const CrapsRoomSchema = z.object({
  roomId: RoomIdSchema,
  name: z.string().trim().min(1).max(48),
  hostId: z.string().min(1),
  version: z.number().int().min(1),
  phase: GamePhaseSchema,
  point: z.number().int().nullable(),
  shooterId: z.string().min(1),
  housePlayerId: z.string().nullable(),
  houseNet: z.number().int(),
  settings: TableSettingsSchema,
  players: z.array(PlayerSchema),
  bets: z.array(BetSchema),
  bonusProgress: BonusProgressSchema,
  lastRoll: RollRecordSchema.nullable(),
  rollHistory: z.array(RollRecordSchema),
  activityLog: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CrapsRoom = z.infer<typeof CrapsRoomSchema>;

export const CreateRoomInputSchema = z.object({
  hostId: z.string().trim().min(1).max(64),
  nickname: z.string().trim().min(1).max(24),
  tableName: z.string().trim().min(1).max(48).optional(),
  minBet: z.number().int().min(1).max(10_000).optional(),
  defaultBuyIn: z.number().int().min(10).max(1_000_000).optional(),
  shooterMode: RotationModeSchema.optional(),
  houseMode: HouseModeSchema.optional(),
  enabledBets: EnabledBetsSchema.partial().optional(),
});
export type CreateRoomInput = z.infer<typeof CreateRoomInputSchema>;

const ForcedDiceSchema = z.tuple([
  z.number().int().min(1).max(6),
  z.number().int().min(1).max(6),
]);

export const RoomActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('request_join'),
    playerId: z.string().trim().min(1).max(64),
    nickname: z.string().trim().min(1).max(24),
    seat: z.number().int().min(1).max(8),
    buyIn: z.number().int().min(10).max(1_000_000),
  }),
  z.object({
    kind: z.literal('approve_player'),
    actorId: z.string().min(1),
    targetPlayerId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('reject_player'),
    actorId: z.string().min(1),
    targetPlayerId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('kick_player'),
    actorId: z.string().min(1),
    targetPlayerId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('adjust_chips'),
    actorId: z.string().min(1),
    targetPlayerId: z.string().min(1),
    delta: z.number().int().min(-100_000).max(100_000),
  }),
  z.object({
    kind: z.literal('update_settings'),
    actorId: z.string().min(1),
    settings: z.object({
      minBet: z.number().int().min(1).max(10_000).optional(),
      defaultBuyIn: z.number().int().min(10).max(1_000_000).optional(),
      shooterMode: RotationModeSchema.optional(),
      houseMode: HouseModeSchema.optional(),
      designatedShooterId: z.string().nullable().optional(),
      designatedHouseId: z.string().nullable().optional(),
      enabledBets: EnabledBetsSchema.partial().optional(),
    }),
  }),
  z.object({
    kind: z.literal('place_bet'),
    actorId: z.string().min(1),
    betType: BetTypeSchema,
    amount: z.number().int().min(1).max(1_000_000),
  }),
  z.object({
    kind: z.literal('remove_bet'),
    actorId: z.string().min(1),
    betType: BetTypeSchema,
  }),
  z.object({
    kind: z.literal('clear_bets'),
    actorId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('dealer_command'),
    actorId: z.string().min(1),
    command: z.string().trim().min(1).max(200),
  }),
  z.object({
    kind: z.literal('roll_dice'),
    actorId: z.string().min(1),
    forcedDice: ForcedDiceSchema.optional(),
  }),
  z.object({
    kind: z.literal('pass_dice'),
    actorId: z.string().min(1),
    nextShooterId: z.string().optional(),
  }),
]);
export type RoomAction = z.infer<typeof RoomActionSchema>;
