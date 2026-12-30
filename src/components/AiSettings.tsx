import { useState } from 'react';
import { checkAi, forgetAiAddress, readAiAddress, saveAiAddress } from '../ai/localAi';

/** One address, checked as soon as it is saved. There is no key to copy or keep. */
export function AiSettings() {
  const [saved, setSaved] = useState(readAiAddress);
  const [address, setAddress] = useState(saved ?? '');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  async function connect() {
    setBusy(true);
    setStatus(null);
    try {
      const next = saveAiAddress(address);
      setSaved(next);
      setAddress(next);
      const model = await checkAi(next);
      setStatus({ ok: true, text: `Connected. Using ${model}.` });
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : 'Could not connect.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-section">
      <h3>Your AI</h3>
      <p className="settings-note">
        Runs on your own computer. Only your Tailscale account can use it, and only from this site.
      </p>
      <form
        className="item-form"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <label>
          Address
          <input
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="my-computer.my-network.ts.net"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
          />
        </label>
        {status && (
          <p
            className={status.ok ? 'settings-note' : 'form-error'}
            role={status.ok ? 'status' : 'alert'}
          >
            {status.text}
          </p>
        )}
        <div className="backup-actions">
          <button className="button secondary" disabled={busy || !address.trim()}>
            {busy ? 'Connecting…' : saved === address.trim() ? 'Check connection' : 'Connect'}
          </button>
          {saved && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => {
                forgetAiAddress();
                setSaved(null);
                setAddress('');
                setStatus(null);
              }}
            >
              Disconnect
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
