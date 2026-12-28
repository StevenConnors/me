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
  'raise 50 60','raise twenty zero','raise five hundred','call me','raise one and two'])(
  'rejects "%s" without substituting another bet', text => {
    expect(spokenBet(text, facingBet)).toBeTypeOf('string');
  },
);
