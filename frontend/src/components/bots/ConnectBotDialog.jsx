import React, { useState } from 'react';
import { Plug } from 'lucide-react';
import { ActionButton, holdActionResult } from '../../ui/ActionButton';
import { useData } from '../../context/DataContext';
import { WorkspaceDialog } from '../../workspace/controls';

export function ConnectBotDialog({ onClose }) {
  const { linkBot } = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function connect(event) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const token = data.get('token').trim();
    const title = data.get('title').trim();
    setError('');
    if (!/^\d+:[\w-]{35}$/.test(token) || !title) {
      setError('Enter a bot name and the full token from BotFather.');
      return;
    }
    setBusy('pending');
    try { await linkBot({ bot_token: token, bot_title: title }); setBusy('success'); await holdActionResult(); onClose(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <WorkspaceDialog title="Connect a Telegram bot" onClose={() => !busy && onClose()}>
    <form className="rd-form" onSubmit={connect}>
      <label>Bot name<input name="title" autoComplete="off" required placeholder="Enter a bot name" autoFocus /></label>
      <label>BotFather token<input name="token" type="password" autoComplete="new-password" placeholder="Paste your BotFather token" required /></label>
      {error && <p className="rd-form-error" role="alert">{error}</p>}
      <ActionButton type="submit" label="Connect bot" hover="Connect Telegram bot" pressed="Connecting…" pending="Connecting…" icon={Plug} effect="connect" success="Bot connected" state={busy || undefined} />
    </form>
  </WorkspaceDialog>;
}
