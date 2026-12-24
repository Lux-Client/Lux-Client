import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Ban, BellOff, Bell, Check, CheckCheck, Flag, ImagePlus, Loader2, LogIn, MessageSquare, Mic, MoreHorizontal, Pause, Pencil,
    Play, Reply, Search, Send, Settings, SmilePlus, Trash2, UserMinus, UserPlus, User, X, ArrowLeft, Server
} from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '../ui/dialog';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger
} from '../ui/dropdown-menu';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '../ui/context-menu';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import ConfirmationModal from '../ConfirmationModal';
import { useNotification } from '../../context/NotificationContext';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import {
    formatDuration, getVoiceDevice, listVoiceDevices, playVoice, Recorder, setVoiceDevice, startRecording, stopVoice, VoiceDevice
} from '../../utils/luxVoice';

/* "Alle Freunde": komplette Liste, Anfragen, Blockierte, Profil und Chat mit Bildern.
   Bilder: Vorschau vor dem Senden nur als lokale blob:-URL der gewaehlten Datei; alles,
   was im Chat steht, kommt ausschliesslich als vom Server neu kodiertes WebP (data:-URL
   aus dem Hauptprozess). */

// private: auf einem Server, den der Freund nicht teilt (IP-Server oder Teilen aus).
// icon: 64x64-Servericon von der Lux-API (nur bekannte grosse oder geteilte Server).
export type FriendActivity = {
    kind: 'menu' | 'single' | 'server' | 'launcher';
    version?: string | null;
    server?: string | null;
    address?: string;
    private?: boolean;
    icon?: string;
} | null;

/** online | away | dnd (do not disturb) | offline - invisible friends are simply offline. */
export type PresenceStatus = 'online' | 'away' | 'dnd' | 'offline';
export type OwnStatus = 'online' | 'away' | 'dnd' | 'invisible';

export type Friend = {
    uuid: string;
    name: string;
    online: boolean;
    status?: PresenceStatus;
    activity: FriendActivity;
    unread?: number;
    muted?: boolean;
    lastMessageAt?: number;
    since?: number;
};

export type Person = { uuid: string; name: string; at?: number };

export type FriendsData = {
    friends: Friend[];
    incomingList: Person[];
    outgoing: Person[];
    blocked: Person[];
    limit: number;
    maxImages: number;
    maxRequests?: number;
    settings?: { shareServer: boolean; requests?: 'everyone' | 'friends_of_friends' | 'nobody'; status?: OwnStatus };
};

export const STATUS_DOT: Record<PresenceStatus | 'invisible', string> = {
    online: 'bg-emerald-500',
    away: 'bg-amber-400',
    dnd: 'bg-red-500',
    offline: 'bg-muted-foreground/40',
    invisible: 'bg-muted-foreground/40 ring-2 ring-inset ring-muted-foreground',
};

export function friendStatus(f: Friend): PresenceStatus {
    if (!f.online) return 'offline';
    return f.status && f.status !== 'offline' ? f.status : 'online';
}

type ChatImage = { id: string; w: number; h: number; tw: number; th: number };
type VoiceInfo = { id: string; ms: number; wave: number[] };
type Reaction = { emoji: string; count: number; mine: boolean };
/** What a reply shows of the message it answers (deleted: the original is gone). */
type Quote = {
    id: number;
    deleted?: boolean;
    mine?: boolean;
    kind?: 'text' | 'image' | 'voice' | 'invite';
    text?: string;
    /** first picture and how many there are */
    image?: string;
    images?: number;
    ms?: number;
};
type ChatMessage = {
    id: number;
    mine: boolean;
    kind: 'text' | 'invite';
    at: number;
    text?: string;
    caption?: string;
    images?: ChatImage[];
    voice?: VoiceInfo;
    /** time of the last edit, 0 = never edited */
    edited?: number;
    server?: string | null;
    address?: string | null;
    active?: boolean;
    reactions?: Reaction[];
    reply?: Quote;
};

/** Same ids as on the server and in the mod; pictures in public/assets/reactions. */
const REACTIONS = ['up', 'down', 'heart', 'laugh', 'wow', 'sad', 'angry', 'party', 'fire', 'eyes', 'check', 'cross', 'pray', 'skull', 'cool', 'wave'];

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const CHAT_POLL_MS = 5000;

