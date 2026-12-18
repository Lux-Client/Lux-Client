/* Voice messages in the Lux format "LUXV" (the same in the Lux mod and on the server):
     0 'LUXV'  4 version 1  5..7 reserved  8 sample rate u32 LE (16000)  12 sample count u32 LE
     16 IMA ADPCM, mono, two samples per byte (low nibble first), predictor 0 / step index 0 at the start.
   Recording: microphone -> AudioContext at 16 kHz -> PCM -> ADPCM. Playback: ADPCM -> PCM -> AudioBuffer.
   Decoding is done here (not by the system), so only our own simple decoder ever sees the bytes. */

export const VOICE_RATE = 16000;
export const VOICE_MAX_MS = 5 * 60 * 1000;
const MAX_SAMPLES = VOICE_RATE * (VOICE_MAX_MS / 1000);

const STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
    107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
    1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
    7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8];

/** PCM (-1..1, 16 kHz) -> LUXV bytes. */
export function encodeVoice(pcm: Float32Array): Uint8Array {
    const n = Math.min(pcm.length, MAX_SAMPLES);
    const out = new Uint8Array(16 + Math.ceil(n / 2));
    const view = new DataView(out.buffer);
    out.set([0x4c, 0x55, 0x58, 0x56, 1], 0);
    view.setUint32(8, VOICE_RATE, true);
    view.setUint32(12, n, true);
    let pred = 0;
    let index = 0;
    for (let i = 0; i < n; i++) {
        const sample = Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767)));
        const step = STEPS[index];
        let diff = sample - pred;
        let code = 0;
        if (diff < 0) {
            code = 8;
            diff = -diff;
        }
        let delta = step >> 3;
        if (diff >= step) {
            code |= 4;
            diff -= step;
            delta += step;
        }
        if (diff >= step >> 1) {
            code |= 2;
            diff -= step >> 1;
            delta += step >> 1;
        }
        if (diff >= step >> 2) {
            code |= 1;
            delta += step >> 2;
        }
        pred += code & 8 ? -delta : delta;
        if (pred > 32767) pred = 32767;
        else if (pred < -32768) pred = -32768;
        index += INDEX[code];
        if (index < 0) index = 0;
        else if (index > 88) index = 88;
        out[16 + (i >> 1)] |= i & 1 ? code << 4 : code;
    }
    return out;
}

/** LUXV bytes -> PCM (-1..1). Returns null when the bytes are not a valid voice message. */
export function decodeVoice(bytes: Uint8Array): { pcm: Float32Array<ArrayBuffer>; rate: number } | null {
    if (bytes.length < 17 || bytes[0] !== 0x4c || bytes[1] !== 0x55 || bytes[2] !== 0x58 || bytes[3] !== 0x56 || bytes[4] !== 1) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rate = view.getUint32(8, true);
    const n = view.getUint32(12, true);
    if (rate !== VOICE_RATE || n > MAX_SAMPLES + VOICE_RATE || bytes.length !== 16 + Math.ceil(n / 2)) return null;
    const pcm = new Float32Array(n);
    let pred = 0;
    let index = 0;
    for (let i = 0; i < n; i++) {
        const b = bytes[16 + (i >> 1)];
        const code = i & 1 ? b >> 4 : b & 15;
        const step = STEPS[index];
        let diff = step >> 3;
        if (code & 4) diff += step;
        if (code & 2) diff += step >> 1;
        if (code & 1) diff += step >> 2;
        pred += code & 8 ? -diff : diff;
        if (pred > 32767) pred = 32767;
        else if (pred < -32768) pred = -32768;
        index += INDEX[code];
        if (index < 0) index = 0;
        else if (index > 88) index = 88;
        pcm[i] = pred / 32768;
    }
    return { pcm, rate };
}

export type Recorder = {
    /** Milliseconds recorded so far. */
    elapsed: () => number;
    /** Current loudness 0..1 (for the little meter). */
    level: () => number;
    /** Stop and return the LUXV bytes (null if nothing usable was recorded). */
    stop: () => Uint8Array | null;
    /** Stop and throw everything away. */
    cancel: () => void;
};

// ---------------------------------------------------------------- devices (chosen in the friends settings)

const INPUT_KEY = 'lux.voice.input';
const OUTPUT_KEY = 'lux.voice.output';

export type VoiceDevice = { id: string; label: string };

/** Chosen microphone / output (deviceId, '' = system default). Stored only on this PC. */
export function getVoiceDevice(kind: 'input' | 'output'): string {
    try {
        return localStorage.getItem(kind === 'input' ? INPUT_KEY : OUTPUT_KEY) || '';
    } catch {
        return '';
    }
}

export function setVoiceDevice(kind: 'input' | 'output', id: string) {
    try {
        if (id) localStorage.setItem(kind === 'input' ? INPUT_KEY : OUTPUT_KEY, id);
        else localStorage.removeItem(kind === 'input' ? INPUT_KEY : OUTPUT_KEY);
    } catch {
        // storage blocked - then just the default
    }
}

