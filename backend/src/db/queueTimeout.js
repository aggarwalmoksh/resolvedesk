// Shorter than the one-minute triage lease, including time for the model call.
export const queueTimeoutMs = 20_000;

export function queueDeadline() {
  return AbortSignal.timeout(queueTimeoutMs);
}
