import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useNotification } from './NotificationContext';
import i18n from '../i18n';
const generateId = () => Math.random().toString(36).substr(2, 9);

export const ExtensionContext = createContext<any>(null);

// Ids the launcher should switch off on the next start, because the whole
// window crashed while they were loaded (see the app's top-level ErrorBoundary).
export const EXTENSION_CRASH_KEY = 'lux.extensions.disableOnStart';

// Code of loaded extensions carries this sourceURL, so a stack trace names the extension.
const EXTENSION_SOURCE_PREFIX = 'lux-extension://';

let activeExtensionIds: () => string[] = () => [];

// Called by the top-level ErrorBoundary when the whole window crashed. If the stack
// points at one extension, only that one is switched off on the next start;
// otherwise every extension that was loaded is (one of them is the likely cause,
// and a launcher that crashes on every start is worse than a few disabled extensions).
export const rememberExtensionCrash = (error: any, componentStack?: string) => {
    try {
        const active = activeExtensionIds();
        if (active.length === 0) return [];
        const text = `${error && error.stack ? error.stack : ''}\n${componentStack || ''}`;
        const named = active.filter((id) => text.includes(`${EXTENSION_SOURCE_PREFIX}${id}/`));
        const culprits = named.length > 0 ? named : active;
        localStorage.setItem(EXTENSION_CRASH_KEY, JSON.stringify(culprits));
        return culprits;
    } catch (_) {
        return [];
    }
};
const EXTENSIONS_ENABLED = true;
const HEADER_SEARCH_POSITIONS = ['center', 'left', 'right', 'hidden'];
const DEFAULT_HEADER_LAYOUT = { search: 'center' };

export const useExtensions = () => useContext(ExtensionContext);

