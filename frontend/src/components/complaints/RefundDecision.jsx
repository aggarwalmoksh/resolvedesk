import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
export function RefundDecision({ id, canDecide, refresh }) {
  const [review, setReview] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReview(null);
    setError('');
    api
      .refundReview(id)
      .then((r) => {
        if (active) setReview(r);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, refresh]);
  async function decide(decision) {
    setBusy(true);
    setError('');
    try {
      setReview(await api.decideRefund(id, decision, review.message_id));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!review) return null;
  return (
    <div className="rd-assignment">
      <strong>Refund review</strong>
      {review.decision ? (
        <span>Decision recorded · {review.decision}</span>
      ) : canDecide ? (
        <>
          <button
            className="rd-secondary"
            disabled={busy}
            onClick={() => decide('approve')}
          >
            Record approval
          </button>
          <button
            className="rd-secondary"
            disabled={busy}
            onClick={() => decide('decline')}
          >
            Record decline
          </button>
        </>
      ) : (
        <span>Awaiting reviewer</span>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
