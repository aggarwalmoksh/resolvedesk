import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Database,
  FileText,
  Layers,
  MessageSquare,
  RotateCcw,
  SendHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { ease } from '../../workspace/controls';

const PROMPT_GROUPS = [
  {
    label: 'Ticket metrics',
    Icon: Database,
    prompts: [
      'How many pending complaints do we have?',
      'Show breakdown of complaints by priority',
    ],
  },
  {
    label: 'Published policies',
    Icon: FileText,
    prompts: [
      "What is an agent's refund approval limit?",
      'How long do UPI vs card refunds take?',
    ],
  },
];

const KIND_META = {
  analytics: { label: 'SQL Analytics', Icon: Database },
  count: { label: 'SQL Analytics', Icon: Database },
  policy: { label: 'Policy RAG', Icon: FileText },
  hybrid: { label: 'SQL + Policy RAG', Icon: Layers },
  help: { label: 'Assistant', Icon: MessageSquare },
};

function formatAnswerBlocks(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const blocks = [];
  const sections = text.split(/\n{2,}/);

  for (const section of sections) {
    const lines = section
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;

    let currentParagraph = [];
    let currentList = [];

    const flushParagraph = () => {
      if (currentParagraph.length) {
        blocks.push({ type: 'paragraph', text: currentParagraph.join(' ') });
        currentParagraph = [];
      }
    };

    const flushList = () => {
      if (currentList.length) {
        blocks.push({ type: 'list', items: currentList });
        currentList = [];
      }
    };

    for (const line of lines) {
      const bulletMatch = line.match(/^(?:[•\-*]|\d+[.)])\s+(.+)$/);
      if (bulletMatch) {
        flushParagraph();
        currentList.push(bulletMatch[1]);
      } else {
        flushList();
        currentParagraph.push(line);
      }
    }

    flushParagraph();
    flushList();
  }

  return blocks;
}

