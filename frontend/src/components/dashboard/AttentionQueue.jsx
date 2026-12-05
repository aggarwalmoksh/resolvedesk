import React, { useState } from 'react';
import { ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { PRIORITY_LABEL, STATUS_LABEL, timeAgo } from '../../lib/format';
import { Segments } from '../../workspace/controls';

const priorityRank = { urgent: 4, high: 3, medium: 2, normal: 2, low: 1 };

export function AttentionQueue({ complaints, user, onSelect }) {
  const [selection, setSelection] = useState('priority');
  const canSeeWorkspace = ['owner', 'admin'].includes(user.role);
  const open = complaints.filter(item => item.status === 'pending' || item.status === 'in_progress');
  const highPriority = open.filter(item => item.priority === 'urgent' || item.priority === 'high');
  const mine = open.filter(item => item.assigned_to === user.id);
  const unassigned = canSeeWorkspace ? open.filter(item => !item.assigned_to) : [];
  const options = [
    ['priority', `High and urgent · ${highPriority.length}`],
    ['mine', `Assigned to me · ${mine.length}`],
    ...(canSeeWorkspace ? [['unassigned', `Unassigned · ${unassigned.length}`]] : []),
  ];
  const active = selection === 'unassigned' && !canSeeWorkspace ? 'priority' : selection;
  const tickets = [...{ priority: highPriority, mine, unassigned }[active]].sort((a, b) =>
    (priorityRank[b.priority] ?? 0) - (priorityRank[a.priority] ?? 0) ||
    new Date(a.created_at) - new Date(b.created_at)
  );
  const emptyLabels = {
    priority: 'No open high or urgent complaints',
    mine: 'No open complaints assigned to you',
    unassigned: 'No open complaints waiting for assignment',
  };

  return <div className="rd-attention">
    <p>Open complaints, highest priority first.</p>
    <Segments label="Attention queue" value={active} onChange={setSelection} options={options} />
    {tickets.length ? <ul className="rd-attention-list">{tickets.map(item => (
      <li key={item.id}>
        <button type="button" onClick={() => onSelect(item.id)}>
          <span className="rd-attention-ticket">
            <strong>{item.title || item.description || 'Telegram complaint'}</strong>
            <small>{[item.ticket_number, STATUS_LABEL[item.status], timeAgo(item.created_at)].filter(Boolean).join(' · ')}</small>
          </span>
          {PRIORITY_LABEL[item.priority] && <span className="rd-priority" data-priority={item.priority}>{PRIORITY_LABEL[item.priority]}</span>}
          <ArrowUpRight aria-hidden />
        </button>
      </li>
    ))}</ul> : <div className="rd-empty"><CheckCircle2 aria-hidden /><p>{emptyLabels[active]}</p></div>}
  </div>;
}
