import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, X } from 'lucide-react';

// Uebersicht der Tastenkuerzel, geoeffnet mit "?".
const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '');
const MOD = isMac ? '⌘' : 'Strg';

const Key = ({ children }: { children: React.ReactNode }) => (
    <kbd className="inline-flex min-w-[1.75rem] items-center justify-center rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-foreground shadow-[inset_0_-1px_0_hsl(var(--border))]">{children}</kbd>
);

const KeyboardShortcutsModal = ({ onClose }: { onClose: () => void }) => {
    const { t } = useTranslation();

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const rows: [React.ReactNode, string][] = [
        [<><Key>Tab</Key><Key>⇧ Tab</Key></>, t('shortcuts.tab', 'Move between buttons, cards and fields')],
        [<><Key>Enter</Key><Key>Space</Key></>, t('shortcuts.enter', 'Open or press what is selected')],
        [<Key>Esc</Key>, t('shortcuts.esc', 'Close dialogs and menus')],
        [<><Key>{MOD}</Key><Key>K</Key></>, t('shortcuts.palette', 'Command palette: find instances and pages')],
        [<><Key>{MOD}</Key><Key>1</Key>…<Key>6</Key></>, t('shortcuts.pages', 'Go to the pages in the sidebar')],
        [<><Key>{MOD}</Key><Key>,</Key></>, t('shortcuts.settings', 'Open settings')],
        [<><Key>Alt</Key><Key>←</Key><Key>→</Key></>, t('shortcuts.history', 'Back and forward')],
        [<Key>?</Key>, t('shortcuts.help', 'Show this overview')]
    ];

    return (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" onMouseDown={onClose}>
            <div className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-card shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-3 border-b border-border px-5 py-4">
                    <Keyboard className="h-5 w-5 text-primary" />
                    <h2 id="shortcuts-title" className="flex-1 text-base font-bold text-foreground">{t('shortcuts.title', 'Keyboard shortcuts')}</h2>
                    <button onClick={onClose} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={t('common.close', 'Close')} autoFocus>
                        <X className="h-4 w-4" />
                    </button>
                </div>
                <ul className="divide-y divide-border">
                    {rows.map(([keys, label], i) => (
                        <li key={i} className="flex items-center justify-between gap-4 px-5 py-2.5 text-sm">
                            <span className="text-foreground/90">{label}</span>
                            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">{keys}</span>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
};

export default KeyboardShortcutsModal;