function AnswerBody({ text }) {
  const blocks = formatAnswerBlocks(text);
  if (!blocks.length) return null;

  return (
    <div className="rd-chat-answer">
      {blocks.map((block, index) =>
        block.type === 'list' ? (
          <ul key={index} className="rd-chat-bullets">
            {block.items.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        ) : (
          <p key={index}>{block.text}</p>
        ),
      )}
    </div>
  );
}

function BreakdownGroup({ label, map }) {
  const entries = Object.entries(map || {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1]);
  if (!entries.length) return null;

  const maxCount = Math.max(...entries.map(([, count]) => count), 1);

  return (
    <div className="rd-chat-breakdown-group">
      <h4>{label}</h4>
      <ul>
        {entries.map(([key, count]) => (
          <li key={key}>
            <div className="rd-chat-breakdown-row">
              <span>{key.replace(/_/g, ' ')}</span>
              <strong>{count}</strong>
            </div>
            <div className="rd-chat-breakdown-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(8, Math.round((count / maxCount) * 100))}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StatsSummary({ stats }) {
  if (!stats || !(stats.total > 0)) return null;

  return (
    <section className="rd-chat-stats" aria-label="Ticket breakdown">
      <div className="rd-chat-stats-head">
        <span>Matched tickets</span>
        <strong>{stats.total}</strong>
      </div>
      <div className="rd-chat-stats-grid">
        <BreakdownGroup label="Category" map={stats.byCategory} />
        <BreakdownGroup label="Priority" map={stats.byPriority} />
        <BreakdownGroup label="Status" map={stats.byStatus} />
        <BreakdownGroup label="Assignee" map={stats.byAssignee} />
      </div>
    </section>
  );
}

function ComplaintResults({ complaints }) {
  if (!Array.isArray(complaints) || complaints.length === 0) return null;
  return (
    <section className="rd-chat-complaint-results" aria-label="Matching complaints">
      {complaints.map((complaint) => (
        <article className="rd-chat-complaint-result" key={complaint.id}>
          <strong>{complaint.title || complaint.ticket_number || 'Untitled complaint'}</strong>
          <span>
            {[complaint.ticket_number, complaint.category, complaint.priority, complaint.status]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {complaint.description && <p>{String(complaint.description).slice(0, 280)}</p>}
        </article>
      ))}
    </section>
  );
}

export function WorkspaceChat({ onClose, titleId: externalTitleId }) {
  const fallbackId = useId();
  const titleId = externalTitleId || fallbackId;
  const reduce = useReducedMotion();

  const [enabled, setEnabled] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  const endRef = useRef(null);
  const inputRef = useRef(null);
  const copyTimerRef = useRef(null);

  const handleClose = useCallback(() => {
    if (onClose) onClose();
  }, [onClose]);

  useEffect(() => {
    let active = true;
    setEnabled(null);
    setLoadError(false);
    api
      .aiFeatures()
      .then((f) => {
        if (active) setEnabled(f?.chatbot_enabled === true);
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (enabled && inputRef.current) {
      inputRef.current.focus({ preventScroll: true });
    }
  }, [enabled]);

  useEffect(() => {
    if (history.length) {
      endRef.current?.scrollIntoView({
        behavior: reduce ? 'auto' : 'smooth',
        block: 'end',
      });
    }
  }, [history, busy, reduce]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [question]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function submitQuestion(rawText, retryId = null) {
    const text = String(rawText || '').trim();
    if (busy || !text) return;

    const entryId = retryId || crypto.randomUUID();
    if (!retryId) {
      setQuestion('');
      setHistory((prev) => [...prev, { id: entryId, question: text, data: null, error: '' }]);
    } else {
      setHistory((prev) =>
        prev.map((item) => (item.id === entryId ? { ...item, data: null, error: '' } : item)),
      );
    }

    setBusy(true);

    try {
      const data = await api.askWorkspace(text);
      setHistory((prev) =>
        prev.map((item) => (item.id === entryId ? { ...item, data } : item)),
      );
    } catch (err) {
      setHistory((prev) =>
        prev.map((item) =>
          item.id === entryId
            ? { ...item, error: err.message || 'Could not answer that question right now.' }
            : item,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    submitQuestion(question);
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitQuestion(question);
    }
  }

  async function handleCopy(entryId, answerText) {
    if (!answerText) return;
    try {
      await navigator.clipboard.writeText(answerText);
      setCopiedId(entryId);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard may be blocked in restricted contexts; ignore silently.
    }
  }

  return (
    <section className="rd-chat-shell" aria-labelledby={titleId}>
      <header className="rd-chat-header">
        <div className="rd-chat-title">
          <div>
            <h2 id={titleId}>Ask your workspace</h2>
            <p>Live ticket metrics & published company policies</p>
          </div>
        </div>
        <div className="rd-chat-header-actions">
          {enabled && history.length > 0 && (
            <button
              type="button"
              className="rd-secondary rd-chat-clear"
              disabled={busy}
              onClick={() => setHistory([])}
            >
              <Trash2 aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            className="rd-icon-button"
            aria-label="Close chat"
            onClick={handleClose}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="rd-chat-body">
        {loadError && (
          <div className="rd-chat-state" role="status">
            <AlertCircle aria-hidden="true" />
            <div>
              <strong>Workspace chat could not load</strong>
              <p>Check your connection and try loading the assistant again.</p>
            </div>
            <button
              type="button"
              className="rd-secondary"
              onClick={() => setAttempt((n) => n + 1)}
            >
              <RotateCcw aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {!loadError && enabled === null && (
          <div className="rd-chat-loading" role="status" aria-label="Loading workspace chat">
            <i />
            <i />
            <i />
          </div>
        )}

        {!loadError && enabled === false && (
          <div className="rd-chat-state" role="status">
            <MessageSquare aria-hidden="true" />
            <div>
              <strong>Workspace chat is turned off</strong>
              <p>Enable AI workspace chat in your workspace settings to ask questions here.</p>
            </div>
          </div>
        )}

        {!loadError && enabled === true && history.length === 0 && (
          <div className="rd-chat-empty">
            <div className="rd-chat-intro">
              <h3>What you can ask</h3>
              <p>
                Questions automatically route to live ticket analytics, published SOPs, or both.
              </p>
            </div>

            <div className="rd-chat-prompt-groups">
              {PROMPT_GROUPS.map(({ label, Icon, prompts }) => (
                <div key={label} className="rd-chat-prompt-group">
                  <div className="rd-chat-prompt-group-head">
                    <Icon aria-hidden="true" />
                    <span>{label}</span>
                  </div>
                  <ul>
                    {prompts.map((prompt) => (
                      <li key={prompt}>
                        <button
                          type="button"
                          className="rd-chat-starter"
                          disabled={busy}
                          onClick={() => submitQuestion(prompt)}
                        >
                          <span>{prompt}</span>
                          <ArrowUpRight aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}

        {!loadError && enabled === true && history.length > 0 && (
          <div className="rd-chat-history" aria-live="polite">
            {history.map((item) => {
              const meta = KIND_META[item.data?.kind] || KIND_META.policy;
              const KindIcon = meta.Icon;
              const isCopied = copiedId === item.id;

              return (
                <motion.article
                  key={item.id}
                  className="rd-chat-turn"
                  initial={reduce ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18, ease }}
                >
                  <div className="rd-chat-user-row">
                    <div className="rd-chat-user-bubble">
                      <p>{item.question}</p>
                    </div>
                  </div>

                  <div className="rd-chat-assistant">
                    {!item.data && !item.error && (
                      <div className="rd-chat-thinking" role="status" aria-label="Searching workspace">
                        <span className="rd-chat-thinking-label">Routing & searching workspace…</span>
                        <div className="rd-chat-thinking-bars" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </div>
                      </div>
                    )}

                    {item.error && (
                      <div className="rd-chat-turn-error" role="alert">
                        <p>{item.error}</p>
                        <button
                          type="button"
                          className="rd-secondary"
                          disabled={busy}
                          onClick={() => submitQuestion(item.question, item.id)}
                        >
                          <RotateCcw aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      </div>
                    )}

                    {item.data && (
                      <>
                        <div className="rd-chat-meta">
                          <div className="rd-chat-source">
                            <KindIcon aria-hidden="true" />
                            <span>{meta.label}</span>
                          </div>
                          {item.data.answer && (
                            <button
                              type="button"
                              className="rd-chat-copy"
                              aria-label={isCopied ? 'Copied answer' : 'Copy answer'}
                              onClick={() => handleCopy(item.id, item.data.answer)}
                            >
                              {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                              <span>{isCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                          )}
                        </div>

                        <AnswerBody text={item.data.answer} />

                        <StatsSummary stats={item.data.stats} />
                        <ComplaintResults complaints={item.data.complaints} />

                        {item.data.citations?.length > 0 && (
                          <div className="rd-chat-citations">
                            <span className="rd-chat-citations-label">
                              Sources · {item.data.citations.length}
                            </span>
                            <div className="rd-chat-citation-list">
                              {item.data.citations.map((p, idx) => (
                                <details
                                  key={`${p.policyId}-${p.section}-${idx}`}
                                  className="rd-chat-citation"
                                >
                                  <summary>
                                    <div className="rd-chat-citation-title">
                                      <strong>{p.title}</strong>
                                      <span>
                                        v{p.version} · {p.section}
                                        {p.matchType ? ` · ${p.matchType}` : ''}
                                      </span>
                                    </div>
                                    <ChevronDown aria-hidden="true" />
                                  </summary>
                                  <p>{p.excerpt}</p>
                                </details>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </motion.article>
              );
            })}
            <div ref={endRef} />
          </div>
        )}
      </div>

      {!loadError && enabled === true && (
        <form className="rd-chat-composer" onSubmit={handleSubmit}>
          <div className="rd-chat-input-wrap">
            <textarea
              ref={inputRef}
              rows={1}
              aria-label="Ask a workspace question"
              required
              maxLength={1000}
              value={question}
              disabled={busy}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about ticket counts, priorities, or policy rules…"
            />
            <button
              type="submit"
              className="rd-primary rd-chat-send"
              disabled={busy || !question.trim()}
            >
              <SendHorizontal aria-hidden="true" />
              <span>{busy ? 'Thinking' : 'Ask'}</span>
            </button>
          </div>
          <div className="rd-chat-composer-hint">
            <span>Enter to ask · Shift+Enter for new line</span>
            {question.length >= 700 && <span>{question.length}/1000</span>}
          </div>
        </form>
      )}
    </section>
  );
}
