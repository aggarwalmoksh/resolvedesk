import React, { useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { importPolicy } from './importPolicy';
import { PageHeading } from '../../workspace/controls';
import { DEMO_POLICIES } from '../../../../shared/demoPolicies';
import { splitPolicySections } from '../../../../shared/policySections.js';

const newPolicy = () => ({
  policy_id: crypto.randomUUID(),
  version: 0,
  title: '',
  body: '',
  audience: 'staff',
  section_access: [],
});
function publication(row) {
  if (!row.published_version) return 'No published revision';
  const scopes = row.published_section_access || row.section_access || [];
  const hasCustomer = scopes.some(scope => scope.audience === 'customer');
  const hasStaff = scopes.some(scope => scope.audience === 'staff');
  const audience = hasCustomer && hasStaff ? 'Mixed access' : row.published_audience === 'customer' ? 'Customer-shareable' : 'Internal team only';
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
  const [aiFeatures, setAiFeatures] = useState(null);
  const [featureBusy, setFeatureBusy] = useState(false);
  const [samplesBusy, setSamplesBusy] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [busy, setBusy] = useState(true),
    [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([api.listPolicies(), api.aiFeatures()])
      .then(([policies, features]) => {
        if (active) { setRows(policies); setAiFeatures(features); }
      })
      .catch((e) => { if (active) setNotice(e.message); })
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
  const editorDialog = useRef(null);
  useEffect(() => {
    const dialog = editorDialog.current;
    if (!dialog) return;
    if (editorOpen && !dialog.open) dialog.showModal();
    else if (!editorOpen && dialog.open) dialog.close();
  }, [editorOpen]);
  const sections = splitPolicySections(draft.body);
  function openEditor(policy = newPolicy()) {
    const parsed = splitPolicySections(policy.body);
    const section_access = parsed.map(section => ({
      section_index: section.sectionIndex,
      audience: policy.section_access?.find(scope => scope.section_index === section.sectionIndex)?.audience || policy.audience || 'staff',
    }));
    setConflict(null);
    setDraft({ ...newPolicy(), ...policy, section_access });
    setNotice('');
    setEditorOpen(true);
  }
  function changeBody(body) {
    const oldSections = splitPolicySections(draft.body);
    const nextSections = splitPolicySections(body);
    const section_access = nextSections.map(section => {
      const previous = oldSections[section.sectionIndex];
      const scope = previous?.headingPath === section.headingPath
        ? draft.section_access?.find(item => item.section_index === previous.sectionIndex)?.audience
        : null;
      return { section_index: section.sectionIndex, audience: scope || 'staff' };
    });
    setDraft(old => ({ ...old, body, section_access }));
    setNotice('');
  }
  function setSectionAudience(sectionIndex, audience) {
    setDraft(old => ({ ...old, section_access: sections.map(section => ({
      section_index: section.sectionIndex,
      audience: section.sectionIndex === sectionIndex ? audience :
        old.section_access?.find(scope => scope.section_index === section.sectionIndex)?.audience || 'staff',
    })) }));
  }
  async function toggleAiReplies() {
    if (!aiFeatures || featureBusy) return;
    setFeatureBusy(true);
    setNotice('');
    try {
      const enabled = !aiFeatures.auto_reply_enabled;
      const saved = await api.saveAiFeatures(enabled
        ? { ticketAssist: true, autoReply: true, autoReplyFrom: new Date().toISOString() }
        : { autoReply: false });
      setAiFeatures(saved);
      setNotice(enabled ? 'AI customer replies are on. The AI will ask for missing details in Telegram and use published customer policies.' : 'AI customer replies are off. The AI can prepare internal notes for staff review.');
    } catch (error) { setNotice(error.message); }
    finally { setFeatureBusy(false); }
  }
  async function loadSamplePolicies() {
    if (samplesBusy) return;
    const missing = DEMO_POLICIES.filter(template => !rows.some(row => row.title === template.title));
    if (!missing.length) { setNotice('Sample refund, support, and leave guides are already in this workspace.'); return; }
    setSamplesBusy(true);
    setNotice('Adding and indexing sample guides…');
    try {
      const added = [];
      for (const template of missing) {
        const row = await api.savePolicy({ ...template, policy_id: crypto.randomUUID(), version: 0 });
        added.push(row);
      }
      setRows(old => [...added, ...old]);
      setNotice('Sample guides are published and searchable. Replace or supplement them with your approved policies before using AI replies with customers.');
    } catch (error) { setNotice(`Some sample guides may have been added. Refresh the page before retrying. ${error.message}`); }
    finally { setSamplesBusy(false); }
  }
  async function readFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setNotice('Reading document…');
    try {
      const imported = await importPolicy(file);
      openEditor({ ...newPolicy(), ...imported, audience: 'staff', section_access: [] });
      setNotice('Review the extracted text, section access, tables, and exceptions before publishing.');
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
      const currentSections = splitPolicySections(draft.body);
      const section_access = currentSections.map(section => ({
        section_index: section.sectionIndex,
        audience: draft.section_access?.find(scope => scope.section_index === section.sectionIndex)?.audience || 'staff',
      }));
      const audience = section_access.length && section_access.every(scope => scope.audience === 'customer') ? 'customer' : 'staff';
      const row = await api.savePolicy({ ...draft, audience, section_access, status });
      setRows((old) => [
        row,
        ...old.filter((p) => p.policy_id !== row.policy_id),
      ]);
      setDraft(local => local === draft ? row : { ...local, version: row.version, published_version: row.published_version, published_audience: row.published_audience });
      setNotice(status === 'published' ? 'Policy published.' : 'Draft saved.');
      setEditorOpen(false);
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
        <div className="rd-policy-primary">
        <section className="rd-panel rd-org-details">
          <div className="rd-panel-heading"><div><h2>AI customer replies</h2><p>AI asks for missing details in Telegram, answers from published customer policies, and hands off decisions that need a person.</p></div></div>
          <div className="rd-form"><button type="button" className={aiFeatures?.auto_reply_enabled ? 'rd-primary' : 'rd-secondary'} disabled={!aiFeatures || featureBusy} onClick={toggleAiReplies}>{featureBusy ? 'Saving…' : aiFeatures?.auto_reply_enabled ? 'Turn AI replies off' : 'Turn AI replies on'}</button></div>
        </section>
        <section className="rd-panel rd-org-details">
          <div className="rd-panel-heading">
            <div><h2>Add policy</h2><p>Import a guide or start writing. Review section access before publishing.</p></div>
          </div>
          <div className="rd-form">
            <input ref={fileInput} type="file" hidden accept=".txt,.docx,.pdf" onChange={readFile} />
            <button type="button" className="rd-secondary" disabled={busy} onClick={() => {
              fileInput.current.click();
            }}>Import policy document</button>
            <small>TXT, DOCX or text-based PDF · up to 2 MB and 16,000 characters</small>
            <button type="button" className="rd-primary" onClick={() => openEditor()}>Write a policy</button>
          </div>
        </section>
        </div>
        <section className="rd-panel rd-org-details">
          <div className="rd-panel-heading">
            <div><h2>Policies</h2><p>Policies share one workspace knowledge base and are indexed for AI search.</p></div>
          </div>
          <div className="rd-form">
            <button type="button" disabled={busy || samplesBusy} className="rd-secondary" onClick={loadSamplePolicies}>{samplesBusy ? 'Adding sample guides…' : 'Add sample refund, support, and leave guides'}</button>
            <button
              disabled={busy}
              className="rd-secondary"
              onClick={() => openEditor()}
            >
              New policy
            </button>
            {rows.map((p) => (
              <button
                key={p.policy_id}
                disabled={busy}
                className="rd-secondary rd-policy-entry"
                onClick={() => openEditor(p)}
              >
                {p.title} · {p.status} · v{p.version}<br />{publication(p)}
              </button>
            ))}
          </div>
        </section>
      </div>
      {notice && !editorOpen && <p className="rd-policy-notice" role="status">{notice}</p>}
      <dialog ref={editorDialog} className="rd-policy-editor-dialog" onCancel={event => { event.preventDefault(); setEditorOpen(false); }}>
        <section className="rd-policy-editor" aria-labelledby="rd-policy-editor-title">
          <header className="rd-policy-editor-header">
            <div><span className="rd-policy-kicker">WORKSPACE KNOWLEDGE</span><h2 id="rd-policy-editor-title">{draft.version ? 'Edit policy' : 'Review policy'}</h2><p>Review the extracted text and choose which sections customer bots may use.</p></div>
            <button type="button" className="rd-secondary" aria-label="Close editor" onClick={() => setEditorOpen(false)}>Close</button>
          </header>
          <form className="rd-policy-editor-form" onSubmit={save}>
            <label className="rd-policy-title-field">Document title<input disabled={busy && !saving} required maxLength={160} value={draft.title} onChange={e => field('title', e.target.value)} placeholder="e.g. Returns and refunds" /></label>
            <div className="rd-policy-editor-grid">
              <label className="rd-policy-body-field">Policy text<textarea disabled={busy && !saving} required maxLength={16000} value={draft.body} onChange={e => changeBody(e.target.value)} placeholder="Paste or edit the full policy here. Use headings to organize sections." /></label>
              <aside className="rd-policy-access-panel">
                <div><h3>Section access</h3><p>Internal is the safe default. Customer bots only receive sections marked customer-safe.</p></div>
                {sections.map(section => {
                  const value = draft.section_access?.find(scope => scope.section_index === section.sectionIndex)?.audience || 'staff';
                  return <div className="rd-policy-access-row" key={section.sectionIndex}>
                    <strong>{section.headingPath || `Opening section ${section.sectionIndex + 1}`}</strong>
                    <p>{section.content.slice(0, 150)}{section.content.length > 150 ? '…' : ''}</p>
                    <div role="group" aria-label={`Access for ${section.headingPath || 'opening section'}`} className="rd-policy-scope-toggle">
                      <button type="button" aria-pressed={value === 'staff'} className={value === 'staff' ? 'is-active' : ''} onClick={() => setSectionAudience(section.sectionIndex, 'staff')}>Internal only</button>
                      <button type="button" aria-pressed={value === 'customer'} className={value === 'customer' ? 'is-active' : ''} onClick={() => setSectionAudience(section.sectionIndex, 'customer')}>Customer-safe</button>
                    </div>
                  </div>;
                })}
                {!sections.length && <p className="rd-policy-empty-sections">Add policy text to review its sections.</p>}
              </aside>
            </div>
            {conflict && <section className="rd-policy-conflict" aria-label="Revision conflict"><strong>A newer version was saved.</strong><p>{conflict.title} · v{conflict.version}</p><div><button type="button" className="rd-secondary" onClick={() => { setDraft(old => ({ ...old, version: conflict.version, published_version: conflict.published_version, published_audience: conflict.published_audience, published_section_access: conflict.published_section_access })); setConflict(null); setNotice('Your edits are ready to save as a new revision.'); }}>Keep my edits</button><button type="button" className="rd-secondary" onClick={() => openEditor(conflict)}>Load saved version</button></div></section>}
            {notice && <p role="status" className="rd-policy-editor-notice">{notice}</p>}
            <footer className="rd-policy-editor-footer"><span>Imported content stays a draft until you publish it.</span><div><button className="rd-secondary" value="draft" disabled={busy || !!conflict}>{saving ? 'Saving…' : 'Save draft'}</button><button className="rd-primary" value="published" disabled={busy || !!conflict}>{saving ? 'Publishing…' : 'Publish policy'}</button></div></footer>
          </form>
        </section>
      </dialog>
    </>
  );
}
