import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotification } from '../context/NotificationContext';
import { useAnimationsEnabled } from '../hooks/useAnimationsEnabled';
import ReinstallModal from './ReinstallModal';
import ConfirmationModal from './ConfirmationModal';
import Dropdown from './Dropdown';
import ToggleBox from './ToggleBox';
import { isOpenClientInstance } from '../utils/instanceTypes';

const JAVA_PROFILE_OPTIONS = [
    { id: 'performance', label: "Performance (Aikar's Flags)" },
    { id: 'low-end', label: 'Low-End PC (Aggressive GC)' },
    { id: 'zgc', label: 'ZGC (Stable FPS - Java 17+)' }
];

// Gleiche Regel wie backend/utils/jvm-args.js: Tokens ohne "-" (oder "@" fuer eine
// Argumentdatei) haelt Java fuer die Hauptklasse und startet dann nicht. Der Launcher
// laesst sie beim Start weg; hier sieht man es schon beim Eintippen.
const JVM_OPTIONS_WITH_VALUE = new Set([
    '--add-opens', '--add-exports', '--add-reads', '--add-modules', '--module-path', '-p',
    '--upgrade-module-path', '--patch-module', '--limit-modules', '--enable-native-access'
]);

const findIgnoredJvmArgs = (raw: string): string[] => {
    const tokens: string[] = [];
    let current = '';
    let inQuotes = false;
    let hasToken = false;
    for (const ch of String(raw || '')) {
        if (ch === '"') { inQuotes = !inQuotes; hasToken = true; continue; }
        if (/\s/.test(ch) && !inQuotes) {
            if (hasToken) { tokens.push(current); current = ''; hasToken = false; }
            continue;
        }
        current += ch;
        hasToken = true;
    }
    if (hasToken) tokens.push(current);

    const ignored: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        if (JVM_OPTIONS_WITH_VALUE.has(token) && tokens[i + 1] && !tokens[i + 1].startsWith('-')) { i += 1; continue; }
        if (token && !token.startsWith('-') && !token.startsWith('@')) ignored.push(token.length > 40 ? `${token.slice(0, 37)}...` : token);
    }
    return ignored;
};

