import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

// Akzentfarbe aus einem Bild (Instanz-Icon, Versionsbild): die kraeftigste haeufige Farbe.
// Graue, fast schwarze und fast weisse Pixel zaehlen nicht, sonst wird jedes Icon grau.
// Ergebnis in dem Format, das die Theme-Variablen erwarten (HSL ohne hsl(), RGB als "r, g, b").

export type Accent = { hsl: string; rgb: string; foreground: string; hex: string };

const cache = new Map<string, Accent | null>();

function rgbToHsl(r: number, g: number, b: number) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            default: h = (r - g) / d + 4;
        }
        h /= 6;
    }
    return [h * 360, s * 100, l * 100];
}

function hslToRgb(h: number, s: number, l: number) {
    s /= 100; l /= 100;
    const k = (n: number) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function accentFromPixels(data: Uint8ClampedArray): Accent | null {
    const buckets = new Map<number, { n: number; r: number; g: number; b: number; s: number }>();
    for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 128) continue;
        const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
        const [h, s, l] = rgbToHsl(r, g, b);
        if (s < 25 || l < 12 || l > 88) continue;
        const key = Math.round(h / 15) % 24;
        const bucket = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0, s: 0 };
        bucket.n += 1; bucket.r += r; bucket.g += g; bucket.b += b; bucket.s += s;
        buckets.set(key, bucket);
    }
    let best: { n: number; r: number; g: number; b: number; s: number } | null = null;
    let bestScore = 0;
    for (const bucket of buckets.values()) {
        const score = bucket.n * (bucket.s / bucket.n);
        if (score > bestScore) { bestScore = score; best = bucket; }
    }
    if (!best || best.n < 6) return null;
    const [h, sRaw] = rgbToHsl(best.r / best.n, best.g / best.n, best.b / best.n);
    // Auf dunklem Hintergrund gut lesbar halten: kraeftig, mittlere Helligkeit.
    const s = Math.max(55, Math.min(92, sRaw));
    const l = 52;
    const [r, g, b] = hslToRgb(h, s, l);
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    return {
        hsl: `${Math.round(h)} ${Math.round(s)}% ${l}%`,
        rgb: `${r}, ${g}, ${b}`,
        foreground: luminance > 150 ? '0 0% 5%' : '0 0% 98%',
        hex
    };
}

export function loadImageAccent(src: string): Promise<Accent | null> {
    if (!src) return Promise.resolve(null);
    if (cache.has(src)) return Promise.resolve(cache.get(src) || null);
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const size = 40;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) throw new Error('no canvas');
                ctx.drawImage(img, 0, 0, size, size);
                const accent = accentFromPixels(ctx.getImageData(0, 0, size, size).data);
                cache.set(src, accent);
                resolve(accent);
            } catch (_) {
                cache.set(src, null);
                resolve(null);
            }
        };
        img.onerror = () => { cache.set(src, null); resolve(null); };
        img.src = src;
    });
}

/** Akzentfarbe zu einem Bild; null, solange sie geladen wird oder wenn keine passt. */
export function useImageAccent(src?: string | null, enabled = true): Accent | null {
    const usable = enabled && typeof src === 'string' && /^(data:image|app-media:|https?:|file:|blob:|\/)/.test(src);
    const [accent, setAccent] = useState<Accent | null>(() => (usable && cache.has(src as string) ? cache.get(src as string) || null : null));
    useEffect(() => {
        let alive = true;
        if (!usable) { setAccent(null); return undefined; }
        loadImageAccent(src as string).then((value) => { if (alive) setAccent(value); });
        return () => { alive = false; };
    }, [src, usable]);
    return accent;
}

/** CSS-Variablen fuer einen Bereich, der die Akzentfarbe statt der Theme-Farbe nutzt. */
export function accentStyle(accent: Accent | null): CSSProperties | undefined {
    if (!accent) return undefined;
    return {
        ['--primary' as any]: accent.hsl,
        ['--primary-foreground' as any]: accent.foreground,
        ['--ring' as any]: accent.hsl,
        ['--primary-color' as any]: accent.hex,
        ['--primary-color-rgb' as any]: accent.rgb
    };
}
