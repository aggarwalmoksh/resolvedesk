import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';

export function RefundDecision({ id, canDecide, refresh }) {
  const [review, setReview] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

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

  async function confirmReceipt(messageId) {
    try {
      const receipt = await api.refundReceipt(id, messageId);
      setAttempt(null);
      setError(receipt ? 'Recorded decision: ' + receipt.decision :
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
      setError('Recorded decision: ' + decision);
      setReload(value => value + 1);
    } catch {
      await confirmReceipt(messageId);
    } finally {
      setBusy(false);
    }
  }

  if (!review && !error && !attempt) return null;
  return (
    <section className="rd-assignment" aria-label="Refund review">
      <div className="rd-assignment-field" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <strong>Refund review</strong>
        {review && <>
          <p><strong>Customer message</strong><br />{review.customer_message}</p>
          <p style={{ whiteSpace: 'pre-line' }}><strong>Private handoff</strong><br />{review.handoff}</p>
          {review.decision ? <span>Decision recorded · {review.decision}</span> : canDecide ? <>
            <button className="rd-secondary" disabled={busy || !!attempt} onClick={() => decide('approve')}>Record approval</button>
            <button className="rd-secondary" disabled={busy || !!attempt} onClick={() => decide('decline')}>Record decline</button>
          </> : <span>Awaiting reviewer</span>}
        </>}
        {error && <p role="status">{error}</p>}
        {error && !review && <button className="rd-secondary" disabled={busy} onClick={() => {
          if (attempt) { void confirmReceipt(attempt); return; }
          setError('');
          setReload(value => value + 1);
        }}>{attempt ? 'Check decision' : 'Reload review'}</button>}
      </div>
    </section>
  );
}