export function FriendAvatar({ uuid, name, online, status, size = 36 }: { uuid: string; name: string; online?: boolean; status?: PresenceStatus | 'invisible'; size?: number }) {
    const dot = status ?? (online === undefined ? undefined : online ? 'online' : 'offline');
    const [failed, setFailed] = useState(false);
    const px = { width: size, height: size };
    return (
        <div className="relative shrink-0" style={px}>
            {failed ? (
                <div className="flex items-center justify-center rounded-md bg-muted text-sm font-semibold text-muted-foreground" style={px}>{name.slice(0, 1).toUpperCase()}</div>
            ) : (
                <img src={`https://mc-heads.net/avatar/${uuid}/${size}`} alt="" className="rounded-md [image-rendering:pixelated]" style={px} onError={() => setFailed(true)} />
            )}
            {dot !== undefined && (
                <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card transition-colors ${STATUS_DOT[dot]}`} />
            )}
        </div>
    );
}

export function useDescribeActivity() {
    const { t } = useTranslation();
    return useCallback((f: Friend) => {
        if (!f.online) return t('friends.offline', 'Offline');
        const st = friendStatus(f);
        const pre = st === 'away' ? `${t('friends.status_away', 'Away')} · ` : st === 'dnd' ? `${t('friends.status_dnd', 'Do not disturb')} · ` : '';
        const a = f.activity;
        if (!a) return pre + t('friends.online');
        const v = a.version ? ` · ${a.version}` : '';
        if (a.kind === 'server') return pre + (a.server ? t('friends.on_server', { server: a.server }) : t('friends.on_private_server')) + v;
        if (a.kind === 'single') return pre + t('friends.singleplayer') + v;
        if (a.kind === 'launcher') return pre + t('friends.in_launcher', 'In the Lux Launcher');
        return pre + t('friends.in_menu') + v;
    }, [t]);
}

/** Servericon (falls vorhanden) + "Auf Hypixel · 1.21.11" / "Auf einem privaten Server". */
export function FriendStatus({ friend, className = '' }: { friend: Friend; className?: string }) {
    const describe = useDescribeActivity();
    const icon = friend.online && friend.activity?.kind === 'server' && !friend.activity.private ? friend.activity.icon : undefined;
    const [failed, setFailed] = useState<string | null>(null);
    return (
        <p className={`flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground ${className}`}>
            {icon && failed !== icon && (
                <img src={icon} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-4 w-4 shrink-0 rounded-sm [image-rendering:pixelated]"
                    onError={() => setFailed(icon)} />
            )}
            <span className="truncate">{describe(friend)}</span>
        </p>
    );
}

type FriendSettings = NonNullable<FriendsData['settings']>;

function useStatusLabels() {
    const { t } = useTranslation();
    return useMemo(() => ({
        online: { label: t('friends.status_online', 'Online'), hint: t('friends.status_online_hint', 'Friends see you and what you play.') },
        away: { label: t('friends.status_away', 'Away'), hint: t('friends.status_away_hint', 'You are online but not at the PC.') },
        dnd: { label: t('friends.status_dnd', 'Do not disturb'), hint: t('friends.status_dnd_hint', 'No sounds or pop-ups for new messages in the game.') },
        invisible: { label: t('friends.status_invisible', 'Invisible'), hint: t('friends.status_invisible_hint', 'You look offline, but can still chat.') },
    }), [t]);
}

/** Saves account-wide friend settings (they apply in the Lux mod too). */
function useSaveSettings(initial: FriendSettings | undefined, reload: () => Promise<void> | void) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [value, setValue] = useState<FriendSettings>({ shareServer: true, requests: 'everyone', status: 'online', ...(initial || {}) });
    const saving = useRef(false);
    useEffect(() => {
        if (!saving.current && initial) setValue((v) => ({ ...v, ...initial }));
    }, [initial?.shareServer, initial?.requests, initial?.status]);
    const save = async (patch: Partial<FriendSettings>) => {
        const before = value;
        setValue({ ...value, ...patch });
        saving.current = true;
        try {
            const res = await window.electronAPI.setFriendSettings?.(patch as any);
            if (!res?.success) {
                setValue(before);
                addNotification(errorText(t, res), 'error');
                return;
            }
            if (res.settings) setValue(res.settings);
            await reload();
        } finally {
            saving.current = false;
        }
    };
    return [value, save] as const;
}

const DEFAULT_DEVICE = '__default__';

/** Microphone and output for voice messages (only on this PC) plus a quick microphone test. */
function VoiceDevicesSection({ open }: { open: boolean }) {
    const { t } = useTranslation();
    const [devices, setDevices] = useState<{ inputs: VoiceDevice[]; outputs: VoiceDevice[] } | null>(null);
    const [input, setInput] = useState(() => getVoiceDevice('input'));
    const [output, setOutput] = useState(() => getVoiceDevice('output'));
    const [testing, setTesting] = useState(false);
    const [level, setLevel] = useState(0);
    const [hint, setHint] = useState<string | null>(null);
    const rec = useRef<Recorder | null>(null);

    const load = useCallback(async () => {
        try {
            setDevices(await listVoiceDevices(true));
        } catch {
            setDevices({ inputs: [], outputs: [] });
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        load();
        const onChange = () => { load(); };
        navigator.mediaDevices?.addEventListener?.('devicechange', onChange);
        return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onChange);
    }, [open, load]);

    const stopTest = useCallback((listen: boolean) => {
        const r = rec.current;
        rec.current = null;
        setTesting(false);
        setLevel(0);
        if (!r) return;
        if (!listen) {
            r.cancel();
            return;
        }
        const bytes = r.stop();
        if (!bytes) {
            setHint(t('friends.mic_test_short', 'Too short - speak a little longer.'));
            return;
        }
        setHint(null);
        playVoice('lux-mic-test', bytes, () => {}).catch(() => {});
    }, [t]);

    // level meter + stop after 10 s
    useEffect(() => {
        if (!testing) return;
        const id = window.setInterval(() => {
            const r = rec.current;
            if (!r) return;
            setLevel(Math.min(1, Math.sqrt(r.level())));
            if (r.elapsed() >= 10000) stopTest(true);
        }, 80);
        return () => window.clearInterval(id);
    }, [testing, stopTest]);

    // closing the dialog ends a running test
    useEffect(() => {
        if (!open && rec.current) stopTest(false);
    }, [open, stopTest]);
    useEffect(() => () => { rec.current?.cancel(); rec.current = null; }, []);

    const startTest = async () => {
        setHint(null);
        stopVoice();
        try {
            rec.current = await startRecording(() => stopTest(true));
            setTesting(true);
        } catch {
            setHint(t('friends.mic_denied', 'No microphone found or access was denied.'));
        }
    };

    const choose = (kind: 'input' | 'output', v: string) => {
        const id = v === DEFAULT_DEVICE ? '' : v;
        setVoiceDevice(kind, id);
        if (kind === 'input') {
            setInput(id);
            if (rec.current) {
                stopTest(false);
                window.setTimeout(startTest, 50);
            }
        } else {
            setOutput(id);
        }
    };

    const row = (kind: 'input' | 'output', label: string, value: string, list: VoiceDevice[] | undefined) => {
        const missing = !!value && !!list && !list.some((d) => d.id === value);
        return (
            <div className="flex items-center gap-3">
                <span className="w-24 shrink-0 text-sm">{label}</span>
                <Select value={missing || !value ? DEFAULT_DEVICE : value} onValueChange={(v) => choose(kind, v)}>
                    <SelectTrigger className="h-8 min-w-0 flex-1 text-xs transition-colors hover:bg-muted/50">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="z-[230]">
                        <SelectItem value={DEFAULT_DEVICE}>{t('friends.device_default', 'Default (system)')}</SelectItem>
                        {(list || []).map((d) => <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>)}
                    </SelectContent>
                </Select>
            </div>
        );
    };

    return (
        <div className="space-y-2 border-t border-border pt-3">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {t('friends.voice_devices', 'Voice messages')}
                <span className="ml-2 normal-case tracking-normal opacity-70">{t('friends.voice_devices_local', 'Only on this PC')}</span>
            </p>
            {row('input', t('friends.microphone', 'Microphone'), input, devices?.inputs)}
            {row('output', t('friends.output', 'Output'), output, devices?.outputs)}
            <div className="flex items-center gap-3 pt-1">
                <Button size="sm" variant={testing ? 'destructive' : 'secondary'} className="h-8 shrink-0 gap-1.5 text-xs" onClick={() => (testing ? stopTest(true) : startTest())}>
                    <Mic className="h-3.5 w-3.5" />
                    {testing ? t('friends.mic_test_stop', 'Stop and listen') : t('friends.mic_test', 'Test microphone')}
                </Button>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary transition-[width] duration-100 ease-out" style={{ width: `${Math.round(level * 100)}%` }} />
                </div>
            </div>
            {hint && <p className="text-[11px] text-destructive">{hint}</p>}
        </div>
    );
}

/** Gear: who may send requests, server sharing and the own status. */
function FriendSettingsDialog({ open, onClose, value, save, maxRequests }: {
    open: boolean;
    onClose: () => void;
    value: FriendSettings;
    save: (patch: Partial<FriendSettings>) => void;
    maxRequests?: number;
}) {
    const { t } = useTranslation();
    const labels = useStatusLabels();
    const modes: [NonNullable<FriendSettings['requests']>, string, string][] = [
        ['everyone', t('friends.requests_everyone', 'Everyone'), t('friends.requests_everyone_hint', 'Every Lux player can send you a friend request.')],
        ['friends_of_friends', t('friends.requests_fof', 'Friends of friends'), t('friends.requests_fof_hint', 'Only players who share a friend with you.')],
        ['nobody', t('friends.requests_nobody', 'Nobody'), t('friends.requests_nobody_hint', 'Nobody can send you requests. You can still add others.')],
    ];
    return (
        <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
            <DialogContent className="z-[210] max-w-md">
                <DialogTitle className="flex items-center gap-2"><Settings className="h-4 w-4" />{t('friends.settings', 'Friend settings')}</DialogTitle>
                <DialogDescription>{t('friends.settings_text', 'These settings belong to your Lux account and also apply in the Lux mod.')}</DialogDescription>
                <div className="space-y-4">
                    <div>
                        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('friends.my_status', 'My status')}</p>
                        <div className="grid grid-cols-2 gap-1.5">
                            {(['online', 'away', 'dnd', 'invisible'] as OwnStatus[]).map((s) => (
                                <button key={s} type="button" onClick={() => save({ status: s })} title={labels[s].hint}
                                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors ${value.status === s ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50'}`}>
                                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[s]}`} />{labels[s].label}
                                </button>
                            ))}
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">{labels[value.status || 'online'].hint}</p>
                    </div>
                    <div>
                        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('friends.who_requests', 'Who can send me friend requests?')}</p>
                        <div className="space-y-1.5">
                            {modes.map(([id, label, hint]) => (
                                <label key={id} className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 transition-colors ${value.requests === id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50'}`}>
                                    <input type="radio" name="friend-requests" className="mt-1 accent-[hsl(var(--primary))]" checked={value.requests === id} onChange={() => save({ requests: id })} />
                                    <span><span className="block text-sm">{label}</span><span className="block text-[11px] text-muted-foreground">{hint}</span></span>
                                </label>
                            ))}
                        </div>
                        {!!maxRequests && <p className="mt-1 text-[11px] text-muted-foreground">{t('friends.requests_limit', 'At most {{count}} open requests - when the limit is reached, nobody new can ask.', { count: maxRequests })}</p>}
                    </div>
                    <label className="flex cursor-pointer items-start gap-3">
                        <div className="min-w-0 flex-1">
                            <p className="text-sm">{t('friends.share_server', 'Show my server to Lux friends')}</p>
                            <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                                {value.shareServer
                                    ? t('friends.share_server_on', 'Friends see servers joined by domain (e.g. play.example.net). Servers joined by IP stay private.')
                                    : t('friends.share_server_off', 'Friends only see big servers like Hypixel, otherwise "On a private server".')}
                            </p>
                        </div>
                        <Switch checked={value.shareServer !== false} onCheckedChange={(v) => save({ shareServer: v })} aria-label={t('friends.share_server', 'Show my server to Lux friends')} />
                    </label>
                    <VoiceDevicesSection open={open} />
                </div>
            </DialogContent>
        </Dialog>
    );
}

/** Bottom left: your own character with status (click to change) and the gear. */
function OwnBar({ me, value, save, onSettings }: {
    me?: { uuid?: string; name?: string } | null;
    value: FriendSettings;
    save: (patch: Partial<FriendSettings>) => void;
    onSettings: () => void;
}) {
    const { t } = useTranslation();
    const labels = useStatusLabels();
    const uuid = String(me?.uuid || '').replace(/-/g, '');
    const status = (value.status || 'online') as OwnStatus;
    const [failed, setFailed] = useState(false);
    return (
        <div className="flex items-center gap-2 border-t border-border bg-muted/30 px-3 py-2">
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button type="button" className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-md p-1 text-left transition-colors hover:bg-accent"
                        title={t('friends.change_status', 'Change status')}>
                        <div className="relative h-11 w-9 shrink-0">
                            {uuid && !failed ? (
                                <img src={`https://mc-heads.net/body/${uuid}/44`} alt="" draggable={false}
                                    className="h-11 w-auto origin-bottom transition-transform duration-200 [image-rendering:pixelated] group-hover:scale-110"
                                    onError={() => setFailed(true)} />
                            ) : (
                                <FriendAvatar uuid={uuid || 'x'} name={me?.name || '?'} size={36} />
                            )}
                            <span className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-card ${STATUS_DOT[status]}`} />
                        </div>
                        <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{me?.name || t('friends.you', 'You')}</p>
                            <p className="truncate text-xs text-muted-foreground">{labels[status].label}</p>
                        </div>
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="z-[160] w-56">
                    {(['online', 'away', 'dnd', 'invisible'] as OwnStatus[]).map((s) => (
                        <DropdownMenuItem key={s} onClick={() => save({ status: s })} className="items-start gap-2">
                            <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT[s]}`} />
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm">{labels[s].label}</span>
                                <span className="block text-[11px] text-muted-foreground">{labels[s].hint}</span>
                            </span>
                            {status === s && <Check className="mt-0.5 h-4 w-4" />}
                        </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
            </DropdownMenu>
            <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0 transition-transform hover:rotate-45" title={t('friends.settings', 'Friend settings')} onClick={onSettings}>
                <Settings className="h-4 w-4" />
            </Button>
        </div>
    );
}

function errorText(t: any, res: any) {
    if (res?.detail) return String(res.detail);
    if (res?.error === 'offline') return t('friends.err_offline', 'Keine Verbindung zum Lux-Server.');
    return t('friends.err_generic', 'Das hat nicht geklappt.');
}

// ------------------------------------------------------------------ Bilder

