import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  Flag,
  Inbox,
  Lock,
  MessageSquare,
  NotebookPen,
  RefreshCw,
  Send,
  Hand,
  SlidersHorizontal,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { RefundDecision } from './RefundDecision';
import { ActionButton, holdActionResult } from '../../ui/ActionButton';
import { useData } from '../../context/DataContext';
import { useAuth } from '../../context/AuthContext';
import {
  CATEGORY_LABEL,
  PRIORITY_LABEL,
  STATUS_LABEL,
  formatTime,
  formatWhen,
  timeAgo,
} from '../../lib/format';
import { Dropdown, DropdownSelect } from '../../workspace/Dropdown';
import { Segments, WorkspaceDialog, ease } from '../../workspace/controls';

function getLogIcon(text = '') {
  const lower = String(text).toLowerCase();
  if (lower.includes('assign') || lower.includes('forward')) return UserCheck;
  if (lower.includes('closed') || lower.includes('resolved')) return CheckCircle2;
  if (lower.includes('status') || lower.includes('reopen') || lower.includes('progress')) return RefreshCw;
  if (lower.includes('priority')) return Flag;
  if (lower.includes('collaborator')) return Users;
  if (lower.includes('opened') || lower.includes('created')) return Inbox;
  return Activity;
}

export function ComplaintDetailSheet({ complaint, open, onClose }) {
  return open && complaint ? <Conversation key={complaint.id} complaint={complaint} onClose={onClose} /> : null;
}

