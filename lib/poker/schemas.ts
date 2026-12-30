import { z } from 'zod';

const name = z.string().trim().min(1).max(14).regex(new RegExp('^[^\\p{Cc}\\p{Cf}]+$', 'u'));
export const id = z.string().regex(/^[a-f0-9]{24}$/);
const version = z.int().nonnegative();
const reaction = z.enum(['heart','laugh','wow','clap','fire']);
export type Reaction = z.infer<typeof reaction>;
const variant = z.enum(['holdem', 'omaha', 'bomb', 'double', 'pineapple', 'pineappleFlop']);
const profile = { name, avatar: z.int().min(0).max(5).optional() };
const queued = z.discriminatedUnion('kind', [
  z.object({kind:z.literal('checkFold')}),
  z.object({kind:z.literal('call'), amount:z.int().nonnegative()}),
  z.object({kind:z.literal('raise'), to:z.int().positive()}),
]);
export type Queued = z.infer<typeof queued>;

const readValidator = z.object({
  id, version, me:z.int().min(-1).max(7), queueRevision:version,
  chatCount:version, chatRevision:version, offline:z.array(z.boolean()).max(8),
  departures:z.int().min(0).max(8),
});
export type ReadValidator = z.infer<typeof readValidator>;

export const requestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('create'), ...profile, buyIn: z.int().min(20).max(500).optional(),
    levelMinutes: z.int().min(1).max(60).optional(),
    tournamentGame: variant.optional(),
  }),
  z.object({ kind: z.literal('join'), id, ...profile }),
  z.object({ kind: z.literal('read'), id, validator:readValidator.optional() }),
  z.object({ kind: z.literal('history'), id, number:z.int().positive() }),
  z.object({ kind: z.literal('react'), id, messageId:z.uuid(), reaction:reaction.nullable() }),
  z.object({
    kind: z.literal('chat'), id, messageId: z.uuid(),
    text: z.string().trim().min(1).max(240).regex(new RegExp('^[^\\p{Cc}]+$', 'u')),
  }),
  z.object({ kind: z.enum(['bot', 'remove', 'leave', 'return', 'rebuy', 'call', 'fold', 'peel']), id, version }),
  z.object({ kind: z.literal('deal'), variant, id, version }),
  z.object({ kind: z.literal('queue'), move: queued.nullable(), revision: version, id, version }),
  z.object({ kind: z.literal('run'), twice: z.boolean(), handNumber: z.int().positive(), id, version }),
  z.object({ kind: z.literal('show'), id, version, index: z.int().min(0).max(3).optional() }),
  z.object({ kind: z.literal('requestShow'), id, version, handNumber: z.int().positive(), target: z.int().min(0).max(7) }),
  z.object({ kind: z.literal('bounty'), id, version, pair: z.enum(['7-2', '6-9']), enabled: z.boolean() }),
  z.object({ kind: z.literal('raise'), to: z.int().positive(), id, version }),
  z.object({ kind: z.literal('discard'), index: z.int().min(0).max(2), id, version }),
]);

export type Command = z.infer<typeof requestSchema>;
export type Action = Exclude<Command, { kind: 'join' | 'create' | 'read' | 'chat' | 'history' | 'react' }>;
