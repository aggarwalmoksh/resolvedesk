import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
export function WorkspaceChat() {
  const [enabled, setEnabled] = useState(false),
    [question, setQuestion] = useState('');
  const [result, setResult] = useState(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api
      .aiFeatures()
      .then((f) => {
        if (active) setEnabled(f.chatbot);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  if (!enabled) return null;
  async function ask(e) {
    e.preventDefault();
    if (busy || !question.trim()) return;
    setBusy(true);
    setResult(null);
    try {
      setResult(await api.askWorkspace(question));
    } catch (err) {
      setResult({ answer: err.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rd-panel rd-org-details">
      <div className="rd-panel-heading">
        <h2>Ask your workspace</h2>
      </div>
      <form className="rd-form" onSubmit={ask}>
        <label>
          Question
          <input
            required
            maxLength={1000}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="How many billing complaints in the last 5 days?"
          />
        </label>
        <button className="rd-secondary" disabled={busy}>
          {busy ? 'Searching…' : 'Ask question'}
        </button>
        {result && (
          <div role="status">
            <p>{result.answer}</p>
            {result.citations?.map((p) => (
              <details key={p.policyId + p.section}>
                <summary>
                  {p.title} · v{p.version} · {p.section}
                </summary>
                <p>{p.excerpt}</p>
              </details>
            ))}
          </div>
        )}
      </form>
    </section>
  );
}