function ServerImage({ img, onOpen, square }: { img: ChatImage; onOpen: (img: ChatImage) => void; square?: boolean }) {
    const [url, setUrl] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let alive = true;
        window.electronAPI.getFriendImage?.(img.id, 'thumb').then((r) => {
            if (!alive) return;
            if (r?.success && typeof r.url === 'string' && r.url.startsWith('data:image/webp;base64,')) setUrl(r.url);
            else setFailed(true);
        }).catch(() => alive && setFailed(true));
        return () => { alive = false; };
    }, [img.id]);
    const ratio = img.tw && img.th ? img.tw / img.th : 1;
    return (
        <button
            type="button"
            onClick={() => url && onOpen(img)}
            className="relative overflow-hidden rounded-md bg-muted/60"
            style={{ aspectRatio: square ? '1' : String(Math.min(2, Math.max(0.5, ratio))) }}
        >
            {url ? (
                <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
            ) : (
                <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
                    {failed ? '!' : <Loader2 className="h-4 w-4 animate-spin" />}
                </div>
            )}
        </button>
    );
}

function Lightbox({ img, onClose }: { img: ChatImage | null; onClose: () => void }) {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        setUrl(null);
        if (!img) return;
        let alive = true;
        window.electronAPI.getFriendImage?.(img.id, 'full').then((r) => {
            if (alive && r?.success && typeof r.url === 'string' && r.url.startsWith('data:image/webp;base64,')) setUrl(r.url);
        });
        return () => { alive = false; };
    }, [img]);
    if (!img) return null;
    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/85 p-6" onClick={onClose}>
            <button type="button" className="absolute right-4 top-4 rounded p-2 text-white/80 hover:bg-white/10" onClick={onClose}><X className="h-5 w-5" /></button>
            {url ? <img src={url} alt="" className="max-h-full max-w-full rounded-md object-contain" onClick={(e) => e.stopPropagation()} /> : <Loader2 className="h-6 w-6 animate-spin text-white" />}
        </div>
    );
}

// ------------------------------------------------------------------ Chat

type Pending = { file: File; preview: string };
type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'scam' | 'other';

const STATE_POLL_MS = 1500;
/** Every so often the newest page is loaded again in full (safety net for missed deletes/edits). */
const RESYNC_MS = 20000;
const TYPING_EVERY_MS = 3000;

/** Milliseconds since a performance.now() time (outside the component: no clock reads during render). */
function msSince(t: number) {
    return performance.now() - t;
}

function dayKey(at: number) {
    const d = new Date(at);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday" or the date - shown between the messages of two different days. */
function DaySeparator({ at }: { at: number }) {
    const { t } = useTranslation();
    const d = new Date(at);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const label = d.toDateString() === today.toDateString() ? t('friends.today', 'Today')
        : d.toDateString() === yesterday.toDateString() ? t('friends.yesterday', 'Yesterday')
            : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
    return (
        <div className="flex items-center gap-3 py-2 text-[11px] font-medium text-muted-foreground" role="separator">
            <span className="h-px flex-1 bg-border" />
            <span>{label}</span>
            <span className="h-px flex-1 bg-border" />
        </div>
    );
}

/** A voice message: play/pause, waveform with progress, length. */
function VoiceBubble({ voice, mine }: { voice: VoiceInfo; mine: boolean }) {
    const { addNotification } = useNotification();
    const { t } = useTranslation();
    const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle');
    const [progress, setProgress] = useState(0);
    const bytes = useRef<Uint8Array | null>(null);
    const timer = useRef<number | null>(null);
    const clock = useRef<{ started: number; duration: number } | null>(null);

    const stopTimer = () => {
        if (timer.current) cancelAnimationFrame(timer.current);
        timer.current = null;
    };
    const playingRef = useRef(false);
    useEffect(() => {
        playingRef.current = state === 'playing';
    }, [state]);
    useEffect(() => () => {
        stopTimer();
        if (playingRef.current) stopVoice();
    }, []);

    const tick = () => {
        const c = clock.current;
        if (c) setProgress(Math.min(1, msSince(c.started) / c.duration));
        timer.current = requestAnimationFrame(tick);
    };

    const toggle = async () => {
        if (state === 'playing') {
            stopVoice();
            return;
        }
        if (state === 'loading') return;
        try {
            if (!bytes.current) {
                setState('loading');
                const res = await window.electronAPI.getFriendVoice?.(voice.id);
                if (!res?.success || !res.data) {
                    setState('idle');
                    addNotification(t('friends.voice_failed', 'The voice message could not be loaded.'), 'error');
                    return;
                }
                bytes.current = res.data instanceof Uint8Array ? res.data : new Uint8Array(res.data as any);
            }
            const from = progress > 0 && progress < 0.98 ? (progress * voice.ms) / 1000 : 0;
            const c = await playVoice(voice.id, bytes.current, () => {
                stopTimer();
                clock.current = null;
                setState('idle');
                setProgress((p) => (p > 0.97 ? 0 : p));
            }, from);
            if (c === false) return; // paused again before it started
            if (!c) {
                setState('idle');
                addNotification(t('friends.voice_failed', 'The voice message could not be loaded.'), 'error');
                return;
            }
            clock.current = c;
            setState('playing');
            stopTimer();
            tick();
        } catch {
            setState('idle');
        }
    };

    const wave = voice.wave?.length ? voice.wave : new Array(40).fill(30);
    return (
        <div className="flex w-64 items-center gap-2 py-0.5">
            <button type="button" onClick={toggle} aria-label={state === 'playing' ? t('friends.pause', 'Pause') : t('friends.play', 'Play')}
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105 ${mine ? 'bg-primary-foreground/20' : 'bg-primary/15 text-primary'}`}>
                {state === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : state === 'playing' ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
            </button>
            <div className="flex h-8 flex-1 items-center gap-[2px]">
                {wave.map((v, i) => (
                    <span key={i} className={`w-[3px] rounded-full transition-colors ${i / wave.length < progress
                        ? (mine ? 'bg-primary-foreground' : 'bg-primary') : (mine ? 'bg-primary-foreground/40' : 'bg-muted-foreground/40')}`}
                        style={{ height: `${Math.max(12, v)}%` }} />
                ))}
            </div>
            <span className="w-9 shrink-0 text-right text-[11px] tabular-nums opacity-80">
                {formatDuration(state === 'idle' && progress === 0 ? voice.ms : progress * voice.ms)}
            </span>
        </div>
    );
}

/** "Report <name>": reason, optional text, block at the same time. */
function ReportDialog({ friend, onClose, onDone }: { friend: Person | null; onClose: () => void; onDone: (blocked: boolean) => void }) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [reason, setReason] = useState<ReportReason>('spam');
    const [details, setDetails] = useState('');
    const [block, setBlock] = useState(false);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        setReason('spam');
        setDetails('');
        setBlock(false);
    }, [friend?.uuid]);
    if (!friend) return null;
    const reasons: [ReportReason, string][] = [
        ['spam', t('friends.reason_spam', 'Spam or advertising')],
        ['harassment', t('friends.reason_harassment', 'Harassment or insults')],
        ['inappropriate', t('friends.reason_inappropriate', 'Inappropriate pictures or content')],
        ['scam', t('friends.reason_scam', 'Scam or phishing')],
        ['other', t('friends.reason_other', 'Something else')],
    ];
    const submit = async () => {
        setBusy(true);
        try {
            const res = await window.electronAPI.reportFriend?.(friend.uuid, reason, details.trim(), block);
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return;
            }
            addNotification(t('friends.report_sent', 'Thanks! The Lux team will look at your report.'), 'success');
            onDone(block);
        } finally {
            setBusy(false);
        }
    };
    return (
        <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
            <DialogContent className="z-[210] max-w-md">
                <DialogTitle>{t('friends.report_title', 'Report {{name}}', { name: friend.name })}</DialogTitle>
                <DialogDescription>{t('friends.report_text', 'The Lux team gets your report together with your last messages with {{name}}.', { name: friend.name })}</DialogDescription>
                <div className="space-y-1.5">
                    {reasons.map(([id, label]) => (
                        <label key={id} className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm transition-colors ${reason === id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50'}`}>
                            <input type="radio" name="report-reason" className="accent-[hsl(var(--primary))]" checked={reason === id} onChange={() => setReason(id)} />
                            {label}
                        </label>
                    ))}
                </div>
                <textarea value={details} maxLength={1000} rows={3} onChange={(e) => setDetails(e.target.value)}
                    placeholder={t('friends.report_details', 'What happened? (optional)')}
                    className="w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring" />
                <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>{t('friends.report_block', 'Also block {{name}}', { name: friend.name })}</span>
                    <Switch checked={block} onCheckedChange={setBlock} />
                </label>
                <div className="flex justify-end gap-2">
                    <Button variant="ghost" onClick={onClose}>{t('common.cancel', 'Cancel')}</Button>
                    <Button variant="destructive" disabled={busy} onClick={submit} className="gap-1.5">
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Flag className="h-4 w-4" />}{t('friends.report', 'Report')}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

function ReactionImage({ emoji, size = 20 }: { emoji: string; size?: number }) {
    return <img src={`./assets/reactions/${emoji}.png`} alt="" width={size} height={size} draggable={false} />;
}

