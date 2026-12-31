import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { guessLocation, incomingItem, shortAmount, type IncomingItem } from '../domain/foods';
import { believableSize } from '../domain/stock';
import type { InventoryState, StorageLocation } from '../domain/types';
import { lookupProduct, normalizeBarcode } from '../scanner/lookup';
import { ScanGate } from '../scanner/scanGate';
import { PageHeader } from './parts';

const COUNTED = /^(?:packages?|cans?|bottles?|bags?|cartons?|boxe?s?|each)$/i;

function cameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError')
    return 'Camera access is off. Allow it in your browser’s site permissions, or type the barcode.';
  if (name === 'NotFoundError') return 'No camera was found. You can type the barcode instead.';
  if (name === 'NotReadableError')
    return 'Another app is using the camera. Close it and try again, or type the barcode.';
  return 'The camera couldn’t start. Try again, or type the barcode.';
}

/** Scan one package after another. Names, amounts, and places are checked on the Add page. */
export function ScanPage({
  inventory,
  items,
  place,
  onChange,
  onDone,
}: {
  inventory: InventoryState;
  items: readonly IncomingItem[];
  place: StorageLocation;
  onChange: (update: (items: readonly IncomingItem[]) => IncomingItem[]) => void;
  onDone: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const gate = useRef(new ScanGate());
  const finding = useRef(false);
  const [camera, setCamera] = useState<'starting' | 'on' | 'off'>('starting');
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const [code, setCode] = useState('');
  const latest = useRef({ inventory, items, place, onChange });
  latest.current = { inventory, items, place, onChange };

  const add = useCallback(async (barcode: string) => {
    if (finding.current) return;
    finding.current = true;
    setProblem('');
    setMessage('Looking it up…');
    try {
      const { inventory, items, place, onChange } = latest.current;
      const again = items.find((item) => item.barcode === barcode);
      if (again) {
        const one = believableSize(again.packageQuantity)?.quantity ?? 1;
        const quantity = String((Number(again.quantity) || 0) + one);
        onChange((all) => all.map((item) => (item.id === again.id ? { ...item, quantity } : item)));
        setMessage(
          `${again.name || 'That one'} again: now ${shortAmount(Number(quantity), again.unit)}.`,
        );
        return;
      }
      // Barcodes seen before work without a connection.
      const known = inventory.products.find(
        (product) => product.barcode && normalizeBarcode(product.barcode) === barcode,
      );
      const result = known ? null : await lookupProduct(barcode);
      const found = result?.status === 'found' ? result.product : undefined;
      const size = believableSize(known?.packageQuantity ?? found?.packageQuantity);
      const name = known?.name ?? found?.name ?? '';
      const identity = found?.ingredientIdentity;
      const item: IncomingItem = {
        ...incomingItem(inventory, {
          name,
          quantity: size?.quantity ?? 1,
          unit: size?.unit ?? 'package',
        }),
        location: guessLocation(inventory, name || (identity?.candidates[0] ?? ''), place),
        barcode,
        ...(known?.brand || found?.brand ? { brand: known?.brand ?? found?.brand } : {}),
        ...(identity?.confidence === 'clear' ? { ingredientName: identity.candidates[0] } : {}),
        ...(size && !COUNTED.test(size.unit) ? { packageQuantity: size } : {}),
      };
      onChange((all) => [...all, item]);
      setMessage(
        name
          ? `${name} added.`
          : result?.status === 'unavailable'
            ? 'Couldn’t look that up right now. Name it on the next screen.'
            : 'Not a known product. Name it on the next screen and Mise will remember it.',
      );
    } finally {
      finding.current = false;
      gate.current.resetObservations();
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let controls: { stop: () => void } | null = null;
    const stop = () => {
      stopped = true;
      controls?.stop();
      stream?.getTracks().forEach((track) => track.stop());
    };
    const start = async () => {
      setCamera('starting');
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
          throw new DOMException('', 'NotFoundError');
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, NotFoundException }] =
          await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
        const opened = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        stream = opened;
        if (stopped || !video.current) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        const reader = new BrowserMultiFormatReader(undefined, {
          delayBetweenScanSuccess: 350,
          delayBetweenScanAttempts: 250,
        });
        reader.possibleFormats = [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
        ];
        controls = await reader.decodeFromStream(opened, video.current, (result, error) => {
          if (stopped || finding.current) return;
          const now = performance.now();
          if (!result) {
            // A checksum error may still be a barcode in view; only "none seen" re-arms.
            if (error instanceof NotFoundException) gate.current.observe(null, now, true);
            else gate.current.resetObservations();
            return;
          }
          const barcode = normalizeBarcode(
            result.getText(),
            result.getBarcodeFormat() === BarcodeFormat.UPC_E ? 'UPC_E' : undefined,
          );
          if (!barcode) gate.current.resetObservations();
          else if (gate.current.observe(barcode, now, true)) {
            navigator.vibrate?.(60);
            void add(barcode);
          }
        });
        if (stopped) stop();
        else setCamera('on');
      } catch (error) {
        if (stopped) return;
        stop();
        setCamera('off');
        setProblem(cameraError(error));
      }
    };
    void start();
    const hide = () => {
      if (document.visibilityState === 'hidden') {
        stop();
        setCamera('off');
      }
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      stop();
    };
  }, [add, attempt]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const barcode = normalizeBarcode(code);
    if (!barcode) {
      setProblem('Enter the whole barcode, including the first and last digits.');
      return;
    }
    setCode('');
    void add(barcode);
  }

  return (
    <>
      <PageHeader title="Scan" parent={['add']} />
      <div className="camera">
        <video
          ref={video}
          muted
          playsInline
          autoPlay
          aria-label="Barcode camera"
          hidden={camera !== 'on'}
        />
        {camera === 'on' && <span className="camera-target" aria-hidden="true" />}
        {camera === 'starting' && <p>Starting camera…</p>}
        {camera === 'off' && (
          <button className="button" onClick={() => setAttempt(attempt + 1)}>
            Start camera
          </button>
        )}
      </div>
      <p className="lead" role="status">
        {message || 'Hold a barcode in the frame. Move it away before the next one.'}
      </p>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <form className="entry" onSubmit={submit}>
        <input
          className="field"
          aria-label="Barcode"
          placeholder="Or type the barcode"
          inputMode="numeric"
          autoComplete="off"
          maxLength={24}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <button className="button" disabled={!code.trim()}>
          Add
        </button>
      </form>
      <p className="hint">
        Product names come from{' '}
        <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">
          Open Food Facts
        </a>
        . Only the barcode is sent.
      </p>
      <div className="dock">
        <button className="button primary wide" onClick={onDone}>
          {items.length ? `Check ${items.length} ${items.length === 1 ? 'food' : 'foods'}` : 'Done'}
        </button>
      </div>
    </>
  );
}
