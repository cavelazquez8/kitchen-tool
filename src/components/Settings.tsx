import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { checkAi, forgetAiAddress, readAiAddress, saveAiAddress } from '../ai/localAi';
import { act, showToast } from '../app/store';
import { generateMarkdown } from '../domain/export';
import { addTool, removeTool, todayDate } from '../domain/inventory';
import type { InventoryState } from '../domain/types';
import { getInventoryRepository } from '../lib/repository';
import {
  buildProfileBackup,
  MAX_PROFILE_BACKUP_BYTES,
  parseProfileBackup,
  stageProfileBackupFiles,
  type ProfileBackup,
} from '../profile/backup';
import { TOOL_CATALOG } from '../recipes/catalog';
import { Confirm, PageHeader } from './parts';

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

/** One address, checked as soon as it is saved. There is no key to copy or keep. */
function YourAi() {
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
      setStatus({ ok: true, text: `Connected. Using ${await checkAi(next)}.` });
    } catch (error) {
      setStatus({ ok: false, text: message(error, 'Could not connect.') });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2>Your AI</h2>
      <form
        className="group card"
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <label>
          Address
          <input
            className="field"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="my-computer.my-network.ts.net"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
          />
        </label>
        <p className="hint">
          Runs on your own computer. Only your Tailscale account can use it from this site.
        </p>
        {status && (
          <p className={status.ok ? 'good' : 'error'} role={status.ok ? 'status' : 'alert'}>
            {status.text}
          </p>
        )}
        <div className="buttons">
          <button className="button" disabled={busy || !address.trim()}>
            {busy ? 'Connecting…' : saved === address.trim() ? 'Check connection' : 'Connect'}
          </button>
          {saved && (
            <button
              type="button"
              className="button quiet"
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
    </section>
  );
}

function Tools({ inventory }: { inventory: InventoryState }) {
  const [name, setName] = useState('');
  return (
    <section>
      <h2>Kitchen tools</h2>
      <p className="hint">Your AI is told about these when it suggests what to cook.</p>
      <form
        className="entry"
        onSubmit={(event) => {
          event.preventDefault();
          const tool = name.trim();
          if (!tool) return;
          const id = crypto.randomUUID();
          void act((state) =>
            state.tools.some((item) => item.name.toLowerCase() === tool.toLowerCase())
              ? state
              : addTool(state, { id, name: tool }),
          ).then((saved) => saved && setName(''));
        }}
      >
        <datalist id="tools">
          {TOOL_CATALOG.map((tool) => (
            <option key={tool} value={tool} />
          ))}
        </datalist>
        <input
          className="field"
          aria-label="Tool"
          placeholder="Air fryer"
          list="tools"
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button className="button" disabled={!name.trim()}>
          Add
        </button>
      </form>
      {inventory.tools.length > 0 && (
        <div className="chips">
          {inventory.tools.map((tool) => (
            <span className="chip" key={tool.id}>
              <span>{tool.name}</span>
              <button
                aria-label={`Remove ${tool.name}`}
                onClick={() =>
                  void act(
                    (state) => removeTool(state, tool.id),
                    `${tool.name} removed.`,
                    (state) =>
                      state.tools.some((item) => item.id === tool.id)
                        ? state
                        : { ...state, tools: [...state.tools, tool] },
                  )
                }
              >
                <X size={16} />
              </button>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function Backup({ inventory }: { inventory: InventoryState }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<ProfileBackup | null>(null);
  async function download() {
    setBusy(true);
    try {
      const backup = await buildProfileBackup(inventory);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify({ ...backup, exportedAt: new Date().toISOString() }, null, 2)], {
          type: 'application/json',
        }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `mise-backup-${todayDate()}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      showToast({ text: message(error, 'The backup couldn’t be made.') });
    } finally {
      setBusy(false);
    }
  }
  async function read(file: File) {
    try {
      if (file.size > MAX_PROFILE_BACKUP_BYTES) throw new Error('This backup is too large.');
      setRestoring(parseProfileBackup(JSON.parse(await file.text())));
    } catch (error) {
      showToast({
        text:
          error instanceof SyntaxError
            ? 'That file isn’t a Mise backup.'
            : message(error, 'That backup couldn’t be read.'),
      });
    }
  }
  async function restore(backup: ProfileBackup) {
    setBusy(true);
    try {
      const staged = await stageProfileBackupFiles(backup, inventory);
      try {
        await getInventoryRepository().replace(staged.inventory);
      } catch (error) {
        await staged.rollback();
        throw error;
      }
      await staged.commit();
      setRestoring(null);
      showToast({ text: 'Kitchen restored.' });
    } catch (error) {
      showToast({ text: message(error, 'The backup couldn’t be restored.') });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h2>Backup</h2>
      <p className="hint">
        Your kitchen is saved only in this browser. A backup holds everything, and moves it to
        another device.
      </p>
      <div className="buttons">
        <button className="button" disabled={busy} onClick={() => void download()}>
          Download backup
        </button>
        <button className="button" disabled={busy} onClick={() => picker.current?.click()}>
          Restore backup
        </button>
        <input
          ref={picker}
          hidden
          type="file"
          accept=".json,application/json"
          aria-label="Backup file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void read(file);
          }}
        />
      </div>
      {restoring && (
        <Confirm
          title="Replace this kitchen?"
          text={`The backup has ${restoring.inventory.batches.length} purchases and ${restoring.inventory.recipes?.length ?? 0} recipes. Everything in this browser is replaced, and this can’t be undone.`}
          action="Replace"
          busy={busy}
          onConfirm={() => void restore(restoring)}
          onCancel={() => setRestoring(null)}
        />
      )}
    </section>
  );
}

function Copy({ inventory }: { inventory: InventoryState }) {
  const [fallback, setFallback] = useState('');
  async function copy() {
    const text = generateMarkdown(inventory);
    try {
      await navigator.clipboard.writeText(text);
      setFallback('');
      showToast({ text: 'Inventory copied.' });
    } catch {
      setFallback(text);
    }
  }
  return (
    <section>
      <h2>Copy inventory</h2>
      <p className="hint">Your food and tools as text, to paste somewhere else.</p>
      <div className="buttons">
        <button className="button" onClick={() => void copy()}>
          Copy inventory
        </button>
      </div>
      {fallback && (
        <>
          <p className="hint" role="status">
            Your browser blocked copying. Select the text below and copy it.
          </p>
          <textarea
            className="field editor"
            aria-label="Inventory text"
            readOnly
            rows={10}
            value={fallback}
            onFocus={(event) => event.target.select()}
          />
        </>
      )}
    </section>
  );
}

export function SettingsPage({ inventory }: { inventory: InventoryState }) {
  return (
    <>
      <PageHeader title="Settings" />
      <YourAi />
      <Tools inventory={inventory} />
      <Backup inventory={inventory} />
      <Copy inventory={inventory} />
    </>
  );
}