function InstanceSettingsModal({ instance, instanceStatus, onClose, onSave, onDelete, initialTab = 'general' }: any) {
    const { t } = useTranslation();
    const { addNotification } = useNotification();
    // Name, Minecraft version and loader of the client tab's instances are fixed.
    const isClientInstance = isOpenClientInstance(instance);
    const animationsEnabled = useAnimationsEnabled();
    const [activeTab, setActiveTab] = useState(initialTab || 'general');
    const [config, setConfig] = useState({ ...instance });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [showReinstall, setShowReinstall] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [availableVersions, setAvailableVersions] = useState([]);
    const [loadingVersions, setLoadingVersions] = useState(false);
    const [showSnapshots, setShowSnapshots] = useState(false);
    const [javaRuntimes, setJavaRuntimes] = useState<any[]>([]);

    React.useEffect(() => {
        if (activeTab !== 'java') return;
        let cancelled = false;
        window.electronAPI.getJavaRuntimes?.()
            .then((res) => {
                if (!cancelled && res?.success && Array.isArray(res.runtimes)) setJavaRuntimes(res.runtimes);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [activeTab]);
    const [showMigrationReview, setShowMigrationReview] = useState(false);
    const [migrationPreview, setMigrationPreview] = useState<any>(null);
    const [migrationSelection, setMigrationSelection] = useState<Record<string, boolean>>({});
    const modalRef = useRef(null);
    const isInstanceBusy = ['running', 'launching', 'installing', 'starting', 'stopping'].includes(String(instanceStatus || '').toLowerCase());

    React.useEffect(() => {
        const updateVersions = async () => {
            setLoadingVersions(true);
            try {
                if ((config.loader || 'Vanilla') === 'Vanilla') {
                    const res = await window.electronAPI.getVanillaVersions();
                    if (res.success) {
                        const versions = res.versions.filter(v => showSnapshots ? true : v.type === 'release');
                        setAvailableVersions(versions);
                    }
                } else {
                    const res = await window.electronAPI.getSupportedGameVersions(config.loader);
                    if (res.success) {
                        let versions = res.versions;
                        if (!showSnapshots) {
                            versions = versions.filter(v => /^\d+\.\d+(\.\d+)?$/.test(v));
                        }
                        const versionObjs = versions.map(v => ({ id: v, type: 'release' }));
                        setAvailableVersions(versionObjs);
                    }
                }
            } catch (e) {
                console.error(e);
            } finally {
                setLoadingVersions(false);
            }
        };

        updateVersions();
    }, [config.loader, showSnapshots]);

    // Uebernimmt die Flags der gewaehlten Vorlage ins Textfeld, damit man sie anpassen
    // kann. Die Vorlage selbst wird dann abgewaehlt, sonst stuenden die Flags doppelt drin.
    const copyProfileIntoArgs = async () => {
        try {
            const res = await window.electronAPI.getJavaProfiles?.();
            const flags = res?.success ? res.profiles?.[config.javaProfile] : null;
            if (!Array.isArray(flags) || flags.length === 0) return;
            const existing = String(config.javaArgs || '').trim();
            setConfig((prev) => ({
                ...prev,
                javaProfile: 'default',
                javaArgs: [flags.join('\n'), existing].filter(Boolean).join('\n')
            }));
        } catch (e) {
            console.error(e);
        }
    };

    const handleSave = async () => {
        if (isInstanceBusy) {
            const message = t('instance_settings.busy_error', 'This instance is currently starting or running. Stop it before saving settings.');
            setError(message);
            addNotification(message, 'error');
            return;
        }

        setLoading(true);
        setError(null);
        try {

            if (config.icon !== instance.icon) {
                await window.electronAPI.updateInstanceConfig(instance.name, { icon: config.icon });
            }
            if (config.name !== instance.name) {
                const renameResult = await window.electronAPI.renameInstance(instance.name, config.name);
                if (!renameResult.success) {
                    setError("Failed to rename: " + renameResult.error);
                    addNotification(`Failed to rename: ${renameResult.error}`, 'error');
                    setLoading(false);
                    return;
                }
            }

            const saveResult = await window.electronAPI.updateInstance(config.name, config);
            if (saveResult && saveResult.success === false) {
                throw new Error(saveResult.error || 'Unknown error');
            }
            addNotification(t('settings.saved_success'), 'success');
            onSave(config);
            onClose();
        } catch (e) {
            setError("Failed to save: " + e.message);
            addNotification(`Failed to save: ${e.message}`, 'error');
        } finally {
            setLoading(false);
        }
    };

    const startMigrationWithSelection = async (removeUnresolvedIds: string[] = []) => {
        setLoading(true);
        setError(null);
        try {
            const res = await window.electronAPI.migrateInstance(instance.name, {
                version: config.version,
                loader: config.loader,
                removeUnresolvedIds
            });
            if (res.success) {
                if (onSave) {
                    onSave({
                        ...instance,
                        ...config,
                        status: 'installing'
                    });
                }
                addNotification('Migration started in background', 'success');
                setShowMigrationReview(false);
                onClose();
            } else {
                setError("Migration failed: " + res.error);
                setLoading(false);
            }
        } catch (e) {
            setError("Migration error: " + e.message);
            setLoading(false);
        }
    };

    const handleMigrate = async () => {
        setLoading(true);
        setError(null);
        try {
            const preview = await window.electronAPI.previewInstanceMigration(instance.name, {
                version: config.version,
                loader: config.loader
            });

            if (!preview?.success) {
                setError("Migration preview failed: " + (preview?.error || 'Unknown error'));
                setLoading(false);
                return;
            }

            const unresolvedItems = Array.isArray(preview.unresolved) ? preview.unresolved : [];
            if (unresolvedItems.length === 0) {
                await startMigrationWithSelection([]);
                return;
            }

            const defaultSelection: Record<string, boolean> = {};
            unresolvedItems.forEach((item) => {
                defaultSelection[item.id] = false;
            });

            setMigrationPreview(preview);
            setMigrationSelection(defaultSelection);
            setShowMigrationReview(true);
            setLoading(false);
        } catch (e) {
            setError("Migration preview error: " + e.message);
            setLoading(false);
        }
    };

    const toggleMigrationSelection = (id: string) => {
        setMigrationSelection((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    const setAllMigrationSelections = (value: boolean) => {
        const unresolvedItems = Array.isArray(migrationPreview?.unresolved) ? migrationPreview.unresolved : [];
        const nextSelection: Record<string, boolean> = {};
        unresolvedItems.forEach((item) => {
            nextSelection[item.id] = value;
        });
        setMigrationSelection(nextSelection);
    };

    const confirmMigrationAfterReview = async () => {
        const removeUnresolvedIds = Object.keys(migrationSelection).filter((id) => migrationSelection[id]);
        await startMigrationWithSelection(removeUnresolvedIds);
    };

    const handleDelete = async () => {
        setLoading(true);
        try {
            await window.electronAPI.deleteInstance(instance.name);
            addNotification(t('skins.delete_success'), 'success');
            onClose();
            if (onDelete) onDelete(instance.name);
        } catch (e) {
            setError("Failed to delete: " + e.message);
            setLoading(false);
        }
    };

    const handleReinstall = async (type, options) => {
        setShowReinstall(false);
        setLoading(true);
        try {
            const res = await window.electronAPI.reinstallInstance(instance.name, type, options);
            if (res.success) {
                addNotification('Reinstall started', 'success');
                onClose();
            } else {
                setError("Reinstall failed: " + res.error);
                setLoading(false);
            }
        } catch (e) {
            setError("Reinstall error: " + e.message);
            setLoading(false);
        }
    };

    const handleChange = (field, value) => {
        setConfig(prev => ({ ...prev, [field]: value }));
    };

    return (
        <>
            <div className={`fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-8 backdrop-blur-sm ${animationsEnabled ? 'animate-in fade-in duration-200' : ''}`} onClick={onClose}>
                <div ref={modalRef} className={`bg-popover w-full max-w-4xl h-[600px] rounded-xl border border-border flex overflow-hidden shadow-2xl ${animationsEnabled ? 'animate-in zoom-in-95 slide-in-from-bottom-3 duration-300' : ''}`} onClick={(e) => e.stopPropagation()}>

                    { }
                    <div className="w-64 bg-card border-r border-border p-4 flex flex-col gap-2">
                        <div className="text-xl font-bold mb-4 px-2 truncate" title={instance.name}>{instance.name}</div>

                        <SettingsTab label={t('instance_settings.tabs.general')} id="general" active={activeTab} onClick={setActiveTab} icon="info" />
                        {!isClientInstance && <SettingsTab label={t('instance_settings.tabs.installation')} id="installation" active={activeTab} onClick={setActiveTab} icon="build" />}
                        <SettingsTab label={t('instance_settings.tabs.window')} id="window" active={activeTab} onClick={setActiveTab} icon="desktop_windows" />
                        <SettingsTab label={t('instance_settings.tabs.java')} id="java" active={activeTab} onClick={setActiveTab} icon="memory" />
                        <SettingsTab label={t('instance_settings.tabs.hooks')} id="hooks" active={activeTab} onClick={setActiveTab} icon="code" />

                        <div className="my-2 border-t border-border"></div>
                        <SettingsTab label={t('instance_settings.tabs.danger')} id="danger" active={activeTab} onClick={setActiveTab} icon="warning" isDanger />

                        <div className="mt-auto">
                            <button onClick={onClose} className="w-full text-left px-4 py-2 rounded hover:bg-accent text-muted-foreground">{t('common.cancel')}</button>
                        </div>
                    </div>

                    { }
                    <div className="flex-1 p-8 overflow-y-auto bg-background">
                        <div className="max-w-2xl">
                            <h2 className={`text-2xl font-bold mb-6 ${activeTab === 'danger' ? 'text-red-500' : ''}`}>
                                {activeTab === 'general' && t('instance_settings.general.title')}
                                {activeTab === 'installation' && t('instance_settings.installation.title')}
                                {activeTab === 'window' && t('instance_settings.window.title')}
                                {activeTab === 'java' && t('instance_settings.java.title')}
                                {activeTab === 'hooks' && t('instance_settings.hooks.title')}
                                {activeTab === 'danger' && t('instance_settings.danger.title')}
                            </h2>

                            {error && (
                                <div className="mb-4 p-4 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                                    ❌ {error}
                                </div>
                            )}

                            {activeTab === 'general' && (
                                <div className="space-y-6">
                                    <div className="flex flex-col items-center gap-4 mb-8">
                                        <div
                                            className="w-24 h-24 bg-card rounded-xl border-2 border-dashed border-border flex items-center justify-center overflow-hidden relative group cursor-pointer hover:border-primary/50 transition-colors shadow-inner"
                                            onClick={() => document.getElementById('instance-icon-upload').click()}
                                        >
                                            {config.icon && (config.icon.startsWith('data:') || config.icon.startsWith('app-media://')) ? (
                                                <img src={config.icon} alt="Icon" className="w-full h-full object-cover" />
                                            ) : (
                                                <svg className="w-10 h-10 text-muted-foreground" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                                            )}
                                            <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                            </div>
                                            <input
                                                id="instance-icon-upload"
                                                type="file"
                                                onChange={(e) => {
                                                    const file = e.target.files[0];
                                                    if (file) {
                                                        const reader = new FileReader();
                                                        reader.onloadend = () => {
                                                            handleChange('icon', reader.result);
                                                        };
                                                        reader.readAsDataURL(file);
                                                    }
                                                }}
                                                accept="image/*"
                                                className="hidden"
                                            />
                                        </div>
                                        <span className="text-[10px] text-muted-foreground font-bold uppercase tracking-widest">{t('instance_settings.general.icon_label')}</span>
                                    </div>

                                    {!isClientInstance && <div className="space-y-2">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.general.name_label')}</label>
                                        <input
                                            type="text"
                                            value={config.name || ''}
                                            onChange={(e) => handleChange('name', e.target.value)}
                                            className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors"
                                        />
                                        <p className="text-xs text-muted-foreground">{t('instance_settings.general.rename_note')}</p>
                                        {isInstanceBusy && (
                                            <p className="text-xs text-amber-400">{t('instance_settings.busy_hint', 'While the instance is starting/running, save and rename are disabled.')}</p>
                                        )}
                                    </div>}
                                </div>
                            )}

                            {activeTab === 'installation' && (
                                <div className="space-y-6">
                                    <div className="p-4 bg-primary/10 border border-primary/30 rounded-lg text-primary text-sm flex items-start gap-3">
                                        <svg className="w-5 h-5 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                        <div className="space-y-1">
                                            <p className="font-bold">{t('instance_settings.installation.migration_title')}</p>
                                            <p className="text-xs opacity-80">{t('instance_settings.installation.migration_desc')}</p>
                                        </div>
                                    </div>

                                    <div className="pb-4 border-b border-border">
                                        <ToggleBox
                                            checked={showSnapshots}
                                            onChange={setShowSnapshots}
                                            label={t('instance_settings.installation.show_snapshots')}
                                            description={t('instance_settings.installation.show_snapshots_desc')}
                                        />
                                    </div>

                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">{t('instance_settings.installation.game_version')}</label>
                                            {loadingVersions ? (
                                                <div className="p-3 text-muted-foreground bg-card border border-border rounded">{t('common.loading')}</div>
                                            ) : (
                                                <Dropdown
                                                    options={availableVersions.map(v => ({ value: v.id, label: v.id }))}
                                                    value={config.version}
                                                    onChange={(v) => handleChange('version', v)}
                                                />
                                            )}
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-muted-foreground uppercase tracking-wider">{t('instance_settings.installation.mod_loader')}</label>
                                            <Dropdown
                                                options={[
                                                    { value: 'Vanilla', label: 'Vanilla' },
                                                    { value: 'Fabric', label: 'Fabric' },
                                                    { value: 'Forge', label: 'Forge' },
                                                    { value: 'NeoForge', label: 'NeoForge' },
                                                    { value: 'Quilt', label: 'Quilt' }
                                                ]}
                                                value={config.loader || 'Vanilla'}
                                                onChange={(l) => handleChange('loader', l)}
                                            />
                                        </div>
                                    </div>

                                    {(config.version !== instance.version || config.loader !== instance.loader) && (
                                        <div className="pt-4 border-t border-border">
                                            <button
                                                onClick={handleMigrate}
                                                disabled={loading || isInstanceBusy}
                                                className="w-full bg-primary hover:bg-primary-hover text-black font-bold py-3 rounded-lg shadow-md flex items-center justify-center gap-2 transition-all"
                                            >
                                                {loading ? <div className="w-5 h-5 border-2 border-black/30 border-t-black rounded-full animate-spin"></div> : (
                                                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                                                )}
                                                {t('instance_settings.installation.migrate_btn')}
                                            </button>
                                            <p className="text-[10px] text-muted-foreground mt-2 text-center uppercase tracking-tighter">{t('instance_settings.installation.migrate_note')}</p>
                                        </div>
                                    )}
                                </div>
                            )}

                            {activeTab === 'window' && (
                                <div className="space-y-6">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.window.width')}</label>
                                            <input
                                                type="number"
                                                value={config.resolutionWidth || 854}
                                                onChange={(e) => handleChange('resolutionWidth', parseInt(e.target.value))}
                                                className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.window.height')}</label>
                                            <input
                                                type="number"
                                                value={config.resolutionHeight || 480}
                                                onChange={(e) => handleChange('resolutionHeight', parseInt(e.target.value))}
                                                className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'java' && (
                                <div className="space-y-6">
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.java.runtime_label', 'Java version for this instance')}</label>
                                        <div className="grid gap-2">
                                            {[{ name: t('instance_settings.java.runtime_default', 'Default (global setting / automatic)'), path: '', type: 'default' }, ...javaRuntimes].map((runtime) => {
                                                const selected = (config.javaPath || '') === runtime.path;
                                                return (
                                                    <button
                                                        key={runtime.path || 'default'}
                                                        type="button"
                                                        onClick={() => handleChange('javaPath', runtime.path)}
                                                        className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${selected ? 'border-primary bg-primary/10' : 'border-border bg-card hover:border-primary/50'}`}
                                                    >
                                                        <div className="min-w-0">
                                                            <div className="truncate text-sm font-semibold text-foreground">{runtime.name}</div>
                                                            {runtime.path && <div className="truncate text-[11px] text-muted-foreground">{runtime.path}</div>}
                                                        </div>
                                                        {runtime.type !== 'default' && (
                                                            <span className="shrink-0 rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                                                                {runtime.type === 'system'
                                                                    ? t('instance_settings.java.runtime_system', 'System')
                                                                    : t('instance_settings.java.runtime_lux', 'Lux')}
                                                            </span>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    <div className="space-y-2">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.java.path_label')}</label>
                                        <div className="flex gap-2">
                                            <input
                                                type="text"
                                                value={config.javaPath || ''}
                                                onChange={(e) => handleChange('javaPath', e.target.value)}
                                                placeholder={t('instance_settings.java.path_placeholder')}
                                                className="flex-1 bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors placeholder:text-muted-foreground"
                                            />
                                        </div>
                                    </div>

                                    <div className="space-y-4">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.java.memory_label')}</label>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div>
                                                <label className="text-xs text-muted-foreground mb-1 block">{t('instance_settings.java.min_memory')}</label>
                                                <input
                                                    type="number"
                                                    value={config.minMemory || 1024}
                                                    onChange={(e) => handleChange('minMemory', parseInt(e.target.value))}
                                                    className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-xs text-muted-foreground mb-1 block">{t('instance_settings.java.max_memory')}</label>
                                                <input
                                                    type="number"
                                                    value={config.maxMemory || 4096}
                                                    onChange={(e) => handleChange('maxMemory', parseInt(e.target.value))}
                                                    className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    <div className="space-y-2 mt-4">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.java.profile_label')}</label>
                                        <div className="relative">
                                            <select
                                                value={config.javaProfile || 'default'}
                                                onChange={(e) => handleChange('javaProfile', e.target.value)}
                                                className="w-full bg-card border border-border rounded p-3 text-sm focus:border-primary outline-none appearance-none cursor-pointer hover:bg-accent transition-colors"
                                            >
                                                <option value="default">{t('instance_settings.java.profile_inherit', 'Use global setting')}</option>
                                                {JAVA_PROFILE_OPTIONS.map((option) => (
                                                    <option key={option.id} value={option.id}>{option.label}</option>
                                                ))}
                                            </select>
                                            <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-muted-foreground">
                                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                </svg>
                                            </div>
                                        </div>
                                        <p className="text-[10px] text-muted-foreground italic px-1">
                                            {t('instance_settings.java.profile_desc')}
                                        </p>
                                    </div>

                                    <div className="space-y-2 mt-4">
                                        <div className="flex items-center justify-between gap-2">
                                            <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.java.args_label', 'Custom Java arguments')}</label>
                                            {config.javaProfile && config.javaProfile !== 'default' && (
                                                <button
                                                    type="button"
                                                    onClick={copyProfileIntoArgs}
                                                    className="text-xs text-primary hover:underline"
                                                >
                                                    {t('instance_settings.java.args_edit_template', 'Edit template as text')}
                                                </button>
                                            )}
                                        </div>
                                        <textarea
                                            value={config.javaArgs || ''}
                                            onChange={(e) => handleChange('javaArgs', e.target.value)}
                                            placeholder="-XX:+UseG1GC -Dfile.encoding=UTF-8"
                                            rows={4}
                                            spellCheck={false}
                                            className="w-full bg-card border border-border rounded p-3 font-mono text-xs focus:border-primary outline-none transition-colors placeholder:text-muted-foreground resize-y"
                                        />
                                        {findIgnoredJvmArgs(config.javaArgs || '').length > 0 && (
                                            <p className="text-xs text-amber-500 px-1">
                                                {t('instance_settings.java.args_ignored', 'Ignored at launch, Java would take it as the main class and not start: {{args}}', { args: findIgnoredJvmArgs(config.javaArgs || '').join(' ') })}
                                            </p>
                                        )}
                                        <p className="text-[10px] text-muted-foreground italic px-1">
                                            {t('instance_settings.java.args_desc', 'Added at launch after the template, separated by spaces or new lines. Your arguments win on conflicts, -Xmx here overrides the memory fields. Use quotes for values with spaces.')}
                                        </p>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'hooks' && (
                                <div className="space-y-6">
                                    <p className="text-sm text-muted-foreground mb-4">
                                        {t('instance_settings.hooks.desc')}
                                    </p>
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.hooks.pre_launch')}</label>
                                        <input
                                            type="text"
                                            value={config.preLaunchHook || ''}
                                            onChange={(e) => handleChange('preLaunchHook', e.target.value)}
                                            placeholder={t('instance_settings.hooks.placeholder')}
                                            className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors placeholder:text-muted-foreground"
                                        />
                                        <p className="text-xs text-muted-foreground">{t('instance_settings.hooks.pre_launch_desc')}</p>
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-sm font-bold text-muted-foreground">{t('instance_settings.hooks.post_exit')}</label>
                                        <input
                                            type="text"
                                            value={config.postExitHook || ''}
                                            onChange={(e) => handleChange('postExitHook', e.target.value)}
                                            placeholder={t('instance_settings.hooks.placeholder')}
                                            className="w-full bg-card border border-border rounded p-3 focus:border-primary outline-none transition-colors placeholder:text-muted-foreground"
                                        />
                                        <p className="text-xs text-muted-foreground">{t('instance_settings.hooks.post_exit_desc')}</p>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'danger' && (
                                <div className="space-y-6">
                                    <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl">
                                        <h3 className="font-bold text-red-400 mb-2">{t('instance_settings.danger.reinstall_title')}</h3>
                                        <p className="text-sm text-muted-foreground mb-4">
                                            {t('instance_settings.danger.reinstall_desc')}
                                        </p>
                                        <button
                                            onClick={() => setShowReinstall(true)}
                                            className="px-4 py-2 bg-red-500/20 text-red-400 border border-red-500/50 rounded hover:bg-red-700 hover:text-white transition-all font-bold text-sm"
                                        >
                                            {t('instance_settings.danger.reinstall_btn')}
                                        </button>
                                    </div>

                                    <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-xl">
                                        <h3 className="font-bold text-red-500 mb-2">{t('instance_settings.danger.delete_title')}</h3>
                                        <p className="text-sm text-muted-foreground mb-4">
                                            {t('instance_settings.danger.delete_desc')}
                                        </p>
                                        <button
                                            onClick={() => setShowDeleteConfirm(true)}
                                            className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700 transition-all font-bold text-sm shadow-lg"
                                        >
                                            {t('instance_settings.danger.delete_btn')}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {activeTab !== 'danger' && (
                                <div className="mt-8 pt-6 border-t border-border flex justify-end gap-3">
                                    <button onClick={onClose} className="px-6 py-2 rounded text-foreground hover:text-accent-foreground hover:bg-accent transition-colors">{t('common.cancel')}</button>
                                    <button
                                        onClick={handleSave}
                                        disabled={loading || isInstanceBusy}
                                        className="px-6 py-2 rounded bg-primary text-black font-bold hover:brightness-110 transition-all disabled:opacity-50"
                                    >
                                        {loading ? t('instance_settings.saving') : t('instance_settings.save_btn')}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {showReinstall && (
                <ReinstallModal
                    instance={instance}
                    onClose={() => setShowReinstall(false)}
                    onConfirm={handleReinstall}
                />
            )}

            {showDeleteConfirm && (
                <ConfirmationModal
                    title={t('instance_settings.danger.delete_modal_title')}
                    message={t('instance_settings.danger.delete_modal_msg', { name: instance.name })}
                    onConfirm={handleDelete}
                    onCancel={() => setShowDeleteConfirm(false)}
                    confirmLabel={t('instance_settings.danger.delete_forever_btn')}
                    isDanger
                />
            )}

            {showMigrationReview && (
                <div
                    className="fixed inset-0 bg-black/80 z-[60] flex items-center justify-center p-6 backdrop-blur-sm"
                    onClick={() => setShowMigrationReview(false)}
                >
                    <div
                        className="bg-popover w-full max-w-3xl rounded-xl border border-border shadow-2xl overflow-hidden"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="p-5 border-b border-border">
                            <h3 className="text-xl font-bold">{t('instance_settings.installation.migration_review_title', 'Migration review')}</h3>
                            <p className="text-sm text-muted-foreground mt-1">
                                {t('instance_settings.installation.migration_review_desc', 'No compatible update was found for some items. Choose which ones should be deleted before migration continues.')}
                            </p>
                        </div>

                        <div className="p-5 space-y-4 max-h-[55vh] overflow-y-auto">
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onClick={() => setAllMigrationSelections(false)}
                                    className="px-3 py-1.5 text-sm rounded border border-border hover:bg-accent"
                                >
                                    {t('instance_settings.installation.keep_all', 'Keep all')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setAllMigrationSelections(true)}
                                    className="px-3 py-1.5 text-sm rounded border border-red-500/40 text-red-400 hover:bg-red-500/10"
                                >
                                    {t('instance_settings.installation.delete_all', 'Delete all')}
                                </button>
                            </div>

                            <div className="space-y-2">
                                {(migrationPreview?.unresolved || []).map((item) => {
                                    const shouldDelete = Boolean(migrationSelection[item.id]);
                                    return (
                                        <label key={item.id} className="flex items-start gap-3 p-3 rounded border border-border hover:bg-accent/40 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={shouldDelete}
                                                onChange={() => toggleMigrationSelection(item.id)}
                                                className="mt-1"
                                            />
                                            <div className="min-w-0">
                                                <div className="font-semibold truncate">{item.title || item.name}</div>
                                                <div className="text-xs text-muted-foreground uppercase tracking-wide mt-1">
                                                    {item.projectType} • {item.name}
                                                </div>
                                            </div>
                                        </label>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="p-5 border-t border-border flex justify-end gap-3">
                            <button
                                onClick={() => setShowMigrationReview(false)}
                                className="px-4 py-2 rounded hover:bg-accent"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={confirmMigrationAfterReview}
                                disabled={loading}
                                className="px-4 py-2 rounded bg-primary text-black font-bold hover:brightness-110 disabled:opacity-50"
                            >
                                {loading ? t('common.loading', 'Loading...') : t('instance_settings.installation.migrate_btn')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}

function SettingsTab({ label, id, active, onClick, icon, isDanger }: { label: string; id: string; active: string; onClick: (id: string) => void; icon: string; isDanger?: boolean }) {
    return (
        <button
            onClick={() => onClick(id)}
            className={`w-full text-left px-4 py-3 rounded-lg flex items-center gap-3 transition-colors ${active === id
                ? (isDanger ? 'bg-red-500/20 text-red-400' : 'bg-primary/20 text-primary')
                : (isDanger ? 'text-red-900/60 hover:text-red-400 hover:bg-red-500/10' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')
                }`}
        >
            <span className="font-bold">{label}</span>
        </button>
    );
}

export default InstanceSettingsModal;