/** All reactions to choose from; the own ones are marked. */
function ReactionPicker({ message, onPick }: { message: ChatMessage; onPick: (emoji: string) => void }) {
    return (
        <div className="grid grid-cols-8 gap-0.5 p-1">
            {REACTIONS.map((emoji) => {
                const mine = message.reactions?.some((r) => r.emoji === emoji && r.mine);
                return (
                    <button key={emoji} type="button" aria-label={emoji} aria-pressed={!!mine} onClick={() => onPick(emoji)}
                        className={`rounded-md p-1.5 transition-transform hover:scale-125 ${mine ? 'bg-primary/25' : ''}`}>
                        <ReactionImage emoji={emoji} size={22} />
                    </button>
                );
            })}
        </div>
    );
}

/** The same choice inside the right-click menu (menu items, so keyboard and closing work). */
function ReactionPickerItems({ message, onPick }: { message: ChatMessage; onPick: (emoji: string) => void }) {
    return (
        <div className="grid grid-cols-8 gap-0.5">
            {REACTIONS.map((emoji) => {
                const mine = message.reactions?.some((r) => r.emoji === emoji && r.mine);
                return (
                    <ContextMenuItem key={emoji} aria-label={emoji} onSelect={() => onPick(emoji)}
                        className={`justify-center p-1.5 ${mine ? 'bg-primary/25' : ''}`}>
                        <ReactionImage emoji={emoji} size={22} />
                    </ContextMenuItem>
                );
            })}
        </div>
    );
}

/** The quote as one line: text, "Picture", "Voice message 0:05", "Invite to ...". */
function useQuoteText() {
    const { t } = useTranslation();
    return useCallback((q: Quote) => {
        if (q.deleted) return t('friends.quote_deleted', 'Message was deleted');
        if (q.kind === 'voice') return `${t('friends.quote_voice', 'Voice message')} ${formatDuration(q.ms || 0)}`;
        if (q.kind === 'invite') return t('friends.invite', 'Einladung auf {{server}}', { server: q.text || '?' });
        if (q.kind === 'image') return q.text || ((q.images || 1) > 1 ? t('friends.quote_images', '{{count}} pictures', { count: q.images }) : t('friends.quote_image', 'Picture'));
        return q.text || '';
    }, [t]);
}

/** A chat message as a quote (for the bar above the input, before the server has answered). */
function quoteOf(m: ChatMessage): Quote {
    if (m.kind === 'invite') return { id: m.id, mine: m.mine, kind: 'invite', text: m.server || m.address || '' };
    if (m.voice) return { id: m.id, mine: m.mine, kind: 'voice', ms: m.voice.ms };
    if (m.images?.length) return { id: m.id, mine: m.mine, kind: 'image', text: m.caption, image: m.images[0].id, images: m.images.length };
    return { id: m.id, mine: m.mine, kind: 'text', text: m.text };
}

function QuoteThumb({ id }: { id: string }) {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        window.electronAPI.getFriendImage?.(id, 'thumb').then((r) => {
            if (alive && r?.success && typeof r.url === 'string' && r.url.startsWith('data:image/webp;base64,')) setUrl(r.url);
        }).catch(() => {});
        return () => { alive = false; };
    }, [id]);
    return url ? <img src={url} alt="" className="h-8 w-8 shrink-0 rounded object-cover" draggable={false} /> : null;
}

/** Everything of a message that can change after it was sent (to notice changes in a full reload). */
const changeKey = (m: ChatMessage) => JSON.stringify([m.id, m.edited || 0, m.reactions || [], m.reply || null]);

