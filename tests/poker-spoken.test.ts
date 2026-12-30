import { expect, it } from 'vitest';
import { spokenBet } from '@/lib/poker/spoken';

const facingBet = {call: 2, min: 4, max: 200};

it.each(['raise fifty', 'Raise to $50.', 'raise 50 dollars', 'raise $50.00', 'bet fifty chips'])(
  'treats "%s" as a total', text => {
    expect(spokenBet(text, facingBet)).toEqual({kind:'raise', to:50});
  },
);

it('uses the whole amount and respects check and pot-limit restrictions', () => {
  expect(spokenBet('raise a hundred', facingBet)).toEqual({kind:'raise', to:100});
  expect(spokenBet('raise a hundred and fifty', facingBet)).toEqual({kind:'raise', to:150});
  expect(spokenBet('raise one hundred and twenty-five', facingBet)).toEqual({kind:'raise', to:125});
  expect(spokenBet('check', {...facingBet, call:0})).toEqual({kind:'call'});
  expect(spokenBet('raise ten', {...facingBet, max:6})).toBeTypeOf('string');
  expect(spokenBet('raise 50', {min:0,max:0,call:2})).toBeTypeOf('string');
});

it.each(['check','do not fold','fold or call','raise','raise three','raise $10.50','raise by five',
  'raise 50 60','raise twenty zero','raise five hundred','call me','raise one and two',
  'I might call','maybe I call','should I call?','call?','alright maybe fold','I would call'])(
  'rejects "%s" without substituting another bet', text => {
    expect(spokenBet(text, facingBet)).toBeTypeOf('string');
  },
);

it.each([
  ['alright I call', {kind:'call'}],
  ['Okay, I\'ll call!', {kind:'call'}],
  ['um yeah call', {kind:'call'}],
  ['alright, fold', {kind:'fold'}],
  ['okay I\'m out', {kind:'fold'}],
  ['fine I\'m going to fold', {kind:'fold'}],
  ['alright raise 50', {kind:'raise', to:50}],
  ['let\'s make it fifty', {kind:'raise', to:50}],
  ['okay, make it $50.', {kind:'raise', to:50}],
] as const)('accepts conversational "%s"', (text, expected) => {
  expect(spokenBet(text, facingBet)).toEqual(expected);
});

it('handles conversational check and rejects ambiguous all-in without substituting a partial bet', () => {
  expect(spokenBet('alright I\'ll check', {...facingBet, call:0})).toEqual({kind:'call'});
  expect(spokenBet('alright I\'ll check', facingBet)).toBeTypeOf('string');
  expect(spokenBet('all in', facingBet)).toBeTypeOf('string');
  expect(spokenBet('alright I\'m all-in!', facingBet)).toBeTypeOf('string');
  expect(spokenBet('all in', {call:20, min:0, max:0})).toBeTypeOf('string');
});