/** Lists microphones and outputs. Names are only visible once the microphone was allowed once, so askAccess opens it briefly. */
export async function listVoiceDevices(askAccess = false): Promise<{ inputs: VoiceDevice[]; outputs: VoiceDevice[] }> {
    let list = await navigator.mediaDevices.enumerateDevices();
    if (askAccess && list.some((d) => d.kind === 'audioinput' && !d.label)) {
        try {
            const s = await navigator.mediaDevices.getUserMedia({ audio: true });
            s.getTracks().forEach((t) => t.stop());
            list = await navigator.mediaDevices.enumerateDevices();
        } catch {
            // no microphone or not allowed - the list stays without names
        }
    }
    const pick = (kind: 'audioinput' | 'audiooutput') => list
        .filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d, i) => ({ id: d.deviceId, label: d.label || `${kind === 'audioinput' ? 'Microphone' : 'Output'} ${i + 1}` }));
    return { inputs: pick('audioinput'), outputs: pick('audiooutput') };
}

async function openMicrophone(): Promise<MediaStream> {
    const base = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const id = getVoiceDevice('input');
    if (id) {
        try {
            return await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: id } } });
        } catch {
            // chosen microphone is gone (unplugged) - fall back to the default one
        }
    }
    return navigator.mediaDevices.getUserMedia({ audio: base });
}

/** Sends the audio of ctx to the chosen output device (default if it is gone or not supported). */
async function routeToOutput(ctx: AudioContext) {
    const id = getVoiceDevice('output');
    const c = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (!id || typeof c.setSinkId !== 'function') return;
    try {
        await c.setSinkId(id);
    } catch {
        // device gone - stay on the default output
    }
}

/** Starts recording from the chosen (or default) microphone. Stops by itself after 5 minutes (onLimit). */
export async function startRecording(onLimit: () => void): Promise<Recorder> {
    const stream = await openMicrophone();
    const ctx = new AudioContext({ sampleRate: VOICE_RATE });
    const source = ctx.createMediaStreamSource(stream);
    // ScriptProcessor is old but needs no extra worklet file (and works everywhere in Electron).
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks: Float32Array[] = [];
    let samples = 0;
    let last = 0;
    let done = false;
    proc.onaudioprocess = (e) => {
        if (done) return;
        const data = e.inputBuffer.getChannelData(0);
        const copy = new Float32Array(Math.min(data.length, MAX_SAMPLES - samples));
        copy.set(data.subarray(0, copy.length));
        chunks.push(copy);
        samples += copy.length;
        let peak = 0;
        for (let i = 0; i < copy.length; i++) peak = Math.max(peak, Math.abs(copy[i]));
        last = peak;
        if (samples >= MAX_SAMPLES) {
            done = true;
            onLimit();
        }
    };
    source.connect(proc);
    proc.connect(ctx.destination);
    const close = () => {
        done = true;
        proc.disconnect();
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        ctx.close().catch(() => {});
    };
    return {
        elapsed: () => Math.round((samples * 1000) / VOICE_RATE),
        level: () => last,
        stop: () => {
            close();
            if (samples < VOICE_RATE / 2) return null;
            const pcm = new Float32Array(samples);
            let o = 0;
            for (const c of chunks) {
                pcm.set(c, o);
                o += c.length;
            }
            return encodeVoice(pcm);
        },
        cancel: close,
    };
}

let playing: { ctx: AudioContext; src: AudioBufferSourceNode; id: string; finish: () => void } | null = null;
/** Counts play requests, so a slow start (output device) does not run after a newer play/stop. */
let playToken = 0;

/**
 * Plays a voice message; only one plays at a time. onEnd fires exactly once when it stops: at the end,
 * on stopVoice() (pause) and when another one starts. Returns null for broken data, false if it was
 * stopped again before it could start. (Closing the AudioContext does not reliably fire
 * "ended", so stopVoice calls it itself - before, the button stayed on "pause" and pausing seemed broken.)
 */
export async function playVoice(id: string, bytes: Uint8Array, onEnd: () => void, from = 0): Promise<{ started: number; duration: number } | null | false> {
    stopVoice();
    const token = ++playToken;
    const decoded = decodeVoice(bytes);
    if (!decoded) return null;
    const ctx = new AudioContext();
    await routeToOutput(ctx);
    if (token !== playToken) {
        // paused or another message started while the output was being set up
        ctx.close().catch(() => {});
        onEnd();
        return false;
    }
    const buffer = ctx.createBuffer(1, decoded.pcm.length, decoded.rate);
    buffer.copyToChannel(decoded.pcm, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        if (playing?.src === src) playing = null;
        ctx.close().catch(() => {});
        onEnd();
    };
    src.onended = finish;
    const offset = Math.max(0, Math.min(buffer.duration - 0.05, from));
    src.start(0, offset);
    playing = { ctx, src, id, finish };
    return { started: performance.now() - offset * 1000, duration: buffer.duration * 1000 };
}

export function stopVoice() {
    playToken++;
    if (!playing) return;
    const p = playing;
    playing = null;
    p.src.onended = null;
    try {
        p.src.stop();
    } catch {
        // already stopped
    }
    p.finish();
}

export function formatDuration(ms: number) {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