function FriendChat({ friend, maxImages, onBack, onProfile, onJoin, joinInstance, onReport }: {
    friend: Friend;
    maxImages: number;
    onBack: () => void;
    onProfile: () => void;
    onJoin?: (address: string) => void;
    joinInstance?: string | null;
    onReport: () => void;
}) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [messages, setMessages] = useState<ChatMessage[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [more, setMore] = useState(false);
    const [text, setText] = useState('');
    const [pending, setPending] = useState<Pending[]>([]);
    const [sending, setSending] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [lightbox, setLightbox] = useState<ChatImage | null>(null);
    const [typing, setTyping] = useState(false);
    const [readUpTo, setReadUpTo] = useState(0);
    const [editing, setEditing] = useState<ChatMessage | null>(null);
    const [deleting, setDeleting] = useState<ChatMessage | null>(null);
    const [replying, setReplying] = useState<ChatMessage | null>(null);
    /** message a click on a quote jumped to (lights up shortly) */
    const [jumped, setJumped] = useState<number | null>(null);
    /** message whose reaction button (next to the bubble) is open */
    const [picking, setPicking] = useState<number | null>(null);
    const quoteText = useQuoteText();
    const [recording, setRecording] = useState<{ ms: number; level: number } | null>(null);
    const recorder = useRef<Recorder | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const stickToBottom = useRef(true);
    const cursor = useRef(0);
    const lastTyping = useRef(0);
    const messagesRef = useRef<ChatMessage[] | null>(null);
    messagesRef.current = messages;

    const load = useCallback(async () => {
        const res = await window.electronAPI.getFriendMessages?.(friend.uuid);
        if (!res?.success) {
            setError(errorText(t, res));
            return;
        }
        setError(null);
        setMore(Boolean(res.more));
        setMessages((res.messages || []) as ChatMessage[]);
    }, [friend.uuid, t]);

    /** Small update every few seconds: new, edited and deleted messages, typing, read ticks. */
    const poll = useCallback(async () => {
        const list = messagesRef.current;
        if (!list) return;
        const after = list.reduce((m, x) => Math.max(m, x.id), 0);
        const res = await window.electronAPI.getFriendChatState?.(friend.uuid, { after, changes: cursor.current || undefined, seen: !document.hidden });
        if (!res?.success) return;
        cursor.current = res.now || cursor.current;
        setTyping(Boolean(res.typing));
        setReadUpTo(res.readUpTo || 0);
        const added = (res.messages || []) as ChatMessage[];
        const edited = new Map(((res.edited || []) as ChatMessage[]).map((m) => [m.id, m]));
        const deleted = new Set(res.deleted || []);
        if (!added.length && !edited.size && !deleted.size) return;
        setMessages((prev) => {
            if (!prev) return prev;
            const have = new Set(prev.map((m) => m.id));
            return [...prev, ...added.filter((m) => !have.has(m.id))]
                .filter((m) => !deleted.has(m.id))
                .map((m) => edited.get(m.id) || m);
        });
    }, [friend.uuid]);

    /** Full check of the newest page: catches anything the small updates missed (e.g. a message deleted
        in the mod while the launcher was hidden behind the game). Older pages stay as they are. */
    const resync = useCallback(async () => {
        if (!messagesRef.current) return;
        const res = await window.electronAPI.getFriendMessages?.(friend.uuid);
        if (!res?.success) return;
        const page = (res.messages || []) as ChatMessage[];
        setMessages((prev) => {
            if (!prev) return prev;
            if (!page.length) return [];
            const oldest = page.reduce((m, x) => Math.min(m, x.id), Infinity);
            // keep older pages, plus anything newer than the page (arrived meanwhile)
            const newest = page.reduce((m, x) => Math.max(m, x.id), 0);
            const older = prev.filter((m) => m.id < oldest);
            const newer = prev.filter((m) => m.id > newest);
            const next = [...older, ...page, ...newer];
            const same = next.length === prev.length && next.every((m, i) => changeKey(m) === changeKey(prev[i]));
            return same ? prev : next;
        });
    }, [friend.uuid]);

    useEffect(() => {
        setMessages(null);
        setTyping(false);
        setEditing(null);
        setReplying(null);
        setPicking(null);
        cursor.current = 0;
        stickToBottom.current = true;
        load().then(() => poll());
        const id = setInterval(() => { if (!document.hidden) poll(); }, STATE_POLL_MS);
        const full = setInterval(() => { if (!document.hidden) resync(); }, RESYNC_MS);
        const onVisible = () => { if (!document.hidden) resync(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            clearInterval(id);
            clearInterval(full);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [load, poll, resync]);

    useEffect(() => {
        const el = listRef.current;
        if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
    }, [messages, typing, replying]);

    const pendingRef = useRef<Pending[]>([]);
    pendingRef.current = pending;
    useEffect(() => () => {
        pendingRef.current.forEach((p) => URL.revokeObjectURL(p.preview));
        recorder.current?.cancel();
        stopVoice();
    }, []);

    const loadOlder = async () => {
        if (!messages?.length) return;
        const res = await window.electronAPI.getFriendMessages?.(friend.uuid, messages[0].id);
        if (res?.success) {
            stickToBottom.current = false;
            setMore(Boolean(res.more));
            setMessages((prev) => [...((res.messages || []) as ChatMessage[]), ...(prev || [])]);
        }
    };

    const addFiles = (files: FileList | File[]) => {
        if (editing) return;
        const list = Array.from(files);
        const next = [...pending];
        for (const f of list) {
            if (next.length >= maxImages) {
                addNotification(t('friends.max_images', { count: maxImages, defaultValue: `Höchstens ${maxImages} Bilder pro Nachricht.` }), 'error');
                break;
            }
            if (!IMAGE_TYPES.includes(f.type)) {
                addNotification(t('friends.image_type', 'Nur PNG, JPEG oder WebP.'), 'error');
                continue;
            }
            if (f.size > MAX_IMAGE_BYTES) {
                addNotification(t('friends.image_size', 'Ein Bild ist größer als 10 MB.'), 'error');
                continue;
            }
            next.push({ file: f, preview: URL.createObjectURL(f) });
        }
        setPending(next);
    };

    const removePending = (i: number) => {
        setPending((p) => {
            URL.revokeObjectURL(p[i].preview);
            return p.filter((_, j) => j !== i);
        });
    };

    const onType = (value: string) => {
        setText(value);
        const now = Date.now();
        if (value.trim() && !editing && now - lastTyping.current > TYPING_EVERY_MS) {
            lastTyping.current = now;
            window.electronAPI.friendTyping?.(friend.uuid);
        }
    };

    // The message being answered was deleted meanwhile: end the reply.
    useEffect(() => {
        if (replying && messages && !messages.some((m) => m.id === replying.id)) setReplying(null);
    }, [messages, replying]);

    const startReply = (m: ChatMessage) => {
        if (editing) cancelEdit();
        setReplying(m);
        setTimeout(() => inputRef.current?.focus(), 0);
    };

    const react = async (m: ChatMessage, emoji: string) => {
        setPicking(null);
        const on = !m.reactions?.some((r) => r.emoji === emoji && r.mine);
        const res = await window.electronAPI.reactFriendMessage?.(m.id, emoji, on);
        if (!res?.success) {
            addNotification(errorText(t, res), 'error');
            return;
        }
        const updated = res.message as ChatMessage | null;
        if (updated) setMessages((prev) => (prev || []).map((x) => (x.id === updated.id ? updated : x)));
    };

    const jumpTo = (id: number) => {
        const el = listRef.current?.querySelector(`[data-message="${id}"]`);
        if (!el) {
            addNotification(t('friends.quote_older', 'The message is further up - load older messages first.'), 'info');
            return;
        }
        stickToBottom.current = false;
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setJumped(id);
        setTimeout(() => setJumped((cur) => (cur === id ? null : cur)), 1500);
    };

    const startEdit = (m: ChatMessage) => {
        setReplying(null);
        setEditing(m);
        setText((m.images?.length ? m.caption : m.text) || '');
        setTimeout(() => inputRef.current?.focus(), 0);
    };

    const cancelEdit = () => {
        setEditing(null);
        setText('');
    };

    const send = async () => {
        const body = text.trim();
        if (sending) return;
        if (editing) {
            if (!body && !editing.images?.length) {
                setDeleting(editing);
                return;
            }
            setSending(true);
            try {
                const res = await window.electronAPI.editFriendMessage?.(editing.id, body);
                if (!res?.success) {
                    addNotification(errorText(t, res), 'error');
                    return;
                }
                const updated = res.message as ChatMessage | null;
                if (updated) setMessages((prev) => (prev || []).map((m) => (m.id === updated.id ? updated : m)));
                cancelEdit();
            } finally {
                setSending(false);
            }
            return;
        }
        if (!body && !pending.length) return;
        setSending(true);
        try {
            const images = await Promise.all(pending.map(async (p) => new Uint8Array(await p.file.arrayBuffer())));
            const res = await window.electronAPI.sendFriendMessage?.(friend.uuid, body, images, replying?.id);
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return;
            }
            pending.forEach((p) => URL.revokeObjectURL(p.preview));
            setPending([]);
            setText('');
            setReplying(null);
            lastTyping.current = 0;
            stickToBottom.current = true;
            if (res.message) setMessages((prev) => [...(prev || []), res.message as ChatMessage]);
        } finally {
            setSending(false);
        }
    };

    const remove = async (m: ChatMessage) => {
        setDeleting(null);
        const res = await window.electronAPI.deleteFriendMessage?.(m.id);
        if (!res?.success) {
            addNotification(errorText(t, res), 'error');
            return;
        }
        if (editing?.id === m.id) cancelEdit();
        setMessages((prev) => (prev || []).filter((x) => x.id !== m.id));
    };

    // ---------------------------------------------------------------- voice

    const stopRecording = useRef<() => void>(() => {});
    useEffect(() => {
        if (!recording) return;
        const id = setInterval(() => {
            const r = recorder.current;
            if (r) setRecording({ ms: r.elapsed(), level: r.level() });
        }, 100);
        return () => clearInterval(id);
    }, [recording !== null]);

    const record = async () => {
        if (recorder.current) return;
        try {
            recorder.current = await startRecording(() => stopRecording.current());
            setRecording({ ms: 0, level: 0 });
        } catch {
            addNotification(t('friends.mic_denied', 'No microphone found or access was denied.'), 'error');
        }
    };

    const finishRecording = async (sendIt: boolean) => {
        const r = recorder.current;
        recorder.current = null;
        setRecording(null);
        if (!r) return;
        if (!sendIt) {
            r.cancel();
            return;
        }
        const data = r.stop();
        if (!data) {
            addNotification(t('friends.voice_short', 'Too short - hold on a little longer.'), 'error');
            return;
        }
        setSending(true);
        try {
            const res = await window.electronAPI.sendFriendVoice?.(friend.uuid, data, replying?.id);
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return;
            }
            setReplying(null);
            stickToBottom.current = true;
            if (res.message) setMessages((prev) => [...(prev || []), res.message as ChatMessage]);
        } finally {
            setSending(false);
        }
    };
    stopRecording.current = () => finishRecording(true);

    const formatTime = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const canEdit = (m: ChatMessage) => m.mine && m.kind === 'text' && !m.voice;
    const canDelete = (m: ChatMessage) => m.mine && m.kind === 'text';

    /** Shown next to the bubble while the mouse is on the message. */
    const messageButtons = (m: ChatMessage) => (
        <span className={`flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 ${picking === m.id ? 'opacity-100' : ''}`}>
            <Popover open={picking === m.id} onOpenChange={(o) => setPicking(o ? m.id : null)}>
                <PopoverTrigger asChild>
                    <button type="button" title={t('friends.react', 'Add reaction')} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                        <SmilePlus className="h-4 w-4" />
                    </button>
                </PopoverTrigger>
                <PopoverContent side="top" className="z-[160] w-auto p-0">
                    <ReactionPicker message={m} onPick={(emoji) => react(m, emoji)} />
                </PopoverContent>
            </Popover>
            <button type="button" title={t('friends.reply', 'Reply')} onClick={() => startReply(m)} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                <Reply className="h-4 w-4" />
            </button>
        </span>
    );

    return (
        <div
            className={`flex h-full min-h-0 flex-col ${dragOver ? 'ring-2 ring-primary ring-inset' : ''}`}
            onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDragOver(true); } }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); }}
        >
            <div className="flex items-center h-[60px] shrink-0 gap-3 border-b border-border pl-4 pr-12">
                <button type="button" onClick={onBack} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"><ArrowLeft className="h-4 w-4" /></button>
                <FriendAvatar uuid={friend.uuid} name={friend.name} status={friendStatus(friend)} />
                <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{friend.name}</p>
                    {typing ? (
                        <p className="text-xs text-primary">{t('friends.typing', 'is typing…')}</p>
                    ) : <FriendStatus friend={friend} />}
                </div>
                {friend.activity?.kind === 'server' && friend.activity.address && onJoin && (
                    <Button size="sm" variant={joinInstance ? 'default' : 'outline'} disabled={!joinInstance} className="h-8 gap-1.5"
                        title={joinInstance ? t('friends.join_with', { instance: joinInstance }) : t('friends.no_instance', { version: friend.activity.version || '?' })}
                        onClick={() => onJoin(friend.activity!.address!)}>
                        <LogIn className="h-3.5 w-3.5" />{t('friends.join')}
                    </Button>
                )}
                <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={onProfile}><User className="h-3.5 w-3.5" />{t('friends.profile', 'Profil')}</Button>
                <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" title={t('friends.report', 'Report')} onClick={onReport}>
                    <Flag className="h-3.5 w-3.5" />
                </Button>
            </div>

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
                onScroll={(e) => {
                    const el = e.currentTarget;
                    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
                }}>
                {more && (
                    <div className="text-center">
                        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={loadOlder}>{t('friends.older', 'Ältere Nachrichten laden')}</button>
                    </div>
                )}
                {messages === null && !error && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
                {error && <p className="py-8 text-center text-sm text-muted-foreground">{error}</p>}
                {messages?.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t('friends.chat_empty', 'Noch keine Nachrichten. Schreib {{name}} etwas!', { name: friend.name })}</p>}
                {messages?.map((m, i) => {
                    const newDay = i === 0 || dayKey(messages[i - 1].at) !== dayKey(m.at);
                    const read = m.mine && m.id <= readUpTo;
                    return (
                        <React.Fragment key={m.id}>
                            {newDay && <DaySeparator at={m.at} />}
                            <ContextMenu>
                            <ContextMenuTrigger asChild>
                            <div data-message={m.id} className={`group mb-2 flex items-center gap-1 rounded-lg transition-colors duration-500 animate-in fade-in-0 slide-in-from-bottom-1 ${m.mine ? 'justify-end' : 'justify-start'} ${jumped === m.id || replying?.id === m.id ? 'bg-primary/15' : ''}`}>
                                {m.mine && (canEdit(m) || canDelete(m)) && (
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <button type="button" className="rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100">
                                                <MoreHorizontal className="h-4 w-4" />
                                            </button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end" className="z-[160]">
                                            {canEdit(m) && <DropdownMenuItem onClick={() => startEdit(m)}><Pencil className="mr-2 h-4 w-4" />{t('friends.edit', 'Edit')}</DropdownMenuItem>}
                                            <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(m)}><Trash2 className="mr-2 h-4 w-4" />{t('friends.delete', 'Delete')}</DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                )}
                                {m.mine && messageButtons(m)}
                                <div className={`flex max-w-[75%] flex-col ${m.mine ? 'items-end' : 'items-start'}`}>
                                <div className={`max-w-full rounded-lg px-3 py-2 text-sm transition-shadow ${m.mine ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'} ${editing?.id === m.id ? 'ring-2 ring-ring ring-offset-1 ring-offset-background' : ''}`}>
                                    {m.reply && (
                                        <button type="button" disabled={m.reply.deleted} onClick={() => jumpTo(m.reply!.id)}
                                            className={`mb-1.5 flex w-full min-w-0 items-center gap-2 rounded border-l-2 px-2 py-1 text-left text-xs transition-opacity enabled:hover:opacity-80 ${m.mine ? 'border-primary-foreground/60 bg-black/10' : 'border-primary bg-background/60'}`}>
                                            {m.reply.image && <QuoteThumb id={m.reply.image} />}
                                            <span className="min-w-0 flex-1">
                                                {!m.reply.deleted && <span className="block truncate font-semibold">{m.reply.mine ? t('friends.you', 'You') : friend.name}</span>}
                                                <span className={`line-clamp-2 break-words opacity-80 ${m.reply.deleted ? 'italic' : ''}`}>{quoteText(m.reply)}</span>
                                            </span>
                                        </button>
                                    )}
                                    {m.kind === 'invite' ? (
                                        <div className="flex items-center gap-2">
                                            <Server className="h-4 w-4 shrink-0" />
                                            <span>{t('friends.invite', 'Einladung auf {{server}}', { server: m.server || m.address || '?' })}</span>
                                            {!m.active && <span className="text-xs opacity-70">({t('friends.invite_expired', 'abgelaufen')})</span>}
                                        </div>
                                    ) : m.voice ? (
                                        <VoiceBubble voice={m.voice} mine={m.mine} />
                                    ) : (
                                        <>
                                            {m.images && m.images.length > 0 && (
                                                <div className={`mb-1 grid gap-1 ${m.images.length === 1 ? 'w-64 grid-cols-1' : 'w-72 grid-cols-2'}`}>
                                                    {m.images.map((img) => <ServerImage key={img.id} img={img} onOpen={setLightbox} square={m.images!.length > 1} />)}
                                                </div>
                                            )}
                                            {(m.images?.length ? m.caption : m.text) ? (
                                                <p className="whitespace-pre-wrap break-words">{m.images?.length ? m.caption : m.text}</p>
                                            ) : null}
                                        </>
                                    )}
                                    <p className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] ${m.mine ? 'text-primary-foreground/70' : 'text-muted-foreground'}`}>
                                        {m.edited ? <span className="italic" title={new Date(m.edited).toLocaleString()}>{t('friends.edited', 'edited')}</span> : null}
                                        <span>{formatTime(m.at)}</span>
                                        {m.mine && (read
                                            ? <CheckCheck className="h-3.5 w-3.5 text-sky-300" aria-label={t('friends.read', 'Read')} />
                                            : <Check className="h-3.5 w-3.5" aria-label={t('friends.sent', 'Sent')} />)}
                                    </p>
                                </div>
                                {!!m.reactions?.length && (
                                    <div className="mt-1 flex flex-wrap gap-1">
                                        {m.reactions.map((r) => (
                                            <button key={r.emoji} type="button" onClick={() => react(m, r.emoji)}
                                                title={[r.mine ? t('friends.you', 'You') : null, r.count > (r.mine ? 1 : 0) ? friend.name : null].filter(Boolean).join(', ')}
                                                className={`flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] tabular-nums transition-colors animate-in zoom-in-75 ${r.mine ? 'border-primary bg-primary/20 text-foreground' : 'border-border bg-muted text-muted-foreground hover:border-muted-foreground'}`}>
                                                <ReactionImage emoji={r.emoji} size={16} />{r.count}
                                            </button>
                                        ))}
                                    </div>
                                )}
                                </div>
                                {!m.mine && messageButtons(m)}
                            </div>
                            </ContextMenuTrigger>
                            <ContextMenuContent className="z-[160]" onCloseAutoFocus={(e) => e.preventDefault()}>
                                <ReactionPickerItems message={m} onPick={(emoji) => react(m, emoji)} />
                                <ContextMenuSeparator />
                                <ContextMenuItem onSelect={() => startReply(m)}><Reply />{t('friends.reply', 'Reply')}</ContextMenuItem>
                                {canEdit(m) && <ContextMenuItem onSelect={() => startEdit(m)}><Pencil />{t('friends.edit', 'Edit')}</ContextMenuItem>}
                                {canDelete(m) && <ContextMenuItem className="text-destructive" onSelect={() => setDeleting(m)}><Trash2 />{t('friends.delete', 'Delete')}</ContextMenuItem>}
                            </ContextMenuContent>
                            </ContextMenu>
                        </React.Fragment>
                    );
                })}
                {typing && (
                    <div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground animate-in fade-in-0">
                        <span className="flex gap-0.5 rounded-lg bg-muted px-3 py-2.5">
                            {[0, 1, 2].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted-foreground" style={{ animationDelay: `${d * 150}ms` }} />)}
                        </span>
                        {t('friends.typing_name', '{{name}} is typing…', { name: friend.name })}
                    </div>
                )}
            </div>

            {pending.length > 0 && (
                <div className="flex gap-2 border-t border-border px-4 pt-3">
                    {pending.map((p, i) => (
                        <div key={p.preview} className="relative h-16 w-16 overflow-hidden rounded-md bg-muted">
                            <img src={p.preview} alt="" className="h-full w-full object-cover" />
                            <button type="button" className="absolute right-0.5 top-0.5 rounded bg-black/60 p-0.5 text-white" onClick={() => removePending(i)}><X className="h-3 w-3" /></button>
                        </div>
                    ))}
                </div>
            )}
            {replying && !editing && (
                <div className="flex items-center gap-2 border-t border-border bg-muted/40 px-4 py-2 text-xs animate-in fade-in-0 slide-in-from-bottom-1">
                    <Reply className="h-3.5 w-3.5 shrink-0 text-primary" />
                    {replying.images?.[0] && <QuoteThumb id={replying.images[0].id} />}
                    <span className="min-w-0 flex-1 truncate">
                        <span className="font-semibold">{replying.mine ? t('friends.replying_self', 'Replying to yourself') : t('friends.replying_to', 'Replying to {{name}}', { name: friend.name })}: </span>
                        <span className="text-muted-foreground">{quoteText(quoteOf(replying))}</span>
                    </span>
                    <button type="button" title={t('friends.reply_cancel', 'Do not reply')} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setReplying(null)}><X className="h-4 w-4" /></button>
                </div>
            )}
            {editing && (
                <div className="flex items-center gap-2 border-t border-border px-4 pt-2 text-xs text-muted-foreground">
                    <Pencil className="h-3 w-3" />
                    <span className="flex-1">{t('friends.editing', 'Edit message - Enter saves, Esc cancels')}</span>
                    <button type="button" className="rounded p-0.5 hover:bg-accent hover:text-foreground" onClick={cancelEdit}><X className="h-3.5 w-3.5" /></button>
                </div>
            )}
            {recording ? (
                <div className="flex items-center gap-3 px-4 py-3">
                    <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0 text-destructive" title={t('friends.voice_cancel', 'Discard')} onClick={() => finishRecording(false)}>
                        <Trash2 className="h-4 w-4" />
                    </Button>
                    <div className="flex h-9 flex-1 items-center gap-3 rounded-md border border-input bg-background px-3">
                        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                        <span className="text-sm tabular-nums">{formatDuration(recording.ms)}</span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary transition-[width] duration-100" style={{ width: `${Math.min(100, Math.sqrt(recording.level) * 100)}%` }} />
                        </div>
                        <span className="text-xs text-muted-foreground">{t('friends.voice_max', 'max. 5:00')}</span>
                    </div>
                    <Button size="icon" className="h-9 w-9 shrink-0" title={t('friends.voice_send', 'Send voice message')} onClick={() => finishRecording(true)}>
                        <Send className="h-4 w-4" />
                    </Button>
                </div>
            ) : (
                <div className="flex items-end gap-2 px-4 py-3">
                    <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple className="hidden"
                        onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
                    <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" disabled={pending.length >= maxImages || !!editing}
                        title={t('friends.add_images', { count: maxImages, defaultValue: `Bilder anhängen (max. ${maxImages})` })}
                        onClick={() => fileRef.current?.click()}>
                        <ImagePlus className="h-4 w-4" />
                    </Button>
                    <textarea
                        ref={inputRef}
                        value={text}
                        maxLength={500}
                        rows={1}
                        placeholder={t('friends.write', 'Nachricht an {{name}}', { name: friend.name })}
                        className="max-h-32 min-h-9 flex-1 resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none transition-shadow focus:ring-1 focus:ring-ring"
                        onChange={(e) => onType(e.target.value)}
                        onPaste={(e) => {
                            const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
                            if (files.length) { e.preventDefault(); addFiles(files); }
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
                            else if (e.key === 'Escape' && editing) { e.preventDefault(); e.stopPropagation(); cancelEdit(); }
                            else if (e.key === 'Escape' && replying) { e.preventDefault(); e.stopPropagation(); setReplying(null); }
                            else if (e.key === 'ArrowUp' && !text && !editing) {
                                const last = [...(messages || [])].reverse().find(canEdit);
                                if (last) { e.preventDefault(); startEdit(last); }
                            }
                        }}
                    />
                    {!text.trim() && !pending.length && !editing ? (
                        <Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" disabled={sending} title={t('friends.voice_record', 'Record voice message (max. 5 minutes)')} onClick={record}>
                            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                        </Button>
                    ) : (
                        <Button size="icon" className="h-9 w-9 shrink-0" disabled={sending} onClick={send} title={editing ? t('friends.save', 'Save') : undefined}>
                            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? <Check className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                        </Button>
                    )}
                </div>
            )}
            <Lightbox img={lightbox} onClose={() => setLightbox(null)} />
            {deleting && (
                <ConfirmationModal
                    title={t('friends.delete_title', 'Delete message?')}
                    message={t('friends.delete_text', 'The message is removed for both of you. This cannot be undone.')}
                    confirmText={t('friends.delete', 'Delete')}
                    cancelText={t('common.cancel', 'Abbrechen')}
                    isDangerous
                    onCancel={() => setDeleting(null)}
                    onConfirm={() => remove(deleting)}
                />
            )}
        </div>
    );
}

// ------------------------------------------------------------------ Profil

function FriendProfile({ friend, onChat, onBack, onAction }: {
    friend: Friend;
    onChat: () => void;
    onBack: () => void;
    onAction: (a: 'remove' | 'block' | 'mute') => void;
}) {
    const { t } = useTranslation();
    const describe = useDescribeActivity();
    const [profile, setProfile] = useState<any>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        setProfile(null);
        window.electronAPI.getFriendProfile?.(friend.uuid).then((r) => {
            if (!alive) return;
            if (r?.success) setProfile({ ...r.profile, loadedAt: Date.now() });
            else setError(errorText(t, r));
        });
        return () => { alive = false; };
    }, [friend.uuid, t]);
    const date = (ms: number) => (ms ? new Date(ms).toLocaleDateString() : '—');
    const ago = (ms: number) => {
        if (!ms) return '—';
        const m = Math.round(((profile?.loadedAt || ms) - ms) / 60000);
        if (m < 2) return t('friends.just_now', 'gerade eben');
        if (m < 60) return t('friends.minutes_ago', { count: m, defaultValue: `vor ${m} Min.` });
        const h = Math.round(m / 60);
        if (h < 48) return t('friends.hours_ago', { count: h, defaultValue: `vor ${h} Std.` });
        return date(ms);
    };
    const rows: [string, string][] = profile ? [
        [t('friends.status', 'Status'), describe({ ...friend, online: profile.online, activity: profile.activity })],
        [t('friends.last_seen', 'Zuletzt gesehen'), profile.online ? t('friends.online') : ago(profile.lastSeen)],
        [t('friends.friends_since', 'Befreundet seit'), date(profile.friendsSince)],
        [t('friends.lux_since', 'Nutzt Lux seit'), date(profile.luxSince)],
        [t('friends.friend_count', 'Freunde'), String(profile.friendCount)],
        [t('friends.mutual', 'Gemeinsame Freunde'), String(profile.mutualFriends)],
        [t('friends.message_count', 'Nachrichten'), String(profile.messages)],
    ] : [];
    return (
        <div className="flex h-full min-h-0 flex-col overflow-y-auto">
            <div className="flex items-center h-[60px] shrink-0 gap-2 border-b border-border pl-4 pr-12">
                <button type="button" onClick={onBack} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"><ArrowLeft className="h-4 w-4" /></button>
                <p className="text-sm font-semibold">{t('friends.profile', 'Profil')}</p>
            </div>
            <div className="flex flex-col items-center gap-3 px-6 py-6">
                <img src={`https://mc-heads.net/body/${friend.uuid}/120`} alt="" className="h-40 [image-rendering:pixelated]" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                <div className="text-center">
                    <p className="text-lg font-semibold">{friend.name}</p>
                    <FriendStatus friend={friend} className="justify-center" />
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                    <Button size="sm" className="gap-1.5" onClick={onChat}><MessageSquare className="h-3.5 w-3.5" />{t('friends.chat', 'Chat')}</Button>
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onAction('mute')}>
                        {friend.muted ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                        {friend.muted ? t('friends.unmute', 'Laut schalten') : t('friends.mute', 'Stummschalten')}
                    </Button>
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onAction('remove')}><UserMinus className="h-3.5 w-3.5" />{t('friends.remove', 'Entfernen')}</Button>
                    <Button size="sm" variant="outline" className="gap-1.5 text-destructive" onClick={() => onAction('block')}><Ban className="h-3.5 w-3.5" />{t('friends.block', 'Blockieren')}</Button>
                </div>
            </div>
            {error && <p className="px-6 text-center text-sm text-muted-foreground">{error}</p>}
            {!profile && !error && <div className="flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
            {profile && (
                <dl className="mx-6 mb-6 divide-y divide-border rounded-lg border border-border">
                    {rows.map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-4 px-4 py-2 text-sm">
                            <dt className="text-muted-foreground">{k}</dt>
                            <dd className="text-right font-medium">{v}</dd>
                        </div>
                    ))}
                </dl>
            )}
        </div>
    );
}

