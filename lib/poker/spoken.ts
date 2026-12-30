import type { limits } from './engine';

const units = ['one','two','three','four','five','six','seven','eight','nine'];
const small = [...units,'ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const tens = ['twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];

const LEADING_FILLER = /^(?:(?:alright|all right|okay|ok|well|uh|um|yeah|yes|fine|sure|hmm|so|let'?s)[,\s]+)+/;
const SUBJECT_PREFIX = /^(?:i'?ll|i will|i'?m going to|i am going to|i'?m gonna|gonna|i) /;

function spokenAmount(text: string): number {
  if (/^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.00)?$/.test(text)) {
    return Number(text.replace(/[$,]/g, ''));
  }
  const words = text.split(/[ -]/);
  let total = 0;
  for (const scale of ['thousand','hundred']) {
    if (words[1] !== scale) continue;
    const digit = words[0] === 'a' ? 1 : units.indexOf(words[0]) + 1;
    if (!digit) return 0;
    total += digit * (scale === 'thousand' ? 1000 : 100);
    words.splice(0, 2);
  }
  if (!words.length) return total;
  if (total && words[0] === 'and') words.shift();
  const value = small.indexOf(words[0]) + 1;
  if (words.length === 1 && value) return total + value;
  const ten = tens.indexOf(words[0]);
  if (ten < 0) return 0;
  total += (ten + 2) * 10;
  if (words.length === 1) return total;
  const unit = units.indexOf(words[1]) + 1;
  return words.length === 2 && unit ? total + unit : 0;
}

export type Bet = {kind:'call' | 'fold'} | {kind:'raise'; to:number};

export function spokenBet(transcript: string, {call, min, max}: ReturnType<typeof limits>): Bet | string {
  const raw = transcript.trim();
  if (raw.includes('?')) return 'Try one command at a time';
  const normalized = raw
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(LEADING_FILLER, '');

  if (/^(?:i'?m|i am) out$/.test(normalized)) return {kind:'fold'};
  if (/^(?:(?:i'?m|i am) )?all[- ]in$/.test(normalized)) {
    if (min > 0 && max >= min) return {kind:'raise', to: max};
    if (call > 0) return {kind:'call'};
    return 'Raising unavailable';
  }

  const text = normalized.replace(SUBJECT_PREFIX, '');
  if (text === 'fold') return {kind:'fold'};
  if (text === 'call') return {kind:'call'};
  if (text === 'check') return call ? 'Call ' + call + ' or fold' : {kind:'call'};
  const match = /^(?:raise|bet|make it) (?:to )?(.+?)(?: dollars?| chips?)?$/.exec(text);
  if (!match) return 'Try one command at a time';
  if (!min) return 'Raising unavailable';
  const to = spokenAmount(match[1]);
  if (to < min || to > max) return 'Say a total from ' + min + ' to ' + max;
  return {kind:'raise', to};
}
