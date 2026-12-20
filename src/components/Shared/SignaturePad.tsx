import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface SignaturePadHandle {
  getSignatureDataUrl: () => string | undefined;
}

interface SignaturePadProps {
  value?: string;
  onChange: (dataUrl: string | undefined) => void;
  label?: string;
}

const UNINITIALIZED_SIGNATURE = Symbol('uninitialized');
const MAX_COMPACT_SIGNATURE_CHARS = 18000;

/**
 * Exports a crisp white-background PNG data URL sized safely for Google Sheets
 * cell persistence (keeping both Gel + Depilação signatures well below the 50k limit).
 */
function exportCompactSignaturePng(canvas: HTMLCanvasElement): string {
  const full = canvas.toDataURL('image/png');
  if (full.length <= MAX_COMPACT_SIGNATURE_CHARS || typeof document === 'undefined') {
    return full;
  }
  const steps: Array<[number, number]> = [
    [360, 104],
    [280, 80]
  ];
  for (const [w, h] of steps) {
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tCtx = tmp.getContext('2d');
    if (!tCtx) continue;
    tCtx.fillStyle = '#FFFFFF';
    tCtx.fillRect(0, 0, w, h);
    tCtx.drawImage(canvas, 0, 0, w, h);
    const candidate = tmp.toDataURL('image/png');
    if (candidate.length <= MAX_COMPACT_SIGNATURE_CHARS || w === 280) {
      return candidate;
    }
  }
  return full;
}

export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(({
  value,
  onChange,
  label = 'Assinatura Digital (use o dedo na tela ou o mouse)'
}, ref) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const hasStrokeRef = useRef(Boolean(value));
  const lastEmittedValueRef = useRef<string | undefined | typeof UNINITIALIZED_SIGNATURE>(UNINITIALIZED_SIGNATURE);
  const [hasSignature, setHasSignature] = useState(Boolean(value));

  useImperativeHandle(ref, () => ({
    getSignatureDataUrl: () => {
      if (!hasStrokeRef.current) return undefined;
      const canvas = canvasRef.current;
      if (!canvas) {
        return typeof lastEmittedValueRef.current === 'string' ? lastEmittedValueRef.current : value;
      }
      const dataUrl = exportCompactSignaturePng(canvas);
      lastEmittedValueRef.current = dataUrl;
      return dataUrl;
    }
  }), [value]);

  useEffect(() => {
    // Ignore updates triggered by our own onChange(dataUrl) emission so we never
    // clear/flash the canvas or race against the user's next stroke.
    if (value === lastEmittedValueRef.current) return;
    lastEmittedValueRef.current = value;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (value && value.startsWith('data:image/')) {
      const img = new Image();
      img.onload = () => {
        if (cancelled || isDrawingRef.current) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        hasStrokeRef.current = true;
        setHasSignature(true);
      };
      img.src = value;
    } else {
      hasStrokeRef.current = false;
      setHasSignature(false);
    }

    return () => {
      cancelled = true;
    };
  }, [value]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    const { x, y } = getPoint(e);
    ctx.strokeStyle = '#3D2E25';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();
    isDrawingRef.current = true;
    hasStrokeRef.current = true;
    setHasSignature(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getPoint(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {}
    if (hasStrokeRef.current) {
      setHasSignature(true);
      const dataUrl = exportCompactSignaturePng(canvas);
      lastEmittedValueRef.current = dataUrl;
      onChange(dataUrl);
    }
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    hasStrokeRef.current = false;
    setHasSignature(false);
    lastEmittedValueRef.current = undefined;
    onChange(undefined);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[#49382E] flex items-center gap-1.5">
          <span className="material-symbols-outlined text-[16px] text-[#D4AF37]">draw</span>
          <span>{label}</span>
        </label>
        <button
          type="button"
          onClick={handleClear}
          className="text-[11px] font-semibold text-[#786C63] hover:text-[#49382E] underline cursor-pointer"
        >
          Limpar assinatura
        </button>
      </div>
      <div className="rounded-2xl border-2 border-dashed border-[#D4AF37]/70 bg-white overflow-hidden relative">
        <canvas
          ref={canvasRef}
          width={440}
          height={130}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          onLostPointerCapture={finishStroke}
          className="w-full h-[140px] touch-none cursor-crosshair block"
        />
        {!hasSignature && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[#A39A90] font-jakarta">
            Assine aqui com o dedo ou mouse
          </div>
        )}
      </div>
      <p className="text-[10px] text-[#786C63]">
        {hasSignature ? 'Assinatura capturada com sucesso.' : 'A assinatura digital fica vinculada com data e hora à ficha da cliente.'}
      </p>
    </div>
  );
});

SignaturePad.displayName = 'SignaturePad';
