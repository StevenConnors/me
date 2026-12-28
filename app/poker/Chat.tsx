import { useEffect, useRef, useState } from 'react';
import type { TableView } from '@/lib/poker/table';
import type { Reaction } from '@/lib/poker/schemas';
import { Avatar } from './Cards';
import s from './poker.module.css';

export type PostMessage = (message:
  | {kind:'chat'; messageId:string; text:string}
  | {kind:'react'; messageId:string; reaction:Reaction | null}
) => Promise<void>;

const choices: {id:Reaction; icon:string; label:string}[] = [
  {id:'heart',icon:'❤️',label:'Heart'}, {id:'laugh',icon:'😂',label:'Laugh'},
  {id:'wow',icon:'😮',label:'Wow'}, {id:'clap',icon:'👏',label:'Clap'}, {id:'fire',icon:'🔥',label:'Fire'},
];

function Reactions({message, post}: {message:TableView['chat']['messages'][number]; post:PostMessage}) {
  const [open,setOpen] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  async function react(id:Reaction) {
    setBusy(true);
    setError(false);
    try {
      await post({kind:'react',messageId:message.id,reaction:message.mine === id ? null : id});
      setOpen(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return <div className={s.reactions}>
    <button aria-expanded={open} aria-label={'React to ' + message.name} onClick={() => setOpen(!open)}>♡+</button>
    {choices.map(({id,icon,label}) => {
      const count = message.reactions?.[id];
      if (!open && !count) return null;
      return <button key={id} disabled={busy} aria-pressed={message.mine === id}
        aria-label={open ? label : label + ' ' + count} onClick={() => react(id)}>
        {icon}{!open && count}
      </button>;
    })}
    {error && <small role="alert">Reaction failed. Try again.</small>}
  </div>;
}

type Props = {
  room: TableView;
  open: boolean;
  toggle: () => void;
  postMessage: PostMessage;
};

const time = new Intl.DateTimeFormat(undefined, {hour: '2-digit', minute: '2-digit'});

export function Chat({room, open, toggle, postMessage}: Props) {
  const {count, messages} = room.chat;
  const [seen, setSeen] = useState(count);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const retryId = useRef<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const unread = count - seen;

  useEffect(() => {
    if (!open || !log.current) return;
    setSeen(count);
    log.current.scrollTop = log.current.scrollHeight;
  }, [open, count]);

  async function send() {
    if (!draft.trim() || sending) return;
    setSending(true);
    setFailed(false);
    try {
      retryId.current ??= crypto.randomUUID();
      await postMessage({kind:'chat',messageId:retryId.current,text:draft.trim()});
      setDraft('');
      retryId.current = null;
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  }

  return <>
    <button className={s.chatButton} aria-expanded={open} aria-label={unread ? 'Table chat, ' + unread + ' unread' : 'Table chat'}
      onClick={toggle}>
      <span className={s.bubble} aria-hidden="true" />
      {unread > 0 && <b>{unread > 99 ? '99+' : unread}</b>}
    </button>
    {open && <section className={s.chat} aria-label="Table chat" onKeyDown={event => {
      if (event.key === 'Escape') toggle();
    }}>
      <div className={s.messages} role="log" ref={log} aria-label="Messages">
        {!messages.length && <p>Say hello to the table</p>}
        {messages.map(message => <div className={s.message} key={message.id}>
          <Avatar index={message.avatar} />
          <div>
            <b>{message.name}</b> <small>{time.format(message.sentAt)}</small>
            <p dir="auto">{message.text}</p>
            <Reactions message={message} post={postMessage} />
          </div>
        </div>)}
      </div>
      {failed && <small role="alert">Message unconfirmed. Tap Send to retry.</small>}
      <form onSubmit={event => {
        event.preventDefault();
        void send();
      }}>
        <input value={draft} readOnly={sending} maxLength={240} aria-label="Message the table"
          autoComplete="off" enterKeyHint="send" placeholder="Message…" onChange={event => {
            setDraft(event.target.value);
            setFailed(false);
            retryId.current = null;
          }} />
        <button type="submit" disabled={sending || !draft.trim()}>{sending ? 'Sending…' : 'Send'}</button>
        <button type="button" onClick={toggle} aria-label="Close chat">×</button>
      </form>
    </section>}
  </>;
}
