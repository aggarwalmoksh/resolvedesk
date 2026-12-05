import React from 'react';
import { Inbox } from 'lucide-react';
import { CATEGORY_LABEL, timeAgo } from '../../lib/format';

export function ComplaintActivity({ complaints, onSelect, limit = 5 }) {
  const latest = [...complaints].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit);
  if (!latest.length) return <div className="rd-empty"><Inbox aria-hidden /><p>No complaints received yet</p></div>;

  return <ol className="rd-activity-list">{latest.map(item => {
    const content = <>
      <span className="rd-activity-marker" aria-hidden />
      <span className="rd-activity-copy">
        <strong>{item.title || item.description || 'Telegram complaint'}</strong>
        <small>{item.ticket_number && `${item.ticket_number} · `}{CATEGORY_LABEL[item.category] || 'Other'}</small>
      </span>
      <time dateTime={item.created_at}>{timeAgo(item.created_at)}</time>
    </>;
    return <li key={item.id}>{onSelect
      ? <button type="button" className="rd-activity-entry" onClick={() => onSelect(item.id)}>{content}</button>
      : <div className="rd-activity-entry">{content}</div>}</li>;
  })}</ol>;
}
