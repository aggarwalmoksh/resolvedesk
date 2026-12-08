import React, { useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { importPolicy } from './importPolicy';
import { PageHeading } from '../../workspace/controls';

const newPolicy = () => ({
  policy_id: crypto.randomUUID(),
  version: 0,
  title: '',
  body: '',
  audience: 'customer',
});
function publication(row) {
  if (!row.published_version) return 'No published revision';
  const audience = row.published_audience === 'customer' ? 'Customer-shareable' : 'Internal team only';
  return `Published v${row.published_version} · ${audience}`;
}
export function PoliciesPage() {
  const { org, user } = useAuth();
  if (user?.role !== 'owner') return <Navigate to="/app" replace />;
  return <PolicyEditor key={org.id} />;
}
function PolicyEditor() {
  const [rows, setRows] = useState([]),
    [draft, setDraft] = useState(newPolicy);
  const [busy, setBusy] = useState(true),
    [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api
      .listPolicies()
      .then((data) => {
        if (active) setRows(data);
      })
      .catch((e) => {
        if (active) setNotice(e.message);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  const [conflict, setConflict] = useState(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef(null);
  async function readFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setNotice('Reading document…');
    try {
      const imported = await importPolicy(file);
      setConflict(null);
      setDraft({ ...newPolicy(), ...imported, audience: 'staff' });
      setNotice('Review the extracted text, especially tables and exceptions, then save or publish.');
    } catch (error) {
      setNotice(error.message || 'Could not read this document. Try pasting the text.');
    } finally {
      setBusy(false);
    }
  }
  function field(name, value) {
    setDraft((old) => ({ ...old, [name]: value }));
    setNotice('');
  }
  async function save(event) {
    event.preventDefault();
    if (busy || conflict) return;
    setSaving(true);
    const status = event.nativeEvent.submitter?.value || 'draft';
    setBusy(true);
    setNotice('');
    try {
      const row = await api.savePolicy({ ...draft, status });
      setRows((old) => [
        row,
        ...old.filter((p) => p.policy_id !== row.policy_id),
      ]);
      setDraft(local => local === draft ? row : { ...local, version: row.version, published_version: row.published_version, published_audience: row.published_audience });
      setNotice(status === 'published' ? 'Policy published.' : 'Draft saved.');
    } catch (e) {
      if (e.status === 409 && e.current) {
        setConflict(e.current);
        setRows(old => [e.current, ...old.filter(p => p.policy_id !== e.current.policy_id)]);
      }
      setNotice(e.message);
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }
  return (
    <>
      <PageHeading
        title="Workspace policies"
        description="Manage the guidance your team uses to handle complaints."
      />
      <div className="rd-org-settings">
        <section className="rd-panel rd-org-details">
          <div className="rd-panel-heading">
            <h2>Policies</h2>
          </div>
          <div className="rd-form">
            <button
              disabled={busy}
              className="rd-secondary"
              onClick={() => {
                setConflict(null);
                setDraft(newPolicy());
                setNotice('');
              }}
            >
              New policy
            </button>
            {rows.map((p) => (
              <button
                key={p.policy_id}
                disabled={busy}
                className="rd-secondary"
                onClick={() => {
                  setConflict(null);
                  setDraft(p);
                  setNotice('');
                }}
              >
                {p.title} · {p.status} · v{p.version}<br />{publication(p)}
              </button>
            ))}
          </div>
        </section>
        <section className="rd-panel rd-org-details">
          <div className="rd-panel-heading">
            <h2>{draft.version ? 'Edit policy' : 'Add policy'}</h2>
          </div>
          <form className="rd-form" onSubmit={save}>
            <p>{publication(conflict || draft)}</p>
            <input ref={fileInput} type="file" hidden accept=".txt,.docx,.pdf" onChange={readFile} />
            <button type="button" className="rd-secondary" disabled={busy} onClick={() => {
              if ((draft.title || draft.body) && !window.confirm('Open a new policy from a document? Unsaved edits will be replaced.')) return;
              fileInput.current.click();
            }}>Import policy document</button>
            <small>TXT, DOCX or text-based PDF · up to 2 MB and 16,000 characters</small>
            <label>
              Title
              <input
                disabled={busy && !saving}
                required
                maxLength={160}
                value={draft.title}
                onChange={(e) => field('title', e.target.value)}
              />
            </label>
            <label>
              Audience
              <select
                disabled={busy && !saving}
                value={draft.audience}
                onChange={(e) => field('audience', e.target.value)}
              >
                <option value="customer">Can be shared with customers</option>
                <option value="staff">Internal team only</option>
              </select>
            </label>
            <label>
              Policy text
              <textarea
                rows={8}
                disabled={busy && !saving}
                required
                maxLength={16000}
                placeholder="Paste your policy. Keep exceptions with the rule they apply to."
                value={draft.body}
                onChange={(e) => field('body', e.target.value)}
              />
            </label>
            <div className="rd-org-form-actions">
              <button className="rd-secondary" value="draft" disabled={busy || !!conflict}>
                Save draft
              </button>
              <button className="rd-primary" value="published" disabled={busy || !!conflict}>
                Publish policy
              </button>
            </div>
            {conflict && <section aria-label="Revision conflict">
              <h3>Saved revision {conflict.version}</h3>
              <p>{conflict.title} · {conflict.audience} · {conflict.status}</p>
              <pre style={{whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'}}>{conflict.body}</pre>
              <button type="button" onClick={() => {
                setDraft(local => ({ ...local, version: conflict.version, published_version: conflict.published_version, published_audience: conflict.published_audience }));
                setConflict(null);
                setNotice('Your edits are ready to review and save as a new revision.');
              }}>Keep my edits and continue</button>
              <button type="button" onClick={() => {
                setDraft(conflict);
                setRows(old => [conflict, ...old.filter(p => p.policy_id !== conflict.policy_id)]);
                setConflict(null);
                setNotice('Loaded the saved revision.');
              }}>Use saved revision</button>
            </section>}
            {notice && <p role="status">{notice}</p>}
          </form>
        </section>
      </div>
    </>
  );
}
