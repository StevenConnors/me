import { useEffect, useRef, useState } from 'react';
import type { TableView } from '@/lib/poker/table';
import { Avatar } from './Cards';
import s from './poker.module.css';

export type PostMessage = (messageId: string, text: string) => Promise<void>;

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
      await postMessage(retryId.current, draft.trim());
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
      <div className={s.chatTitle}>
        <strong>Table chat</strong>
        <button onClick={toggle} aria-label="Close chat">×</button>
      </div>
      <div className={s.messages} role="log" ref={log} aria-label="Messages">
        {!messages.length && <p>Say hello to the table</p>}
        {messages.map(message => <div className={s.message} key={message.id}>
          <Avatar index={message.avatar} />
          <div>
            <b>{message.name}</b> <small>{time.format(message.sentAt)}</small>
            <p dir="auto">{message.text}</p>
          </div>
        </div>)}
      </div>
      {failed && <small role="alert">Message unconfirmed. Tap Send to retry.</small>}
      <form onSubmit={event => {
        event.preventDefault();
        void send();
      }}>
        <input value={draft} readOnly={sending} maxLength={240} aria-label="Message the table"
          autoComplete="off" enterKeyHint="send" placeholder="Message the table…" onChange={event => {
            setDraft(event.target.value);
            setFailed(false);
            retryId.current = null;
          }} />
        <button type="submit" disabled={sending || !draft.trim()}>{sending ? 'Sending…' : 'Send'}</button>
      </form>
    </section>}
  </>;
}
