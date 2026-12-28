import { z } from 'zod';
import { id } from './schemas';

const peer = z.string().regex(/^[a-f0-9]{64}$/);
const generation = z.int().nonnegative();
const description = z.object({type: z.enum(['offer', 'answer', 'restart']), sdp: z.string().max(16000), generation});
const session = {id, session: z.uuid()};
export const voiceRequest = z.discriminatedUnion('kind', [
  z.object({...session, kind: z.literal('join')}),
  z.object({...session, kind: z.literal('leave')}),
  z.object({...session, kind: z.literal('sync'),
    signals: z.array(z.object({to: peer, description})).max(5).optional(),
    received: z.array(z.object({from: peer, generation})).max(5),
  }),
]);

export const voiceResponse = z.object({
  me: peer,
  peers: z.array(z.object({id: peer, name: z.string(), description: description.optional()})),
  relay: z.object({urls: z.string(), username: z.string(), credential: z.string()}).optional(),
});
export type Signal = z.infer<typeof description>;
export type VoiceState = z.infer<typeof voiceResponse>;