// ------------------------------------------------------------------ Dialog

type View = { kind: 'none' } | { kind: 'chat'; uuid: string } | { kind: 'profile'; uuid: string };
type Tab = 'friends' | 'requests' | 'blocked';

export default function FriendsHub({ open, onOpenChange, data, reload, initial, instances, pickInstance, onJoin, me }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    data: FriendsData;
    reload: () => Promise<void> | void;
    initial?: { tab?: Tab; chat?: string; profile?: string } | null;
    instances: any[];
    pickInstance: (instances: any[], version?: string | null) => any;
    onJoin: (instanceName: string, address: string) => void;
    me?: { uuid?: string; name?: string } | null;
}) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    const [tab, setTab] = useState<Tab>('friends');
    const [settings, saveSettings] = useSaveSettings(data.settings, reload);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [reporting, setReporting] = useState<Person | null>(null);
    const [view, setView] = useState<View>({ kind: 'none' });
    const [query, setQuery] = useState('');
    const [addName, setAddName] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirm, setConfirm] = useState<{ action: 'remove' | 'block'; friend: Person } | null>(null);

    useEffect(() => {
        if (!open) return;
        setTab(initial?.tab || 'friends');
        if (initial?.chat) setView({ kind: 'chat', uuid: initial.chat });
        else if (initial?.profile) setView({ kind: 'profile', uuid: initial.profile });
        else setView({ kind: 'none' });
        setQuery('');
    }, [open, initial]);

    const sorted = useMemo(() => {
        const q = query.trim().toLowerCase();
        return [...data.friends]
            .filter((f) => !q || f.name.toLowerCase().includes(q))
            .sort((a, b) => (Number(b.online) - Number(a.online)) || ((b.unread || 0) - (a.unread || 0))
                || ((b.lastMessageAt || 0) - (a.lastMessageAt || 0)) || a.name.localeCompare(b.name));
    }, [data.friends, query]);

    const selected = view.kind !== 'none' ? data.friends.find((f) => f.uuid === view.uuid) || null : null;

    const run = async (fn: () => Promise<any> | undefined, ok?: string) => {
        setBusy(true);
        try {
            const res = await fn();
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return false;
            }
            if (ok) addNotification(ok, 'success');
            await reload();
            return true;
        } finally {
            setBusy(false);
        }
    };

    const doAction = async (action: 'accept' | 'decline' | 'cancel' | 'remove' | 'block' | 'unblock', p: Person) => {
        const msgs: Record<string, string> = {
            accept: t('friends.accepted', '{{name}} ist jetzt dein Freund.', { name: p.name }),
            remove: t('friends.removed', '{{name}} wurde entfernt.', { name: p.name }),
            block: t('friends.blocked_ok', '{{name}} wurde blockiert.', { name: p.name }),
        };
        const ok = await run(() => window.electronAPI.friendAction?.(action, p.uuid), msgs[action]);
        if (ok && (action === 'remove' || action === 'block') && view.kind !== 'none' && view.uuid === p.uuid) setView({ kind: 'none' });
    };

    const friendMenu = (f: Friend) => (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <button type="button" className="rounded p-1 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100 data-[state=open]:opacity-100" onClick={(e) => e.stopPropagation()}>
                    <MoreHorizontal className="h-4 w-4" />
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="z-[160]" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <DropdownMenuItem onClick={() => setView({ kind: 'chat', uuid: f.uuid })}><MessageSquare className="mr-2 h-4 w-4" />{t('friends.chat', 'Chat')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setView({ kind: 'profile', uuid: f.uuid })}><User className="mr-2 h-4 w-4" />{t('friends.view_profile', 'Profil ansehen')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => run(() => window.electronAPI.friendMute?.(f.uuid, !f.muted))}>
                    {f.muted ? <Bell className="mr-2 h-4 w-4" /> : <BellOff className="mr-2 h-4 w-4" />}
                    {f.muted ? t('friends.unmute', 'Laut schalten') : t('friends.mute', 'Stummschalten')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setConfirm({ action: 'remove', friend: f })}><UserMinus className="mr-2 h-4 w-4" />{t('friends.remove', 'Entfernen')}</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" onClick={() => setConfirm({ action: 'block', friend: f })}><Ban className="mr-2 h-4 w-4" />{t('friends.block', 'Blockieren')}</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive" onClick={() => setReporting(f)}><Flag className="mr-2 h-4 w-4" />{t('friends.report', 'Report')}</DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );

    const sendRequest = async () => {
        const name = addName.trim();
        if (!name) return;
        setBusy(true);
        try {
            const res = await window.electronAPI.friendRequest?.(name);
            if (!res?.success) {
                addNotification(errorText(t, res), 'error');
                return;
            }
            addNotification(res.friends
                ? t('friends.accepted', '{{name}} ist jetzt dein Freund.', { name: res.name || name })
                : t('friends.request_sent', 'Anfrage an {{name}} gesendet.', { name: res.name || name }), 'success');
            setAddName('');
            await reload();
        } finally {
            setBusy(false);
        }
    };

    const requestCount = data.incomingList.length;
    const joinInst = selected?.activity?.kind === 'server' ? pickInstance(instances, selected.activity.version) : null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent closeClassName="right-3 top-[14px] flex h-8 w-8 items-center justify-center rounded-md hover:bg-accent" className="flex h-[80vh] max-h-[760px] w-[95vw] max-w-5xl flex-col gap-0 overflow-hidden p-0">
                <DialogTitle className="sr-only">{t('friends.title')}</DialogTitle>
                <DialogDescription className="sr-only">{t('friends.all', 'Alle Freunde')}</DialogDescription>
                <div className="flex min-h-0 flex-1">
                    {/* Liste */}
                    <div className={`flex min-h-0 w-full flex-col border-r border-border md:w-80 md:shrink-0 ${view.kind !== 'none' ? 'hidden md:flex' : 'flex'}`}>
                        <div className="border-b border-border px-4 pb-3 pt-4">
                            <div className="mb-3 flex items-baseline gap-2 pr-8">
                                <h2 className="text-base font-semibold">{t('friends.title')}</h2>
                                <span className="text-xs text-muted-foreground">{data.friends.length}{data.limit ? ` / ${data.limit}` : ''}</span>
                            </div>
                            <div className="flex gap-1 text-xs">
                                {(['friends', 'requests', 'blocked'] as Tab[]).map((k) => (
                                    <button key={k} type="button" onClick={() => setTab(k)}
                                        className={`rounded-md px-2.5 py-1 ${tab === k ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
                                        {k === 'friends' ? t('friends.tab_friends', 'Freunde') : k === 'requests' ? t('friends.tab_requests', 'Anfragen') : t('friends.tab_blocked', 'Blockiert')}
                                        {k === 'requests' && requestCount > 0 && <span className="ml-1 rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{requestCount}</span>}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {tab === 'friends' && (
                            <>
                                <div className="px-3 py-2">
                                    <div className="relative">
                                        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                                        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('friends.search', 'Freunde suchen')}
                                            className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-2 text-sm outline-none focus:ring-1 focus:ring-ring" />
                                    </div>
                                </div>
                                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                                    {sorted.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">{query ? t('friends.no_match', 'Niemand gefunden.') : t('friends.empty_short', 'Noch keine Freunde.')}</p>}
                                    {sorted.map((f) => (
                                        <div key={f.uuid} role="button" tabIndex={0}
                                            onClick={() => setView({ kind: 'chat', uuid: f.uuid })}
                                            onKeyDown={(e) => { if (e.key === 'Enter') setView({ kind: 'chat', uuid: f.uuid }); }}
                                            className={`group flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/60 ${selected?.uuid === f.uuid ? 'bg-muted' : ''}`}>
                                            <FriendAvatar uuid={f.uuid} name={f.name} status={friendStatus(f)} size={32} />
                                            <div className="min-w-0 flex-1">
                                                <p className="flex items-center gap-1 truncate text-sm font-medium">{f.name}{f.muted && <BellOff className="h-3 w-3 text-muted-foreground" />}</p>
                                                <FriendStatus friend={f} />
                                            </div>
                                            {(f.unread || 0) > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">{f.unread}</span>}
                                            {friendMenu(f)}
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}

                        {tab === 'requests' && (
                            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
                                <div className="mb-4 flex gap-2">
                                    <input value={addName} onChange={(e) => setAddName(e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 16))}
                                        onKeyDown={(e) => { if (e.key === 'Enter') sendRequest(); }}
                                        placeholder={t('friends.add_placeholder', 'Minecraft-Name')}
                                        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm outline-none focus:ring-1 focus:ring-ring" />
                                    <Button size="sm" className="h-8 gap-1.5" disabled={busy || !addName.trim() || (data.limit > 0 && data.friends.length >= data.limit)} onClick={sendRequest}>
                                        <UserPlus className="h-3.5 w-3.5" />{t('friends.add', 'Hinzufügen')}
                                    </Button>
                                </div>
                                {data.limit > 0 && data.friends.length >= data.limit && (
                                    <p className="mb-3 text-xs text-destructive">{t('friends.limit_reached', 'Du hast das Maximum von {{count}} Freunden erreicht.', { count: data.limit })}</p>
                                )}
                                <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('friends.incoming', 'Eingegangen')}</p>
                                {data.incomingList.length === 0 && <p className="mb-3 text-sm text-muted-foreground">{t('friends.none', 'Keine.')}</p>}
                                {data.incomingList.map((p) => (
                                    <div key={p.uuid} className="flex items-center gap-2 py-1.5">
                                        <FriendAvatar uuid={p.uuid} name={p.name} size={28} />
                                        <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                                        <Button size="icon" variant="ghost" className="h-7 w-7 text-emerald-500" disabled={busy} title={t('friends.accept', 'Annehmen')} onClick={() => doAction('accept', p)}><Check className="h-4 w-4" /></Button>
                                        <Button size="icon" variant="ghost" className="h-7 w-7" disabled={busy} title={t('friends.decline', 'Ablehnen')} onClick={() => doAction('decline', p)}><X className="h-4 w-4" /></Button>
                                        <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" disabled={busy} title={t('friends.report', 'Report')} onClick={() => setReporting(p)}><Flag className="h-3.5 w-3.5" /></Button>
                                    </div>
                                ))}
                                <p className="mb-1 mt-4 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t('friends.outgoing', 'Gesendet')}</p>
                                {data.outgoing.length === 0 && <p className="text-sm text-muted-foreground">{t('friends.none', 'Keine.')}</p>}
                                {data.outgoing.map((p) => (
                                    <div key={p.uuid} className="flex items-center gap-2 py-1.5">
                                        <FriendAvatar uuid={p.uuid} name={p.name} size={28} />
                                        <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                                        <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => doAction('cancel', p)}>{t('friends.cancel', 'Zurückziehen')}</Button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {tab === 'blocked' && (
                            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
                                {data.blocked.length === 0 && <p className="text-sm text-muted-foreground">{t('friends.none_blocked', 'Du hast niemanden blockiert.')}</p>}
                                {data.blocked.map((p) => (
                                    <div key={p.uuid} className="flex items-center gap-2 py-1.5">
                                        <FriendAvatar uuid={p.uuid} name={p.name} size={28} />
                                        <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
                                        <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => doAction('unblock', p)}>{t('friends.unblock', 'Entsperren')}</Button>
                                    </div>
                                ))}
                            </div>
                        )}
                        <OwnBar me={me} value={settings} save={saveSettings} onSettings={() => setSettingsOpen(true)} />
                    </div>

                    {/* Chat / Profil */}
                    <div className={`min-h-0 min-w-0 flex-1 ${view.kind === 'none' ? 'hidden md:block' : 'block'}`}>
                        {!selected && (
                            <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center text-sm text-muted-foreground">
                                <MessageSquare className="h-8 w-8 opacity-50" />
                                <p>{t('friends.pick', 'Wähle einen Freund, um zu chatten oder sein Profil zu sehen.')}</p>
                                <p className="text-xs">{t('friends.images_hint', { count: data.maxImages || 4, defaultValue: `Du kannst bis zu ${data.maxImages || 4} Bilder pro Nachricht schicken (PNG, JPEG, WebP).` })}</p>
                            </div>
                        )}
                        {selected && view.kind === 'chat' && (
                            <FriendChat
                                key={selected.uuid}
                                friend={selected}
                                maxImages={data.maxImages || 4}
                                onBack={() => setView({ kind: 'none' })}
                                onProfile={() => setView({ kind: 'profile', uuid: selected.uuid })}
                                joinInstance={joinInst?.name || null}
                                onJoin={(address) => joinInst && onJoin(joinInst.name, address)}
                                onReport={() => setReporting(selected)}
                            />
                        )}
                        {selected && view.kind === 'profile' && (
                            <FriendProfile
                                key={selected.uuid}
                                friend={selected}
                                onBack={() => setView({ kind: 'chat', uuid: selected.uuid })}
                                onChat={() => setView({ kind: 'chat', uuid: selected.uuid })}
                                onAction={(a) => {
                                    if (a === 'mute') run(() => window.electronAPI.friendMute?.(selected.uuid, !selected.muted));
                                    else setConfirm({ action: a, friend: selected });
                                }}
                            />
                        )}
                    </div>
                </div>
                <FriendSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} value={settings} save={saveSettings} maxRequests={data.maxRequests} />
                <ReportDialog friend={reporting} onClose={() => setReporting(null)} onDone={(blocked) => {
                    const p = reporting;
                    setReporting(null);
                    if (blocked && p && view.kind !== 'none' && view.uuid === p.uuid) setView({ kind: 'none' });
                    reload();
                }} />
                {confirm && (
                    <ConfirmationModal
                        title={confirm.action === 'remove' ? t('friends.remove_title', '{{name}} entfernen?', { name: confirm.friend.name }) : t('friends.block_title', '{{name}} blockieren?', { name: confirm.friend.name })}
                        message={confirm.action === 'remove'
                            ? t('friends.remove_text', 'Ihr seid danach keine Freunde mehr. Der Chat bleibt gespeichert, ihr könnt euch aber nicht mehr schreiben.')
                            : t('friends.block_text', 'Die Freundschaft endet, offene Anfragen verschwinden und {{name}} kann dir keine Anfragen oder Nachrichten mehr schicken.', { name: confirm.friend.name })}
                        confirmText={confirm.action === 'remove' ? t('friends.remove', 'Entfernen') : t('friends.block', 'Blockieren')}
                        cancelText={t('common.cancel', 'Abbrechen')}
                        isDangerous
                        onCancel={() => setConfirm(null)}
                        onConfirm={() => { const c = confirm; setConfirm(null); doAction(c.action, c.friend); }}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}