function Conversation({ complaint, onClose }) {
  const {
    team,
    updateComplaintStatus,
    updateComplaintPriority,
    assignComplaint,
    changeCollaborator,
    addComplaintNote,
    replyToComplaint,
    stopAi,
    fetchComplaintDetails,
  } = useData();
  const { user, can } = useAuth();
  const reduce = useReducedMotion();

  const [text, setText] = useState('');
  const [selectedCollaborators, setSelectedCollaborators] = useState([]);
  const [note, setNote] = useState('');
  const [tab, setTab] = useState('conversation');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const endRef = useRef(null);
  const replyInputRef = useRef(null);
  const noteInputRef = useRef(null);

  const { id, messages = [], status } = complaint;
  const customer = complaint.customer?.name || 'Telegram customer';
  const collaborators = complaint.collaborator_ids || [];
  const staff = team.members.filter(member => member.is_active !== false);
  const collaboratorMembers = staff.filter(member => collaborators.includes(member.id));
  const availableCollaborators = staff.filter(
    member => member.id !== complaint.assigned_to && !collaborators.includes(member.id),
  );
  const selectedIds = availableCollaborators
    .filter(member => selectedCollaborators.includes(member.id))
    .map(member => member.id);

  const canManage =
    complaint.assigned_to === user?.id ||
    (['admin', 'owner'].includes(user?.role) && can('can_assign'));
  const canEditPriority =
    complaint.assigned_to === user?.id || ['admin', 'owner'].includes(user?.role);
  const priority = complaint.priority === 'normal' ? 'medium' : complaint.priority;
  const closed = ['closed', 'resolved'].includes(status);

  useEffect(() => {
    fetchComplaintDetails(id);
  }, [id, fetchComplaintDetails]);

  const { conversationMessages, internalNotes, activityEntries, firstMessage, showFirst, conversationCount } =
    useMemo(() => {
      const notes = [];
      const system = [];
      const convo = [];

      for (const message of messages) {
        if (message.sender_type === 'internal_note') notes.push(message);
        else if (message.sender_type === 'system') system.push(message);
        else convo.push(message);
      }

      const initial = complaint.customer_message || complaint.description;
      const includeFirst = Boolean(
        initial &&
          !convo.some(
            message =>
              message.sender_type === 'customer' &&
              (message.message_text || message.text) === initial,
          ),
      );

      const entries = [];
      if (complaint.created_at) {
        entries.push({
          id: `opened-${id}`,
          text: `Ticket opened by ${customer}`,
          created_at: complaint.created_at,
          kind: 'opened',
        });
      }
      for (let i = 0; i < system.length; i += 1) {
        const msg = system[i];
        entries.push({
          id: msg.id || `sys-${i}`,
          text: msg.message_text || msg.text || msg.message || 'System update',
          created_at: msg.created_at,
          kind: 'system',
        });
      }

      return {
        conversationMessages: convo,
        internalNotes: notes,
        activityEntries: entries,
        firstMessage: initial,
        showFirst: includeFirst,
        conversationCount: convo.length + (includeFirst ? 1 : 0),
      };
    }, [messages, complaint.customer_message, complaint.description, complaint.created_at, customer, id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({
      behavior: reduce ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [messages.length, tab, reduce]);

  useEffect(() => {
    const el = replyInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [text, tab]);

  useEffect(() => {
    const el = noteInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [note, tab]);

  async function perform(action, operation) {
    if (busy) return;
    setBusy(action);
    setError('');
    try {
      await operation();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  function sendReply(event) {
    event?.preventDefault();
    if (!text.trim()) return;
    perform('reply', async () => {
      await replyToComplaint(id, text.trim(), user?.name);
      setText('');
      setBusy('reply-saved');
      await holdActionResult();
    });
  }

  function saveNote(event) {
    event?.preventDefault();
    if (!note.trim()) return;
    perform('note', async () => {
      await addComplaintNote(id, note.trim());
      setNote('');
      setBusy('note-saved');
      await holdActionResult();
    });
  }

  const tabOptions = [
    ['conversation', conversationCount ? `Conversation (${conversationCount})` : 'Conversation'],
    ['notes', internalNotes.length ? `Notes (${internalNotes.length})` : 'Notes'],
    ['logs', activityEntries.length ? `Logs (${activityEntries.length})` : 'Logs'],
  ];

  return (
    <WorkspaceDialog title={complaint.title || customer} drawer hideHeader onClose={onClose}>
      {({ titleId, requestClose }) => (
        <section className="rd-ticket-shell" aria-labelledby={titleId}>
          <header className="rd-ticket-header">
            <div className="rd-ticket-heading">
              <h2 id={titleId}>{complaint.title || customer}</h2>
              <div className="rd-ticket-meta">
                <span>{customer}</span>
                {complaint.ticket_number && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="rd-ticket-id">{complaint.ticket_number}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{CATEGORY_LABEL[complaint.category] || 'Other'}</span>
                <span aria-hidden="true">·</span>
                <span>{STATUS_LABEL[status] || status}</span>
                {complaint.ai_handling && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="rd-badge rd-ai-badge"><i /> AI working</span>
                  </>
                )}
              </div>
            </div>

            <div className="rd-ticket-header-actions">
              {can('can_update_status') && (
                <button
                  type="button"
                  className="rd-secondary rd-ticket-status-btn"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    perform('status', () =>
                      updateComplaintStatus(id, closed ? 'in_progress' : 'resolved', user),
                    )
                  }
                >
                  <Check aria-hidden="true" />
                  <span>{closed ? 'Reopen' : 'Resolve'}</span>
                </button>
              )}
              <button
                type="button"
                className="rd-icon-button"
                aria-label="Close ticket"
                onClick={requestClose}
              >
                <X aria-hidden="true" />
              </button>
            </div>
          </header>

          <div className="rd-ticket-triage" data-open={detailsOpen ? 'true' : 'false'}>
            <div className="rd-ticket-triage-bar">
              <div className="rd-ticket-triage-summary">
                <span className="rd-priority" data-priority={complaint.priority}>
                  {PRIORITY_LABEL[complaint.priority] || 'Unset'} priority
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {complaint.assignee?.name ? `Assigned to ${complaint.assignee.name}` : 'Unassigned'}
                </span>
                {collaboratorMembers.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {collaboratorMembers.length}{' '}
                      {collaboratorMembers.length === 1 ? 'collaborator' : 'collaborators'}
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                className="rd-ticket-details-toggle"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen(value => !value)}
              >
                <SlidersHorizontal aria-hidden="true" />
                <span>{detailsOpen ? 'Hide details' : 'Details'}</span>
                <ChevronDown aria-hidden="true" />
              </button>
            </div>

            {detailsOpen && (
              <div className="rd-ticket-triage-panel">
                <div className="rd-ticket-triage-grid">
                  <div className="rd-ticket-field">
                    <span>Priority</span>
                    {canEditPriority ? (
                      <DropdownSelect
                        label="Change ticket priority"
                        disabled={Boolean(busy)}
                        value={priority || ''}
                        options={['low', 'medium', 'high', 'urgent'].map(value => [
                          value,
                          `${PRIORITY_LABEL[value]} priority`,
                        ])}
                        onChange={value => perform('priority', () => updateComplaintPriority(id, value))}
                      />
                    ) : (
                      <strong>{PRIORITY_LABEL[complaint.priority] || 'Unset'}</strong>
                    )}
                  </div>

                  <div className="rd-ticket-field">
                    <span>{can('can_assign') ? 'Assignee' : 'Forward ticket'}</span>
                    {canManage ? (
                      <DropdownSelect
                        label="Forward or assign ticket"
                        disabled={Boolean(busy)}
                        value={complaint.assigned_to || ''}
                        options={[
                          ...(can('can_assign') ? [['', 'Unassigned']] : []),
                          ...staff.map(member => [member.id, member.name || member.email]),
                        ]}
                        onChange={assigneeId => {
                          if (assigneeId === complaint.assigned_to) return;
                          const member = staff.find(item => item.id === assigneeId);
                          perform('assignment', async () => {
                            await assignComplaint(id, member?.id || null, member?.name);
                            if (
                              !['admin', 'owner'].includes(user?.role) &&
                              !collaborators.includes(user?.id)
                            ) {
                              onClose();
                            }
                          });
                        }}
                      />
                    ) : (
                      <strong>{complaint.assignee?.name || 'Unassigned'}</strong>
                    )}
                  </div>
                </div>

                <div className="rd-ticket-collaborators-row">
                  <span>Collaborators</span>
                  <div className="rd-ticket-collaborators">
                    {collaboratorMembers.length === 0 && !canManage && (
                      <span className="rd-ticket-muted">None</span>
                    )}
                    {collaboratorMembers.map(member => (
                      <span className="rd-ticket-collaborator" key={member.id}>
                        <span>{member.name || member.email}</span>
                        {canManage && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            aria-label={`Remove ${member.name || member.email} from ticket`}
                            onClick={() =>
                              perform('collaborator', () => changeCollaborator(id, [member.id], false))
                            }
                          >
                            <X aria-hidden="true" />
                          </button>
                        )}
                      </span>
                    ))}

                    {canManage && (availableCollaborators.length > 0 || busy.startsWith('collaborator')) && (
                      <Dropdown label="Add collaborators" disabled={Boolean(busy)}>
                        {close => (
                          <div className="rd-collaborator-picker">
                            <div className="rd-collaborator-options">
                              {availableCollaborators.map(member => (
                                <label key={member.id}>
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.includes(member.id)}
                                    disabled={Boolean(busy)}
                                    onChange={event => {
                                      const checked = event.target.checked;
                                      setSelectedCollaborators(previous =>
                                        checked
                                          ? [...previous, member.id]
                                          : previous.filter(itemId => itemId !== member.id),
                                      );
                                    }}
                                  />
                                  <span>{member.name || member.email}</span>
                                </label>
                              ))}
                            </div>
                            <ActionButton
                              label={selectedIds.length ? `Add ${selectedIds.length} selected` : 'Add selected'}
                              hover="Add to complaint"
                              pressed="Adding teammates…"
                              pending="Adding…"
                              success="Collaborators added"
                              state={
                                busy === 'collaborator-added'
                                  ? 'success'
                                  : busy === 'collaborator'
                                    ? 'pending'
                                    : undefined
                              }
                              icon={UserPlus}
                              disabled={!selectedIds.length || Boolean(busy)}
                              onClick={() =>
                                perform('collaborator', async () => {
                                  await changeCollaborator(id, selectedIds, true);
                                  setBusy('collaborator-added');
                                  await holdActionResult();
                                  setSelectedCollaborators([]);
                                  close();
                                })
                              }
                            />
                          </div>
                        )}
                      </Dropdown>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <RefundDecision
            key={id}
            id={id}
            refresh={messages.length}
            canDecide={!closed && (user?.role === 'owner' || complaint.assigned_to === user?.id)}
          />

          <div className="rd-ticket-tabs">
            <Segments label="Ticket view" value={tab} onChange={setTab} options={tabOptions} />
          </div>

          <div
            className="rd-ticket-body"
            aria-label={
              tab === 'conversation'
                ? 'Conversation'
                : tab === 'notes'
                  ? 'Internal notes'
                  : 'Activity logs'
            }
          >
            {tab === 'conversation' && (
              <div className="rd-ticket-messages">
                {!showFirst && conversationMessages.length === 0 && (
                  <div className="rd-ticket-empty">
                    <MessageSquare aria-hidden="true" />
                    <div>
                      <strong>No customer messages yet</strong>
                      <p>Send a reply below to start the conversation on Telegram.</p>
                    </div>
                  </div>
                )}

                {showFirst && (
                  <div className="rd-ticket-msg" data-sender="customer">
                    <div className="rd-ticket-msg-meta">
                      <span>{customer}</span>
                      <span aria-hidden="true">·</span>
                      <time title={formatWhen(complaint.created_at)}>{timeAgo(complaint.created_at)}</time>
                    </div>
                    <p>{firstMessage}</p>
                  </div>
                )}

                {conversationMessages.map((message, index) => {
                  const senderType = message.sender_type || 'customer';
                  const senderName =
                    message.sender_name || (senderType === 'customer' ? customer : 'Support');

                  return (
                    <motion.div
                      key={message.id || index}
                      className="rd-ticket-msg"
                      data-sender={senderType}
                      initial={reduce ? false : { opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.16, ease }}
                    >
                      <div className="rd-ticket-msg-meta">
                        <span>{senderName}</span>
                        <span aria-hidden="true">·</span>
                        <time title={formatWhen(message.created_at)}>{timeAgo(message.created_at)}</time>
                      </div>
                      <p>{message.message_text || message.text || message.message}</p>
                    </motion.div>
                  );
                })}
                <div ref={endRef} />
              </div>
            )}

            {tab === 'notes' && (
              <div className="rd-ticket-notes">
                <div className="rd-ticket-notes-banner">
                  <Lock aria-hidden="true" />
                  <span>Private to your team — customers never see internal notes.</span>
                </div>

                {internalNotes.length === 0 && (
                  <div className="rd-ticket-empty">
                    <NotebookPen aria-hidden="true" />
                    <div>
                      <strong>No internal notes yet</strong>
                      <p>Capture handoff context, escalation details, or next steps for teammates.</p>
                    </div>
                  </div>
                )}

                {internalNotes.map((message, index) => (
                  <motion.article
                    key={message.id || index}
                    className="rd-ticket-note"
                    initial={reduce ? false : { opacity: 0, y: 5 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease }}
                  >
                    <div className="rd-ticket-note-head">
                      <strong>{message.sender_name || 'Team member'}</strong>
                      <time title={formatWhen(message.created_at)}>{timeAgo(message.created_at)}</time>
                    </div>
                    <p>{message.message_text || message.text || message.message}</p>
                  </motion.article>
                ))}
                <div ref={endRef} />
              </div>
            )}

            {tab === 'logs' && (
              <div className="rd-ticket-logs">
                {activityEntries.length === 0 ? (
                  <div className="rd-ticket-empty">
                    <Activity aria-hidden="true" />
                    <div>
                      <strong>No activity logs yet</strong>
                      <p>Status changes, ticket assignments, and priority updates appear here.</p>
                    </div>
                  </div>
                ) : (
                  <ol className="rd-activity-timeline">
                    {activityEntries.map(entry => {
                      const LogIcon = getLogIcon(entry.text);
                      return (
                        <li key={entry.id} className="rd-activity-row">
                          <span className="rd-activity-icon" aria-hidden="true">
                            <LogIcon />
                          </span>
                          <span className="rd-activity-text">{entry.text}</span>
                          <time
                            className="rd-activity-time"
                            title={formatWhen(entry.created_at)}
                          >
                            {timeAgo(entry.created_at)} · {formatTime(entry.created_at)}
                          </time>
                        </li>
                      );
                    })}
                  </ol>
                )}
                <div ref={endRef} />
              </div>
            )}
          </div>

          {error && (
            <p className="rd-form-error rd-ticket-error" role="alert">
              {error}
            </p>
          )}

          {tab === 'conversation' && complaint.ai_handling && (
            <div className="rd-ai-live-panel" role="status">
              <span className="rd-ai-live-indicator" aria-hidden="true" />
              <span><strong>AI is working on this complaint</strong><small>You can follow the conversation while it gathers details and prepares the right next step.</small></span>
              {can('can_stop_ai') && <button type="button" className="rd-secondary" disabled={Boolean(busy)} onClick={() => perform('stop-ai', () => stopAi(id))}><Hand size={15} aria-hidden="true" /> Stop AI · take over</button>}
            </div>
          )}

          {tab === 'conversation' && can('can_reply') && (
            complaint.ai_handling ? (
              <div className="rd-notice" role="status">
                AI has control of the customer conversation. Replying will be available after handoff or when an authorized teammate stops AI.
              </div>
            ) : (
            <form className="rd-ticket-composer" onSubmit={sendReply}>
              <div className="rd-ticket-input-wrap">
                <textarea
                  ref={replyInputRef}
                  aria-label="Telegram reply"
                  rows={2}
                  placeholder="Reply to the customer on Telegram…"
                  value={text}
                  onChange={event => setText(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                      sendReply(event);
                    }
                  }}
                />
              </div>
              <div className="rd-ticket-composer-footer">
                <span>Cmd/Ctrl + Enter to send</span>
                <ActionButton
                  type="submit"
                  label="Send reply"
                  hover="Send to chat"
                  pressed="Sending reply…"
                  pending="Sending…"
                  success="Reply saved"
                  icon={Send}
                  effect="flight"
                  state={
                    busy === 'reply-saved'
                      ? 'success'
                      : busy === 'reply'
                        ? 'pending'
                        : undefined
                  }
                  disabled={Boolean(busy) || !text.trim()}
                />
              </div>
            </form>
            )
          )}

          {tab === 'notes' && (
            <form className="rd-ticket-composer" onSubmit={saveNote}>
              <div className="rd-ticket-input-wrap">
                <textarea
                  ref={noteInputRef}
                  aria-label="Private internal note"
                  maxLength={4000}
                  rows={2}
                  placeholder="Add private context for the ticket team…"
                  value={note}
                  onChange={event => setNote(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                      saveNote(event);
                    }
                  }}
                />
              </div>
              <div className="rd-ticket-composer-footer">
                <span>
                  Cmd/Ctrl + Enter to save
                  {note.length >= 3000 ? ` · ${note.length}/4000` : ''}
                </span>
                <ActionButton
                  type="submit"
                  label="Save private note"
                  hover="Add to internal thread"
                  pressed="Saving note…"
                  pending="Saving…"
                  success="Note saved"
                  icon={NotebookPen}
                  state={
                    busy === 'note-saved'
                      ? 'success'
                      : busy === 'note'
                        ? 'pending'
                        : undefined
                  }
                  disabled={Boolean(busy) || !note.trim()}
                />
              </div>
            </form>
          )}
        </section>
      )}
    </WorkspaceDialog>
  );
}
