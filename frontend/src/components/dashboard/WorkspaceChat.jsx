import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Database, FileText, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../../services/api';

const QUICK_PROMPTS = [
  'How many pending complaints do we have?',
  'Show breakdown of complaints by priority',
  "What is an agent's refund approval limit?",
  'How long do UPI vs card refunds take?',
];

const KIND_META = {
  analytics: { label: 'SQL Analytics', Icon: Database },
  count: { label: 'SQL Analytics', Icon: Database },
  policy: { label: 'Policy RAG', Icon: FileText },
  hybrid: { label: 'SQL + Policy RAG', Icon: Sparkles },
  help: { label: 'Assistant', Icon: Sparkles },
};

function BreakdownChips({ label, map }) {
  const entries = Object.entries(map || {}).filter(([, count]) => count > 0);
  if (!entries.length) return null;
  return (
    <div className="rd-chat-chips">
      <span className="rd-chat-chips-label">{label}:</span>
      {entries.map(([key, count]) => (
        <span key={key} className="rd-chat-chip">
          {key.replace('_', ' ')} <strong>{count}</strong>
        </span>
      ))}
    </div>
  );
}

export function WorkspaceChat({ onClose }) {
  const [enabled, setEnabled] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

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
      .catch(() => { if (active) setLoadError(true); });
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (history.length) endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [history.length, busy]);

  if (loadError) return <section className="rd-panel rd-panel-heading" role="status">
    Workspace chat couldn’t load. <button className="rd-secondary" onClick={() => setAttempt(n => n + 1)}>Retry</button>
  </section>;
  if (enabled === null) return <p className="rd-panel-heading" role="status">Loading workspace chat…</p>;
  if (!enabled) return <p className="rd-panel-heading" role="status">Workspace chat is turned off for this workspace.</p>;

  async function submitQuestion(rawText) {
    const text = String(rawText || '').trim();
    if (busy || !text) return;

    const entryId = crypto.randomUUID();
    setQuestion('');
    setBusy(true);
    setHistory((prev) => [...prev, { id: entryId, question: text, data: null, error: '' }]);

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

  return (
    <section className="rd-panel rd-chat-panel" aria-labelledby="workspace-chat-heading">
      <div className="rd-panel-heading">
        <div>
          <h2 id="workspace-chat-heading">Ask your workspace</h2>
          <p>Ask about your tickets and published company policies.</p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {history.length > 0 && (
            <button
              type="button"
              className="rd-secondary rd-chat-clear"
              disabled={busy}
              onClick={() => setHistory([])}
            >
              <Trash2 aria-hidden /> Clear
            </button>
          )}
          <button
            type="button"
            className="rd-icon-button"
            aria-label="Close chat"
            onClick={handleClose}
          >
            ×
          </button>
        </div>
      </div>

      {history.length === 0 && (
        <div className="rd-chat-starters">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="rd-secondary rd-chat-starter"
              disabled={busy}
              onClick={() => submitQuestion(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div className="rd-chat-history" aria-live="polite">
          {history.map((item) => {
            const meta = KIND_META[item.data?.kind] || KIND_META.policy;
            const KindIcon = meta.Icon;
            const showRephrased =
              item.data?.rephrasedQuery &&
              item.data.rephrasedQuery.toLowerCase() !== item.question.toLowerCase();

            return (
              <div key={item.id} className="rd-chat-turn">
                <div className="rd-chat-user">
                  <strong>You</strong>
                  <p>{item.question}</p>
                </div>
                <div className="rd-chat-assistant">
                  {!item.data && !item.error && <p className="rd-chat-thinking">Routing & searching…</p>}
                  {item.error && (
                    <p className="rd-form-error" role="alert">
                      {item.error}
                    </p>
                  )}
                  {item.data && (
                    <>
                      <div className="rd-chat-meta">
                        <span className="rd-chat-badge">
                          <KindIcon aria-hidden /> {meta.label}
                        </span>
                        {showRephrased && (
                          <small className="rd-chat-rephrased">
                            Interpreted: {item.data.rephrasedQuery}
                          </small>
                        )}
                      </div>
                      <p className="rd-chat-answer">{item.data.answer}</p>
                      {item.data.stats?.total > 0 && (
                        <div className="rd-chat-stats">
                          <BreakdownChips label="Category" map={item.data.stats.byCategory} />
                          <BreakdownChips label="Priority" map={item.data.stats.byPriority} />
                          <BreakdownChips label="Status" map={item.data.stats.byStatus} />
                        </div>
                      )}
                      {item.data.citations?.length > 0 && (
                        <div className="rd-chat-citations">
                          {item.data.citations.map((p, idx) => (
                            <details key={`${p.policyId}-${p.section}-${idx}`}>
                              <summary>
                                {p.title} · v{p.version} · {p.section}
                                {p.matchType ? ` (${p.matchType})` : ''}
                              </summary>
                              <p>{p.excerpt}</p>
                            </details>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      )}

      <form className="rd-chat-form" onSubmit={handleSubmit}>
        <input
          aria-label="Ask a workspace question"
          required
          maxLength={1000}
          value={question}
          disabled={busy}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask anything about your tickets or company policies…"
        />
        <button type="submit" className="rd-primary" disabled={busy || !question.trim()}>
          <Send aria-hidden /> {busy ? 'Thinking…' : 'Ask'}
        </button>
      </form>
    </section>
  );
}
