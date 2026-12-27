/** Graba con el micrófono y pide al propio ordenador que lo transcriba. */
import { serverToken } from '../transport/serverToken.js';

const HZ = 16_000;

export interface Grabacion {
  /** Para y devuelve el texto. */
  acabar(): Promise<string>;
  cancelar(): void;
  /** Volumen de ahora, de 0 a 1. */
  nivel(): number;
}

export const puedeDictar = (): boolean =>
  window.isSecureContext && !!navigator.mediaDevices && 'MediaRecorder' in window;

async function aPcm(blob: Blob): Promise<ArrayBuffer> {
  const ctx = new AudioContext({ sampleRate: HZ });
  try {
    // decodeAudioData ya lo pasa a la frecuencia del contexto.
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    const pcm = new Int16Array(audio.length);
    const canales = Array.from({ length: audio.numberOfChannels }, (_, i) =>
      audio.getChannelData(i),
    );
    for (let i = 0; i < pcm.length; i++) {
      const x = canales.reduce((s, canal) => s + canal[i], 0) / canales.length;
      pcm[i] = Math.max(-1, Math.min(1, x)) * 32_767;
    }
    return pcm.buffer;
  } finally {
    void ctx.close();
  }
}

export async function grabar(): Promise<Grabacion> {
  const micro = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true },
  });
  const ctx = new AudioContext();
  const medidor = ctx.createAnalyser();
  medidor.fftSize = 256;
  ctx.createMediaStreamSource(micro).connect(medidor);
  const muestras = new Uint8Array(medidor.fftSize);
  const trozos: Blob[] = [];
  const rec = new MediaRecorder(micro);
  rec.ondataavailable = (ev) => trozos.push(ev.data);
  rec.start();
  const soltar = (): void => {
    for (const t of micro.getTracks()) t.stop();
    void ctx.close();
  };
  return {
    nivel: () => {
      medidor.getByteTimeDomainData(muestras);
      return Math.min(1, muestras.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 64);
    },
    cancelar: () => {
      rec.stop();
      soltar();
    },
    acabar: async () => {
      const parado = new Promise((ok) => rec.addEventListener('stop', ok, { once: true }));
      rec.stop();
      await parado;
      soltar();
      const r = await fetch(`/api/oficina/voz?token=${encodeURIComponent(serverToken ?? '')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: await aPcm(new Blob(trozos, { type: rec.mimeType })),
      });
      const j = (await r.json()) as { texto?: string; error?: string };
      if (!r.ok) throw new Error(j.error ?? 'No he podido transcribirlo.');
      return j.texto ?? '';
    },
  };
}
