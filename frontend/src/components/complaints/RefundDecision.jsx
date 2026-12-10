import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import { api } from '../../services/api';

const SECTION_LABELS = {
  SUMMARY: 'Summary',
  EVIDENCE: 'Evidence',
  MISSING: 'Missing info',
  RECOMMENDATION: 'Recommendation',
};

function formatRecommendation(value) {
  return String(value || '')
    .trim()
    .replace(/_/g, ' ')
    .replace(/^\w/, char => char.toUpperCase());
}

function parseHandoff(rawText) {
  const lines = String(rawText || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);

  if (!lines.length) return [];

  const parsed = [];
  for (const line of lines) {
    const dashMatch = line.match(/^(SUMMARY|EVIDENCE|MISSING|RECOMMENDATION)\s*[—\-:]\s*(.+)$/i);
    if (dashMatch) {
      const key = dashMatch[1].toUpperCase();
      const rawValue = dashMatch[2].trim();
      parsed.push({
        label: SECTION_LABELS[key] || key,
        value: key === 'RECOMMENDATION' ? formatRecommendation(rawValue) : rawValue,
      });
      continue;
    }

    const policyMatch = line.match(/^Policy references\s*:\s*(.+)$/i);
    if (policyMatch) {
      parsed.push({ label: 'Policy references', value: policyMatch[1].trim() });
      continue;
    }

    parsed.push({ label: 'Notes', value: line });
  }

  return parsed;
}

export function RefundDecision({ id, canDecide, refresh }) {
  const [review, setReview] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    let active = true;
    setReview(null);
    if (attempt) return;
    api.refundReview(id).then(result => {
      if (active) setReview(result);
    }).catch(() => {
      if (active) setError('Could not load the refund review.');
    });
    return () => { active = false; };
  }, [id, refresh, reload, attempt]);

  const handoffRows = useMemo(() => parseHandoff(review?.handoff), [review?.handoff]);

  async function confirmReceipt(messageId) {
    try {
      const receipt = await api.refundReceipt(id, messageId);
      setAttempt(null);
      setError(receipt ? `Recorded decision: ${receipt.decision}` :
        'No decision was confirmed for this request. Check the current review before trying again.');
      setReload(value => value + 1);
    } catch {
      setError('Could not confirm the outcome. Check the decision before retrying.');
    }
  }

  async function decide(decision) {
    const messageId = review.message_id;
    const revision = review.evidence_revision ?? 0;
    setBusy(true);
    setError('');
    setAttempt(messageId);
    try {
      await api.decideRefund(id, decision, messageId, revision);
      setAttempt(null);
      setError(`Recorded decision: ${decision}`);
      setReload(value => value + 1);
    } catch {
      await confirmReceipt(messageId);
    } finally {
      setBusy(false);
    }
  }

  if (!review && !error && !attempt) return null;

  const statusText = review?.decision
    ? `Decision · ${review.decision}`
    : canDecide
      ? 'Action needed'
      : 'Awaiting reviewer';

  return (
    <section
      className="rd-refund-card"
      aria-label="Refund review"
      data-open={expanded ? 'true' : 'false'}
    >
      <div className="rd-refund-bar">
        <div className="rd-refund-title">
          <ShieldAlert aria-hidden="true" />
          <strong>Refund review</strong>
          {review && (
            <>
              <span aria-hidden="true">·</span>
              <span className="rd-refund-state" data-decided={Boolean(review.decision)}>
                {statusText}
              </span>
            </>
          )}
        </div>

        {review && (
          <button
            type="button"
            className="rd-ticket-details-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
          >
            <span>{expanded ? 'Hide handoff' : 'Inspect handoff'}</span>
            <ChevronDown aria-hidden="true" />
          </button>
        )}
      </div>

      {expanded && review && (
        <div className="rd-refund-body">
          <dl className="rd-refund-details">
            {review.customer_message && (
              <div>
                <dt>Customer request</dt>
                <dd>{review.customer_message}</dd>
              </div>
            )}
            {handoffRows.map((row, index) => (
              <div key={`${row.label}-${index}`}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>

          {!review.decision && canDecide && (
            <div className="rd-refund-actions">
              <button
                type="button"
                className="rd-primary"
                disabled={busy || !!attempt}
                onClick={() => decide('approve')}
              >
                Record approval
              </button>
              <button
                type="button"
                className="rd-secondary"
                disabled={busy || !!attempt}
                onClick={() => decide('decline')}
              >
                Record decline
              </button>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rd-refund-status" role="status">
          <p>{error}</p>
          {!review && (
            <button
              type="button"
              className="rd-secondary"
              disabled={busy}
              onClick={() => {
                if (attempt) { void confirmReceipt(attempt); return; }
                setError('');
                setReload(value => value + 1);
              }}
            >
              {attempt ? 'Check decision' : 'Reload review'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
