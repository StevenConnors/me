import { z } from 'zod';

/** Group ids are unguessable because anyone holding the share link can start and settle bets. */
export const BetGroupIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/, 'Not a bet group link');

export const PersonNameSchema = z.string().trim().min(1, 'Enter your name').max(40);
export const BetSideSchema = z.enum(['over', 'under']);
export type BetSide = z.infer<typeof BetSideSchema>;
export const BetResultSchema = z.enum(['over', 'under', 'push']);
export type BetResult = z.infer<typeof BetResultSchema>;

export const MAX_STAKE_CENTS = 10_000_000;

export function parseStakeToCents(value: string): number | null {
  const match = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(value.trim().replace(/^\$/, ''));
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return cents > 0 && cents <= MAX_STAKE_CENTS ? cents : null;
}

export const STAKE_HINT = 'Enter a stake like 20 or 12.50';

/** Stakes arrive as typed text ("20", "12.50") and are stored as integer cents. */
const StakeInputSchema = z.string().max(12).transform((value, context) => {
  const cents = parseStakeToCents(value);
  if (cents === null) {
    context.addIssue({ code: 'custom', message: STAKE_HINT });
    return z.NEVER;
  }
  return cents;
});

const SideLabelSchema = z.string().trim().min(1, 'Name both sides').max(24);
const BetTitleSchema = z.string().trim().min(1, 'Say what the bet is').max(120);
const BetLineSchema = z.string().trim().max(60);
const ReasonSchema = z.string().trim().max(280, 'Keep the reason under 280 characters');
const VersionSchema = z.number().int().nonnegative();

export const WagerSchema = z.object({
  id: z.string().uuid(),
  name: PersonNameSchema,
  side: BetSideSchema,
  stakeCents: z.number().int().positive().max(MAX_STAKE_CENTS),
  placedAt: z.date(),
}).strict();
export type Wager = z.infer<typeof WagerSchema>;

export const BetOutcomeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open') }).strict(),
  z.object({ kind: z.literal('settled'), result: BetResultSchema, reason: ReasonSchema.nullable(), settledAt: z.date() }).strict(),
]);
export type BetOutcome = z.infer<typeof BetOutcomeSchema>;

export const BetGroupRecordSchema = z.object({
  _id: BetGroupIdSchema,
  schemaVersion: z.literal(1),
  name: z.string().trim().min(1).max(80),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type BetGroupRecord = z.infer<typeof BetGroupRecordSchema>;

export const SideLabelsSchema = z.object({ over: SideLabelSchema, under: SideLabelSchema }).strict()
  .refine((labels) => labels.over.toLocaleLowerCase() !== labels.under.toLocaleLowerCase(), 'Give the two sides different names');

export const BetRecordSchema = z.object({
  _id: z.string().uuid(),
  schemaVersion: z.literal(1),
  groupId: BetGroupIdSchema,
  title: BetTitleSchema,
  line: BetLineSchema.nullable(),
  sideLabels: SideLabelsSchema,
  createdBy: PersonNameSchema,
  wagers: z.array(WagerSchema),
  outcome: BetOutcomeSchema,
  version: VersionSchema,
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type BetRecord = z.infer<typeof BetRecordSchema>;

export const CreateBetGroupInputSchema = z.object({ name: z.string().trim().min(1, 'Name the group').max(80) }).strict();

export const CreateBetInputSchema = z.object({
  title: BetTitleSchema,
  line: BetLineSchema,
  sideLabels: SideLabelsSchema,
  createdBy: PersonNameSchema,
  openingWager: z.object({ side: BetSideSchema, stake: StakeInputSchema }).strict().nullable(),
}).strict();
export type CreateBetInput = z.infer<typeof CreateBetInputSchema>;

export const BetActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('join'), name: PersonNameSchema, side: BetSideSchema, stake: StakeInputSchema }).strict(),
  z.object({ action: z.literal('remove-wager'), wagerId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('settle'), result: BetResultSchema, reason: ReasonSchema, expectedVersion: VersionSchema }).strict(),
  z.object({ action: z.literal('reopen'), expectedVersion: VersionSchema }).strict(),
]);
export type BetAction = z.infer<typeof BetActionSchema>;

/** `?version=` on a delete, so a stale tab cannot remove a bet someone just changed. */
export const BetVersionParamSchema = z.string({ message: 'Provide the bet version' }).regex(/^\d{1,9}$/, 'Provide the bet version').transform(Number);

const WagerViewSchema = WagerSchema.omit({ placedAt: true }).extend({ placedAt: z.string() });
export const BetViewSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  line: z.string().nullable(),
  sideLabels: z.object({ over: z.string(), under: z.string() }),
  createdBy: z.string(),
  wagers: z.array(WagerViewSchema),
  outcome: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('open') }),
    z.object({ kind: z.literal('settled'), result: BetResultSchema, reason: z.string().nullable(), settledAt: z.string() }),
  ]),
  version: VersionSchema,
  createdAt: z.string(),
});
export type BetView = z.infer<typeof BetViewSchema>;

export function serializeBet(bet: BetRecord): BetView {
  return {
    id: bet._id,
    title: bet.title,
    line: bet.line,
    sideLabels: bet.sideLabels,
    createdBy: bet.createdBy,
    wagers: bet.wagers.map((wager) => ({ ...wager, placedAt: wager.placedAt.toISOString() })),
    outcome: bet.outcome.kind === 'open' ? bet.outcome : { ...bet.outcome, settledAt: bet.outcome.settledAt.toISOString() },
    version: bet.version,
    createdAt: bet.createdAt.toISOString(),
  };
}

export const BetGroupViewSchema = z.object({ id: BetGroupIdSchema, name: z.string() });
export type BetGroupView = z.infer<typeof BetGroupViewSchema>;
export const serializeBetGroup = (group: BetGroupRecord): BetGroupView => ({ id: group._id, name: group.name });