export const ExtensionProvider = ({ children }: { children: React.ReactNode }) => {
    const [installedExtensions, setInstalledExtensions] = useState([]);
    const [activeExtensions, setActiveExtensions] = useState<Record<string, any>>({});
    const activeRef = useRef<Record<string, any>>({});
    activeExtensionIds = () => Object.keys(activeRef.current);
    const installedRef = useRef<any[]>([]);
    installedRef.current = installedExtensions;
    const crashedRef = useRef<Set<string>>(new Set());
    const [headerLayoutStack, setHeaderLayoutStack] = useState<{ extensionId: string; search: string }[]>([]);
    const [views, setViews] = useState<Record<string, any[]>>({});
    const [hooks, setHooks] = useState<Record<string, any[]>>({});
    const [injectedStyles, setInjectedStyles] = useState<Record<string, HTMLStyleElement>>({});
    const [registeredTabs, setRegisteredTabs] = useState<any[]>([]);
    const [settingsSections, setSettingsSections] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const { addNotification } = useNotification();
    const createExtensionApi = (extensionId, localPath) => {
        const api = {
            ui: {
                // Zu den 'header.*'-Slots: die obere Leiste ist der Griff, mit dem das
                // Fenster verschoben wird. Der Slot selbst ist deshalb von der Ziehflaeche
                // ausgenommen, damit Klicks im Widget ankommen -- der Rest der Leiste
                // bleibt ziehbar. Ein Widget, das eine breite, rein dekorative Flaeche
                // mitbringt, kann sie mit `data-drag` wieder dem Fenster ueberlassen;
                // umgekehrt meldet `data-no-drag` einzelne Elemente ab.
                registerView: (slotName, component, options: { width?: number } = {}) => {
                    const width = Number(options.width);
                    setViews(prev => {
                        const slotViews = prev[slotName] || [];

                        const filteredViews = slotViews.filter(v => v.extensionId !== extensionId);
                        return {
                            ...prev,
                            [slotName]: [...filteredViews, {
                                id: generateId(),
                                extensionId,
                                component,
                                api,
                                width: Number.isFinite(width) && width > 0 ? width : null
                            }]
                        };
                    });
                },
                setHeaderLayout: (layout: { search?: string } = {}) => {
                    const search = layout.search;
                    if (!HEADER_SEARCH_POSITIONS.includes(search)) {
                        console.warn(`[Extension:${extensionId}] Ignoring unknown header layout:`, layout);
                        return;
                    }
                    setHeaderLayoutStack(prev => [
                        ...prev.filter(entry => entry.extensionId !== extensionId),
                        { extensionId, search }
                    ]);
                },
                toast: (message, type = 'info') => {
                    console.log(`[Extension:${extensionId}] Toast: ${message} (${type})`);
                    if (addNotification) {
                        addNotification(`[${extensionId}] ${message}`, type);
                    }
                },
                injectStyle: (css: string) => {
                    const styleId = `ext-style-${extensionId}`;
                    let styleEl = document.getElementById(styleId) as HTMLStyleElement;
                    if (!styleEl) {
                        styleEl = document.createElement('style');
                        styleEl.id = styleId;
                        document.head.appendChild(styleEl);
                    }
                    styleEl.textContent = css;
                    setInjectedStyles(prev => ({ ...prev, [extensionId]: styleEl }));
                }
            },

            settings: {
                register: (config: {
                    id?: string;
                    label?: string;
                    component: any;
                }) => {
                    if (!config || !config.component) {
                        console.warn(`[Extension:${extensionId}] settings.register needs a component`);
                        return null;
                    }

                    const sectionId = `${extensionId}:${config.id || 'default'}`;
                    setSettingsSections(prev => {
                        const filtered = prev.filter(section => section.sectionId !== sectionId);
                        return [...filtered, {
                            sectionId,
                            extensionId,
                            label: config.label || null,
                            component: config.component,
                            api
                        }];
                    });
                    return sectionId;
                }
            },

            hooks: {
                register: (point: string, handler: Function) => {
                    setHooks(prev => {
                        const pointHooks = prev[point] || [];
                        return {
                            ...prev,
                            [point]: [...pointHooks, { extensionId, handler }]
                        };
                    });
                },
                run: async (point: string, data: any) => {
                    const pointHooks = hooks[point] || [];
                    let currentData = data;
                    for (const hook of pointHooks) {
                        try {
                            const result = await hook.handler(currentData);
                            if (result !== undefined) currentData = result;
                        } catch (e) {
                            console.error(`[Extension:${hook.extensionId}] Hook error in ${point}:`, e);
                        }
                    }
                    return currentData;
                }
            },

            ipc: {
                invoke: (channel, ...args) => {
                    const coreMethod = channel.replace(/:/g, '_');
                    if (window.electronAPI[channel]) return window.electronAPI[channel](...args);
                    return window.electronAPI.invokeExtension(extensionId, channel, ...args);
                },
                on: (channel, callback) => {
                    return window.electronAPI.onExtensionMessage(extensionId, channel, callback);
                }
            },

            launcher: {
                getActiveProcesses: () => window.electronAPI.getActiveProcesses(),
                getProcessStats: (pid) => window.electronAPI.getProcessStats(pid),
            },

            storage: {
                get: (key) => {
                    try {
                        const data = localStorage.getItem(`ext:${extensionId}:${key}`);
                        return data ? JSON.parse(data) : null;
                    } catch (e) { return null; }
                },
                set: (key, value) => {
                    localStorage.setItem(`ext:${extensionId}:${key}`, JSON.stringify(value));
                }
            },

            navigation: {
                navigate: (view: string) => {
                    window.dispatchEvent(new CustomEvent('lux:navigate', { detail: { view } }));
                },
                registerTab: (config: {
                    id?: string;
                    label: string;
                    icon?: any;
                    modes?: string[];
                    component?: any;
                }) => {
                    const tabId = `plugin-tab:${extensionId}:${config.id || generateId()}`;
                    setRegisteredTabs(prev => {
                        const filtered = prev.filter(t => t.tabId !== tabId);
                        return [...filtered, { ...config, tabId, extensionId }];
                    });
                    if (config.component) {
                        setViews(prev => ({
                            ...prev,
                            [tabId]: [{ id: generateId(), extensionId, component: config.component, api }]
                        }));
                    }
                    return tabId;
                }
            },

            meta: { id: extensionId, localPath: localPath }
        };
        return api;
    };
    const unloadExtension = async (extensionId) => {
        const active = activeRef.current[extensionId];
        if (!active) return;

        delete activeRef.current[extensionId];
        setHeaderLayoutStack(prev => prev.filter(entry => entry.extensionId !== extensionId));

        console.log(`[Extension] Unloading ${extensionId}...`);
        if (active.exports && typeof active.exports.deactivate === 'function') {
            try {
                await active.exports.deactivate();
            } catch (e) {
                console.error(`[Extension] Error during deactivate for ${extensionId}:`, e);
            }
        }

        // Remove style
        const styleEl = injectedStyles[extensionId];
        if (styleEl) {
            styleEl.remove();
            setInjectedStyles(prev => {
                const next = { ...prev };
                delete next[extensionId];
                return next;
            });
        }

        setViews(prev => {
            const next: Record<string, any[]> = {};
            for (const [slot, items] of Object.entries(prev)) {
                next[slot] = items.filter(item => item.extensionId !== extensionId);
            }
            return next;
        });

        setHooks(prev => {
            const next: Record<string, any[]> = {};
            for (const [point, items] of Object.entries(prev)) {
                next[point] = items.filter(item => item.extensionId !== extensionId);
            }
            return next;
        });
        setRegisteredTabs(prev => prev.filter(t => t.extensionId !== extensionId));
        setSettingsSections(prev => prev.filter(s => s.extensionId !== extensionId));
        setActiveExtensions(prev => {
            const next = { ...prev };
            delete next[extensionId];
            return next;
        });
        console.log(`[Extension] ${extensionId} unloaded.`);
    };
    const loadExtension = async (ext) => {
        if (activeRef.current[ext.id]) return;
        // Crashed this session: stays off until the user turns it back on.
        if (crashedRef.current.has(ext.id)) return;

        try {
            console.log(`[Extension] Loading ${ext.id}...`);
            const entryPath = ext.localPath + '/' + (ext.main || 'index.js');
            const importUrl = `app-media:///${entryPath}`;
            const response = await fetch(importUrl);
            if (!response.ok) throw new Error(`Failed to fetch ${entryPath}`);
            const code = await response.text();
            const customRequire = (moduleName) => {
                if (moduleName === 'react') return window.React;
                if (moduleName === 'react-dom') return window.ReactDOM;
                if (moduleName === 'react-dom/client') return window.ReactDOM;

                throw new Error(`Cannot find module '${moduleName}'`);
            };

            const exports: any = {};
            const module: any = { exports };
            const api = createExtensionApi(ext.id, ext.localPath);

            window.Lux_API = api;
            const wrapper = new Function('require', 'exports', 'module', 'React', 'api', `${code}\n//# sourceURL=${EXTENSION_SOURCE_PREFIX}${ext.id}/${ext.main || 'index.js'}`);
            wrapper(customRequire, exports, module, window.React, api);
            const ExportedModule = module.exports;
            activeRef.current[ext.id] = {
                exports: ExportedModule,
                api: api,
                version: ext.version ?? null
            };
            setActiveExtensions(prev => ({
                ...prev,
                [ext.id]: activeRef.current[ext.id]
            }));
            if (typeof ExportedModule.activate === 'function') {
                await ExportedModule.activate(api);
                console.log(`[Extension] Activated ${ext.id}`);
            } else if (typeof ExportedModule.register === 'function') {

                ExportedModule.register(api);
                console.log(`[Extension] Registered ${ext.id} (Legacy)`);
            } else if (ExportedModule.default) {
                console.warn(`[Extension] ${ext.id} has no activate/register hook. Default export ignored.`);
            }

        } catch (err) {
            console.error(`[Extension] Failed to load ${ext.id}:`, err);
            await reportExtensionCrash(ext.id, err);
        }
    };

    const extensionName = (id) => {
        const ext = installedRef.current.find((e) => e.id === id);
        return (ext && ext.name) || id;
    };

    // Switch an extension off for good (until the user turns it back on) and
    // tell the user, instead of letting it take the launcher down.
    const disableExtension = async (id) => {
        await unloadExtension(id);
        try {
            await window.electronAPI.toggleExtension(id, false);
        } catch (e) {
            console.error(`[Extension] Could not disable ${id}:`, e);
        }
        setInstalledExtensions(prev => prev.map(e => e.id === id ? { ...e, enabled: false } : e));
    };

    const reportExtensionCrash = async (id, error) => {
        if (!id || crashedRef.current.has(id)) return;
        crashedRef.current.add(id);
        console.error(`[Extension] ${id} crashed and is being disabled:`, error);
        await disableExtension(id);
        const message = i18n.t('extensions.crashed_disabled', {
            name: extensionName(id),
            defaultValue: 'Extension "{{name}}" crashed and was disabled.'
        });
        if (addNotification) addNotification(message, 'error', 8000);
    };
    const toggleExtension = async (id, enabled) => {
        try {
            console.log(`[ExtensionContext] Toggling ${id} to ${enabled}`);
            const ext = installedExtensions.find(e => e.id === id);
            if (!ext) {
                console.error(`Extension ${id} not found`);
                return;
            }
            const result = await window.electronAPI.toggleExtension(id, enabled);
            if (!result.success) {
                console.error(`Failed to toggle extension in backend: ${result.error}`);
                if (enabled && addNotification) {
                    addNotification(i18n.t('extensions.crashed_disabled', {
                        name: ext.name || id,
                        defaultValue: 'Extension "{{name}}" crashed and was disabled.'
                    }), 'error', 8000);
                }
                return;
            }
            setInstalledExtensions(prev => prev.map(e =>
                e.id === id ? { ...e, enabled } : e
            ));
            if (enabled) {
                crashedRef.current.delete(id);
                await loadExtension({ ...ext, enabled: true });
            } else {
                await unloadExtension(id);
            }
        } catch (e) {
            console.error("Failed to toggle extension:", e);
        }
    };

    const refreshExtensions = async (options: { reload?: string[] } = {}) => {
        if (!EXTENSIONS_ENABLED) {
            setLoading(false);
            return;
        }
        if (!window.electronAPI) return;

        const forced = new Set(options.reload || []);

        try {
            const result = await window.electronAPI.getExtensions();
            if (result.success) {
                let crashed: string[] = [];
                try {
                    crashed = JSON.parse(localStorage.getItem(EXTENSION_CRASH_KEY) || '[]');
                    localStorage.removeItem(EXTENSION_CRASH_KEY);
                } catch (_) { }
                // Also blocks a second, overlapping refresh from loading them again.
                if (Array.isArray(crashed)) crashed.forEach((id) => crashedRef.current.add(id));
                if (Array.isArray(crashed) && crashed.length > 0) {
                    const names = [];
                    for (const ext of result.extensions) {
                        if (!crashed.includes(ext.id) || !ext.enabled) continue;
                        try { await window.electronAPI.toggleExtension(ext.id, false); } catch (_) { }
                        ext.enabled = false;
                        names.push(ext.name || ext.id);
                    }
                    if (names.length > 0 && addNotification) {
                        addNotification(i18n.t('extensions.crash_start_disabled', {
                            names: names.join(', '),
                            defaultValue: 'The launcher crashed last time. These extensions were disabled: {{names}}'
                        }), 'error', 10000);
                    }
                }

                for (const ext of result.extensions) {
                    if (!ext.backendError || !addNotification) continue;
                    addNotification(i18n.t('extensions.crashed_disabled', {
                        name: ext.name || ext.id,
                        defaultValue: 'Extension "{{name}}" crashed and was disabled.'
                    }), 'error', 8000);
                }

                setInstalledExtensions(result.extensions);
                installedRef.current = result.extensions;

                const known = new Set(result.extensions.map((ext) => ext.id));
                for (const id of Object.keys(activeRef.current)) {
                    if (!known.has(id)) await unloadExtension(id);
                }

                for (const ext of result.extensions) {
                    const active = activeRef.current[ext.id];

                    if (!ext.enabled) {
                        if (active) await unloadExtension(ext.id);
                        continue;
                    }

                    if (!active) {
                        await loadExtension(ext);
                        continue;
                    }

                    const changed = forced.has(ext.id) || active.version !== (ext.version ?? null);
                    if (changed) {
                        await unloadExtension(ext.id);
                        await loadExtension(ext);
                    }
                }
            }
        } catch (e) {
            console.error("Failed to refresh extensions:", e);
        }
        setLoading(false);
    };

    useEffect(() => {
        refreshExtensions();

        const handleMarketplaceInstall = (event) => {
            const id = event && event.detail ? event.detail.id : null;
            refreshExtensions(id ? { reload: [id] } : {});
        };
        window.addEventListener('luxclient:extension-installed', handleMarketplaceInstall);

        if (window.electronAPI && window.electronAPI.onExtensionFile) {
            const cleanup = window.electronAPI.onExtensionFile(async (filePath) => {
                const confirm = window.confirm(`Do you want to install this extension?\n\n${filePath}`);
                if (confirm) {
                    try {
                        const result = await window.electronAPI.installExtension(filePath);
                        if (result.success) {
                            alert(`Extension installed!`);
                            refreshExtensions();
                        } else {
                            alert(`Failed to install: ${result.error}`);
                        }
                    } catch (e: any) {
                        alert(`Error: ${e.message}`);
                    }
                }
            });
            return () => {
                cleanup();
                window.removeEventListener('luxclient:extension-installed', handleMarketplaceInstall);
            };
        }

        return () => {
            window.removeEventListener('luxclient:extension-installed', handleMarketplaceInstall);
        };
    }, []);

    const getViews = (slotName) => views[slotName] || [];

    const getSlotWidth = (slotName) => (views[slotName] || [])
        .reduce((sum, view) => sum + (Number(view.width) || 0), 0);

    const headerLayout = headerLayoutStack.length > 0
        ? { search: headerLayoutStack[headerLayoutStack.length - 1].search }
        : DEFAULT_HEADER_LAYOUT;

    return (
        <ExtensionContext.Provider value={{
            extensionsEnabled: EXTENSIONS_ENABLED,
            installedExtensions,
            activeExtensions,
            loading,
            registeredTabs,
            settingsSections,
            getViews,
            getSlotWidth,
            headerLayout,
            loadExtension,
            unloadExtension,
            toggleExtension,
            refreshExtensions,
            reportExtensionCrash
        }}>
            {children}
        </ExtensionContext.Provider>
    );
};