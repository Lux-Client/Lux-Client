import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useStoredBoolean } from '../hooks/useStoredBoolean';
import { useTranslation } from 'react-i18next';
import Dropdown from '../components/Dropdown';
import LogFilePicker from '../components/LogFilePicker';
import InstanceSettingsModal from '../components/InstanceSettingsModal';
import ReinstallModal from '../components/ReinstallModal';
import ModpackCodeModal from '../components/ModpackCodeModal';
import { useNotification } from '../context/NotificationContext';
import { Analytics } from '../services/Analytics';
import ToggleBox from '../components/ToggleBox';
import ExtensionSlot from '../components/Extensions/ExtensionSlot';
import BackupManagerModal from '../components/BackupManagerModal';
import CollaborateModal from '../components/cloud/CollaborateModal';
import InstanceFileBrowser from '../components/InstanceFileBrowser';
import type { InstanceFileBrowserHandle } from '../components/InstanceFileBrowser';
import { getSourceTags } from '../utils/sourceTags';
import { parseContentLink, resolveContentLink } from '../utils/contentLinks';
import type { ParsedContentLink } from '../utils/contentLinks';
import ProjectContextMenu from '../components/ProjectContextMenu';
import InstanceCloudPanel from '../components/cloud/InstanceCloudPanel';
import CloudStatusBadge from '../components/cloud/CloudStatusBadge';
import { useLuxAccount } from '../context/LuxAccountContext';
import { useLuxSync } from '../context/LuxSyncContext';
import { ArrowLeft, Lock, Plus } from 'lucide-react';
import { isIncludedClientMod } from '../config/clientDefaults';
import { isPreparedInstance } from '../utils/clientProfiles';
import { installLuxClientMod, isLuxModFileName, isLuxModSupported, modrinthLoaderOf, useLuxModVersions } from '../utils/luxMod';
import LaunchTimeChip from '../components/LaunchTimeChip';
import { useImageAccent, accentStyle } from '../utils/imageAccent';

function RetryableListIcon({ src, className, fallback }) {
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setAttempt(0);
        setFailed(false);
    }, [src]);

    if (!src) return fallback;

    const maxRetries = 3;
    const retryDelayMs = 650;
    const cacheBustedSrc = attempt === 0
        ? src
        : `${src}${src.includes('?') ? '&' : '?'}_retry=${attempt}`;

    return failed ? fallback : (
        <img
            src={cacheBustedSrc}
            alt=""
            className={className}
            onError={() => {
                if (attempt < maxRetries) {
                    window.setTimeout(() => {
                        setAttempt((prev) => prev + 1);
                    }, retryDelayMs);
                    return;
                }
                setFailed(true);
            }}
        />
    );
}

const formatCompactNumber = (value: number) => {
    const num = Number(value) || 0;
    if (num >= 1_000_000_000) return (num / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B';
    if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
    if (num >= 1_000) return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(num);
};

function InstanceDetails({ instance, onBack, runningInstances, onInstanceUpdate, isGuest, openLogs = false, onLogsOpened = undefined, openTab = null, onTabOpened = undefined, accentFromInstance = true, clientProfile = false }) {
    const { t } = useTranslation();
    const isVanilla = !instance.loader || instance.loader.toLowerCase() === 'vanilla';
    const [activeTab, setActiveTab] = useState('content');
    const luxAccount = useLuxAccount();
    const luxSync = useLuxSync();
    const [contentView, setContentView] = useState(isVanilla ? 'resourcepacks' : 'mods');
    const [searchCategory, setSearchCategory] = useState(isVanilla ? 'resourcepack' : 'mod');
    const [mods, setMods] = useState([]);
    // Wer welche Datei in eine gemeinsam bearbeitete Instanz gebracht hat (Pfad -> Konto).
    const [contentAuthors, setContentAuthors] = useState<Record<string, { username: string | null }>>({});
    // Rechte in einer geteilten Instanz, an der dieses Konto nur mitarbeitet (sonst null).
    const [sharePermissions, setSharePermissions] = useState<Record<string, boolean> | null>(null);
    const [resourcePacks, setResourcePacks] = useState([]);
    const [loadingResourcePacks, setLoadingResourcePacks] = useState(false);
    const [shaders, setShaders] = useState([]);
    const [loadingShaders, setLoadingShaders] = useState(false);
    const [installationStatus, setInstallationStatus] = useState({});
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [searching, setSearching] = useState(false);
    const [searchTimeout, setSearchTimeout] = useState(null);
    const [sortMethod, setSortMethod] = useState('relevance');
    const [provider, setProvider] = useState('modrinth');
    const [searchOffset, setSearchOffset] = useState(0);
    const [totalHits, setTotalHits] = useState(0);
    // Results are compact cards in a grid now, so a page holds far more than the old list.
    const limit = 24;
    const [linkNotice, setLinkNotice] = useState<string | null>(null);
    const [showCodeModal, setShowCodeModal] = useState(false);
    const [codeModalMode, setCodeModalMode] = useState('export');
    const [localSearchQuery, setLocalSearchQuery] = useState('');
    const [worlds, setWorlds] = useState([]);
    const [isDragging, setIsDragging] = useState(false);
    const [log, setLog] = useState('');
    const [logFiles, setLogFiles] = useState([]);
    const [selectedLog, setSelectedLog] = useState('latest.log');
    const logRequestRef = useRef(0);
    // latest.log is the live console of the current run. While the instance is not
    // running it stays empty, so the output of an old run no longer looks current;
    // that output is only shown on request (or right after the run ended / crashed)
    // and is then labelled as the last run.
    const [showLastRun, setShowLastRun] = useState(false);
    const keepShownLogRef = useRef(false);
    const [logFilters, setLogFilters] = useState({
        info: true,
        warn: true,
        error: true,
        debug: false
    });
    const [autoScroll, setAutoScroll] = useStoredBoolean('lux:logs:autoScroll', true);
    const [isUploadingLog, setIsUploadingLog] = useState(false);
    const logContainerRef = useRef(null);
    const liveLogBufferRef = useRef('');
    const liveLogFlushTimerRef = useRef<number | null>(null);
    const status = runningInstances[instance.name];
    const isRunning = status === 'running';
    const isLaunching = status === 'launching';
    const isInstalling = status === 'installing';
    const [showSettings, setShowSettings] = useState(false);
    const [settingsTab, setSettingsTab] = useState('general');
    const [showReinstall, setShowReinstall] = useState(false);
    const [selectedProject, setSelectedProject] = useState(null);
    const [projectVersions, setProjectVersions] = useState([]);
    const [loadingVersions, setLoadingVersions] = useState(false);
    const [showMenu, setShowMenu] = useState(false);
    const menuRef = useRef(null);
    const [localPending, setLocalPending] = useState(false);
    const [modToDelete, setModToDelete] = useState(null);
    const [updates, setUpdates] = useState({});
    const [checkingUpdates, setCheckingUpdates] = useState(false);
    const [updatingMod, setUpdatingMod] = useState(null);
    const [showPreviewModal, setShowPreviewModal] = useState(false);
    const [previewProject, setPreviewProject] = useState(null);
    const [lightboxIndex, setLightboxIndex] = useState(-1);
    const [worldToDelete, setWorldToDelete] = useState(null);
    const [showBackupManager, setShowBackupManager] = useState(false);
    const [showCollaborate, setShowCollaborate] = useState(false);
    const [isBackingUp, setIsBackingUp] = useState(false);
    const instanceFileBrowserRef = useRef<InstanceFileBrowserHandle | null>(null);
    const [fileTabHasUnsavedChanges, setFileTabHasUnsavedChanges] = useState(false);
    const [pendingTabTarget, setPendingTabTarget] = useState<string | null>(null);
    const [showUnsavedFileModal, setShowUnsavedFileModal] = useState(false);
    const [isSavingUnsavedFile, setIsSavingUnsavedFile] = useState(false);
    const [bulkUpdateStatus, setBulkUpdateStatus] = useState<{
        isRunning: boolean;
        total: number;
        completed: number;
        currentName: string;
        successCount: number;
        failedCount: number;
    } | null>(null);
    const BULK_UPDATE_NOTIFICATION_THRESHOLD = 4;
    const MAX_LIVE_LOG_CHARS = 1200000;
    // Rendering every log line as its own node froze the UI on long sessions, so only the
    // tail is mounted while the untouched `log` string stays available for copy/upload.
    const MAX_RENDERED_LOG_LINES = 2000;
    // Which content lists have been read from disk at least once. Used to know whether an
    // entry missing from a list really was removed or was simply never loaded.
    const loadedContentTypesRef = useRef({ mod: false, resourcepack: false, shader: false });
    const lastCheckedContentSignatureRef = useRef<string | null>(null);

    // Identifies the currently installed content. Changes whenever something is added,
    // removed, toggled or updated, which is what drives the automatic update re-check.
    const contentSignature = useMemo(() => {
        const describe = (prefix: string, entries: any[]) => entries.map((entry) => (
            `${prefix}:${entry?.projectId || ''}:${entry?.versionId || ''}:${entry?.name || ''}`
        ));

        return [
            ...describe('mod', mods),
            ...describe('rp', resourcePacks),
            ...describe('sh', shaders)
        ].sort().join('|');
    }, [mods, resourcePacks, shaders]);

    useEffect(() => {
        if (!showMenu) return;

        const handleOutsideClick = (event) => {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setShowMenu(false);
            }
        };

        const handleEscape = (event) => {
            if (event.key === 'Escape') {
                setShowMenu(false);
            }
        };

        document.addEventListener('mousedown', handleOutsideClick);
        window.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleOutsideClick);
            window.removeEventListener('keydown', handleEscape);
        };
    }, [showMenu]);

    const handleNextImage = (e) => {
        e.stopPropagation();
        if (previewProject && previewProject.gallery) {
            setLightboxIndex((prev) => (prev + 1) % previewProject.gallery.length);
        }
    };

    const handlePrevImage = (e) => {
        e.stopPropagation();
        if (previewProject && previewProject.gallery) {
            setLightboxIndex((prev) => (prev - 1 + previewProject.gallery.length) % previewProject.gallery.length);
        }
    };
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (lightboxIndex === -1) return;
            if (e.key === 'ArrowRight') handleNextImage(e);
            if (e.key === 'ArrowLeft') handlePrevImage(e);
            if (e.key === 'Escape') setLightboxIndex(-1);
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [lightboxIndex, previewProject]);

    const handlePreview = async (project) => {
        try {
            const projectId = project.project_id || project.projectId;
            if (!projectId) {
                console.error('[Preview] No project ID found:', project);
                addNotification('No ID found for this project.', 'error');
                return;
            }

            addNotification(t('instance_details.actions.loading_preview', { title: project.title }), 'info');
            const res = await window.electronAPI.getModrinthProject(projectId);
            if (res.success) {
                const fullProject = {
                    ...res.project,
                    project_id: res.project.id,
                    project_type: project.project_type || 'mod'
                };
                setPreviewProject(fullProject);
                setShowPreviewModal(true);
            } else {
                addNotification('Failed to load preview: ' + res.error, 'error');
            }
        } catch (e) {
            console.error(e);
            addNotification('Error loading preview.', 'error');
        }
    };

    const handleSettingsSave = (newConfig) => {

        if (onInstanceUpdate) {
            onInstanceUpdate(newConfig);
        }
    };

    useEffect(() => {
        if (activeTab !== 'content' || !luxAccount?.loggedIn) return;
        const api: any = window.electronAPI;
        if (!api || typeof api.luxCloudGetAuthors !== 'function') return;
        let cancelled = false;
        api.luxCloudGetAuthors(instance.name).then((result: any) => {
            if (cancelled || !result || result.success === false) return;
            setContentAuthors(result.authors || {});
            setSharePermissions(result.access === 'member' ? (result.permissions || null) : null);
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [activeTab, instance.name, luxAccount?.loggedIn, mods.length]);

    // Was der Host diesem Mitglied nicht erlaubt hat, wird gar nicht erst ausgefuehrt --
    // der Server wuerde es beim naechsten Sync ohnehin ablehnen.
    const blockedByHost = (permission: 'addContent' | 'removeContent') => {
        if (!sharePermissions || sharePermissions[permission]) return false;
        addNotification(
            permission === 'removeContent'
                ? t('instance_details.content.no_delete_permission', 'The host of this shared instance has not allowed you to delete content.')
                : t('instance_details.content.no_add_permission', 'The host of this shared instance has not allowed you to add or change content.'),
            'error'
        );
        return true;
    };

    const authorChip = (relPath: string) => {
        const author = contentAuthors[relPath];
        if (!author || !author.username) return null;
        return (
            <span className="shrink-0 rounded bg-primary/10 px-1.5 text-primary" title={t('instance_details.content.added_by', { defaultValue: 'Added by {{name}}', name: author.username })}>
                {t('instance_details.content.by', { defaultValue: 'by {{name}}', name: author.username })}
            </span>
        );
    };

    useEffect(() => {
        loadWorlds();
        if (activeTab === 'content') {
            if (contentView === 'mods') loadMods();
            if (contentView === 'resourcepacks') loadResourcePacks();
            if (contentView === 'shaders') loadShaders();
            if (contentView === 'search' && searchResults.length === 0) handleSearch(null, true);
        }
        if (activeTab === 'worlds') {
            loadWorlds();
        }
    }, [activeTab, contentView, instance]);
    useEffect(() => {
        if (activeTab !== 'logs') return;
        loadLogFiles();
        // The run that just ended is already on screen (with the launcher's own lines,
        // which latest.log on disk lacks), so it is not swapped for the file.
        if (keepShownLogRef.current) {
            keepShownLogRef.current = false;
            return;
        }
        loadLog();
    }, [activeTab, instance, selectedLog, showLastRun]);
    // Keeps the "Installed" markers in the search view in step with what is actually on
    // disk. Merging the installed ids into the previous state was not enough: a mod the
    // user deleted disappeared from `mods` but its old 'success' entry survived, so the
    // search kept claiming the mod was still installed.
    useEffect(() => {
        const loaded = loadedContentTypesRef.current;
        const installedIds = new Set<string>();

        // Only consider a list authoritative once it has actually been fetched - an empty
        // list that was never loaded must not un-mark anything.
        if (loaded.mod) mods.forEach((m: any) => { if (m.projectId) installedIds.add(m.projectId); });
        if (loaded.resourcepack) resourcePacks.forEach((p: any) => { if (p.projectId) installedIds.add(p.projectId); });
        if (loaded.shader) shaders.forEach((s: any) => { if (s.projectId) installedIds.add(s.projectId); });

        setInstallationStatus(prev => {
            const next = { ...prev };
            let changed = false;

            for (const projectId of installedIds) {
                if (next[projectId] !== 'success') {
                    next[projectId] = 'success';
                    changed = true;
                }
            }

            for (const [projectId, status] of Object.entries(next)) {
                // 'installing' and 'failed' are transient states of the current session
                // and must survive a refresh of the installed lists.
                if (status === 'success' && !installedIds.has(projectId)) {
                    delete next[projectId];
                    changed = true;
                }
            }

            return changed ? next : prev;
        });
    }, [mods, resourcePacks, shaders]);
    useEffect(() => {
        if (activeTab === 'content' && contentView === 'search') {
            handleSearch();
        }
    }, [sortMethod, searchOffset, activeTab, provider]);
    useEffect(() => {
        if (activeTab !== 'content') return;
        if (contentView !== 'mods' && contentView !== 'resourcepacks' && contentView !== 'shaders') return;

        let inFlight = false;

        const refreshVisibleContent = async () => {
            if (inFlight) return;
            inFlight = true;
            try {
                if (contentView === 'mods') {
                    const res = await window.electronAPI.getMods(instance.name);
                    if (res?.success && Array.isArray(res.mods)) setMods(res.mods);
                } else if (contentView === 'resourcepacks') {
                    const res = await window.electronAPI.getResourcePacks(instance.name);
                    if (res?.success && Array.isArray(res.packs)) setResourcePacks(res.packs);
                } else {
                    const res = await window.electronAPI.getShaders(instance.name);
                    if (res?.success && Array.isArray(res.shaders)) setShaders(res.shaders);
                }
            } catch (e) {
                console.error('[InstanceDetails] Auto refresh failed:', e);
            } finally {
                inFlight = false;
            }
        };

        const refreshIfVisible = () => {
            if (!document.hidden) {
                refreshVisibleContent();
            }
        };

        const intervalId = window.setInterval(refreshIfVisible, 2500);
        window.addEventListener('focus', refreshIfVisible);
        document.addEventListener('visibilitychange', refreshIfVisible);

        return () => {
            window.clearInterval(intervalId);
            window.removeEventListener('focus', refreshIfVisible);
            document.removeEventListener('visibilitychange', refreshIfVisible);
        };
    }, [activeTab, contentView, instance.name]);
    useEffect(() => {
        if (autoScroll && logContainerRef.current) {
            logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
        }
    }, [log, autoScroll]);
    useEffect(() => {
        if (contentView !== 'search') return;
        if (searchTimeout) clearTimeout(searchTimeout);

        const timeout = setTimeout(() => {
            setSearchOffset(0);
            handleSearch(null, true);
        }, 300);

        setSearchTimeout(timeout);
        return () => clearTimeout(timeout);
    }, [searchQuery, contentView, searchCategory, provider]);

    const loadMods = async () => {
        const res = await window.electronAPI.getMods(instance.name);
        if (res.success) {
            loadedContentTypesRef.current.mod = true;
            setMods(res.mods);
        }
    };

    const loadResourcePacks = async () => {
        setLoadingResourcePacks(true);
        try {
            const res = await window.electronAPI.getResourcePacks(instance.name);
            if (res.success) {
                loadedContentTypesRef.current.resourcepack = true;
                setResourcePacks(res.packs);
            }
            else addNotification(t('instance_details.content.failed_packs'), 'error');
        } catch (e) {
            console.error(e);
        } finally {
            setLoadingResourcePacks(false);
        }
    };

    const loadShaders = async () => {
        setLoadingShaders(true);
        try {
            const res = await window.electronAPI.getShaders(instance.name);
            if (res.success) {
                loadedContentTypesRef.current.shader = true;
                setShaders(res.shaders);
            }
            else addNotification(t('instance_details.content.failed_shaders'), 'error');
        } catch (e) {
            console.error(e);
        } finally {
            setLoadingShaders(false);
        }
    };

    // Refreshes the list that just gained an item, whichever tab the user installed from.
    // Keying this off the visible tab meant an install from the search view never refreshed
    // anything, leaving the installed lists stale until the user switched tabs by hand.
    const reloadInstalledFor = (category: string) => {
        if (category === 'resourcepack') return loadResourcePacks();
        if (category === 'shader') return loadShaders();
        return loadMods();
    };

    const loadWorlds = async () => {
        const res = await window.electronAPI.getWorlds(instance.name);
        if (res.success) setWorlds(res.worlds);
    };

    const handleOpenWorldFolder = async (world) => {
        const res = await window.electronAPI.openWorldFolder(instance.name, world.folderName);
        if (!res.success) addNotification('Error opening world folder: ' + res.error, 'error');
    };

    const handleBackupWorld = async (world) => {
        addNotification(`Creating backup of ${world.name}...`, 'info');
        const res = await window.electronAPI.backupWorld(instance.name, world.folderName);
        if (res.success) addNotification(`Backup created!`, 'success');
        else addNotification('Error creating backup: ' + res.error, 'error');
    };

    const handleDeleteWorld = async () => {
        if (!worldToDelete) return;
        const res = await window.electronAPI.deleteWorld(instance.name, worldToDelete.folderName);
        if (res.success) {
            addNotification(`World ${worldToDelete.name} deleted.`, 'success');
            loadWorlds();
            setWorldToDelete(null);
        } else {
            addNotification('Error deleting world: ' + res.error, 'error');
        }
    };

    const handleWorldBackupManager = (world) => {

        setShowBackupManager(true);
    };

    const handleExportWorld = async (world) => {
        addNotification(`Exporting ${world.name}...`, 'info');
        const res = await window.electronAPI.exportWorld(instance.name, world.folderName);
        if (res.success) addNotification(`World ${world.name} exported successfully.`, 'success');
        else if (res.error !== 'Export cancelled') addNotification('Error exporting world: ' + res.error, 'error');
    };

    const formatSize = (bytes) => {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    };

    const formatWorldDate = (timestamp) => {
        const date = new Date(timestamp);
        return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    };

    const loadLogFiles = async () => {
        // The backend answers with the plain array of { name, date, size }. This
        // used to check res.success, which an array never has, so the picker
        // only ever offered latest.log and none of the archived .log.gz files.
        const res = await window.electronAPI.getLogFiles(instance.name);
        const files = Array.isArray(res) ? res : (res?.success && Array.isArray(res.files) ? res.files : []);
        setLogFiles(files.filter(f => f && typeof f.name === 'string'));
    };

    const loadLog = async () => {
        const requestId = ++logRequestRef.current;
        if (selectedLog === 'latest.log' && (isRunning || isLaunching)) {
            const live = await window.electronAPI.getLiveLogs(instance.name);
            if (requestId === logRequestRef.current) setLog(live.join('\n'));
        } else if (selectedLog === 'latest.log' && !showLastRun) {
            setLog('');
        } else {
            const res = await window.electronAPI.getLog(instance.name, selectedLog);
            // Archived logs are unpacked on open and a big one takes a moment, so a
            // slower answer for a file that is no longer selected is dropped.
            if (requestId !== logRequestRef.current) return;
            if (res?.success) setLog(res.content);
            else setLog(`[Lux] ${t('instance_details.logs.load_failed', { file: selectedLog, defaultValue: 'Could not open {{file}}' })}${res?.error ? `: ${res.error}` : ''}`);
        }
    };
    useEffect(() => {

        if (isInstalling && selectedLog === 'latest.log') {
            setSelectedLog('install.log');
        }

        const isLiveRequest = (activeTab === 'logs' && selectedLog === 'latest.log' && (isRunning || isLaunching)) ||
            (activeTab === 'logs' && selectedLog === 'install.log' && isInstalling);

        if (isLiveRequest) {
            const flushBufferedLogs = () => {
                if (!liveLogBufferRef.current) return;
                const chunk = liveLogBufferRef.current;
                liveLogBufferRef.current = '';
                setLog(prev => {
                    const next = prev + chunk;
                    if (next.length <= MAX_LIVE_LOG_CHARS) return next;
                    return next.slice(-MAX_LIVE_LOG_CHARS);
                });
            };

            const removeListener = window.electronAPI.onLaunchLog((line) => {
                liveLogBufferRef.current += `\n${line}`;

                if (!liveLogFlushTimerRef.current) {
                    liveLogFlushTimerRef.current = window.setTimeout(() => {
                        liveLogFlushTimerRef.current = null;
                        flushBufferedLogs();
                    }, 250);
                }

                if (liveLogBufferRef.current.length > 200000) {
                    if (liveLogFlushTimerRef.current) {
                        clearTimeout(liveLogFlushTimerRef.current);
                        liveLogFlushTimerRef.current = null;
                    }
                    flushBufferedLogs();
                }
            });
            return () => {
                if (liveLogFlushTimerRef.current) {
                    clearTimeout(liveLogFlushTimerRef.current);
                    liveLogFlushTimerRef.current = null;
                }
                if (liveLogBufferRef.current) {
                    flushBufferedLogs();
                }
                if (removeListener) removeListener();
            };
        }
    }, [activeTab, isRunning, isLaunching, isInstalling, selectedLog]);
    // Opened from the status pill in the top bar: jump straight to the matching log.
    useEffect(() => {
        if (!openLogs) return;
        setActiveTab('logs');
        setSelectedLog(status === 'installing' ? 'install.log' : 'latest.log');
        if (onLogsOpened) onLogsOpened();
    }, [openLogs, status, onLogsOpened]);

    // Aus dem Absturz- oder Mod-Pruefungsdialog: direkt in den passenden Bereich.
    useEffect(() => {
        if (!openTab) return;
        if (String(openTab).startsWith('settings')) {
            // "settings:java" -> Einstellungen direkt auf dem Java-Tab oeffnen
            setSettingsTab(String(openTab).split(':')[1] || 'general');
            setShowSettings(true);
        } else {
            setActiveTab(openTab);
            if (openTab === 'logs') {
                // From the crash dialog: the run is over, show what it wrote.
                setSelectedLog('latest.log');
                setShowLastRun(true);
            }
        }
        if (onTabOpened) onTabOpened();
    }, [openTab, onTabOpened]);

    const prevStatusRef = useRef(status);
    useEffect(() => {

        const wasStopped = !prevStatusRef.current || prevStatusRef.current === 'stopped';
        const isStarting = status === 'launching' || status === 'installing';

        if (wasStopped && isStarting) {
            setLog('');
            setShowLastRun(false);
            keepShownLogRef.current = false;
            setActiveTab('logs');
            setSelectedLog(status === 'installing' ? 'install.log' : 'latest.log');
        }

        // The run ended while this page was open: keep its output readable (crash
        // reasons are usually at the bottom), but mark it as the last run.
        const wasActive = prevStatusRef.current === 'running' || prevStatusRef.current === 'launching';
        const isIdle = !status || status === 'stopped';
        if (wasActive && isIdle && activeTab === 'logs' && selectedLog === 'latest.log') {
            keepShownLogRef.current = true;
            setShowLastRun(true);
        }

        prevStatusRef.current = status;
    }, [status]);

    const { addNotification } = useNotification();

    const pageAccent = useImageAccent(
        typeof instance?.icon === 'string' && /^(data:|app-media:\/\/|https?:\/\/|file:\/\/)/.test(instance.icon) ? instance.icon : null,
        accentFromInstance
    );
    // Lux Client mod: new instances are plain Minecraft now (the mod comes with the Client tab or
    // as a jar from the website). Here it is only kept up to date where it is already installed.
    const luxModVersions = useLuxModVersions();
    const luxModSupported = isLuxModSupported(luxModVersions, instance.version, instance.loader);
    const [luxModStatus, setLuxModStatus] = useState<any>(null);
    const [installingLuxMod, setInstallingLuxMod] = useState(false);

    const isFabricInstance = String(instance.loader || '').toLowerCase() === 'fabric';
    const luxBannerKey = `lux-mod-update-dismissed:${instance.instanceId || instance.name}`;
    const [luxBannerDismissed, setLuxBannerDismissed] = useState(() => {
        try {
            return window.localStorage.getItem(luxBannerKey) === '1';
        } catch (_) {
            return false;
        }
    });

    const dismissLuxBanner = () => {
        setLuxBannerDismissed(true);
        try {
            window.localStorage.setItem(luxBannerKey, '1');
        } catch (_) {
            // Not persisted, it stays hidden for this session only.
        }
    };

    const refreshLuxModStatus = async () => {
        if (!isFabricInstance) {
            setLuxModStatus(null);
            return;
        }
        try {
            const res = await window.electronAPI.getLuxModStatus(instance.name);
            setLuxModStatus(res?.success ? res : null);
        } catch (error) {
            console.warn('[LuxMod] Status check failed:', error);
        }
    };

    useEffect(() => {
        refreshLuxModStatus();
    }, [instance.name, isFabricInstance, mods]);

    const handleInstallLuxMod = async () => {
        if (installingLuxMod) return;
        setInstallingLuxMod(true);
        try {
            const res = await installLuxClientMod(instance.name, instance.version);
            if (res?.success) {
                addNotification(
                    isRunning
                        ? t('lux_mod.installed_restart', 'Lux Client installed. Restart the game to use it.')
                        : t('lux_mod.installed', 'Lux Client installed.'),
                    'success'
                );
                if (loadedContentTypesRef.current.mod) {
                    await loadMods();
                }
            } else {
                addNotification(t('lux_mod.install_failed', 'Could not install Lux Client: {{error}}', { error: res?.error || 'unknown error' }), 'error');
            }
        } catch (error) {
            addNotification(t('lux_mod.install_failed', 'Could not install Lux Client: {{error}}', { error: error.message }), 'error');
        } finally {
            setInstallingLuxMod(false);
            refreshLuxModStatus();
        }
    };

    const isLockedLuxMod = (fileName) => Boolean(luxModStatus?.locked && isLuxModFileName(fileName));

    const showLuxModOffer = !luxBannerDismissed && luxModSupported && luxModStatus?.available && luxModStatus.installed && !luxModStatus.disabled && luxModStatus.updateAvailable;

    const handleCopyLog = () => {
        navigator.clipboard.writeText(log).then(() => {
            addNotification("Log copied to clipboard!", 'success');
        }).catch(err => {
            console.error('Failed to copy: ', err);
            addNotification("Failed to copy log", 'error');
        });
    };

    const handleUploadLog = async () => {
        if (isUploadingLog) return;

        setIsUploadingLog(true);
        try {
            const result = await window.electronAPI.uploadInstanceLog(instance.name, selectedLog);
            if (!result?.success || !result?.url) {
                addNotification(`Upload failed: ${result?.error || 'Unknown error'}`, 'error');
                return;
            }

            try {
                await navigator.clipboard.writeText(result.url);
                addNotification(`Log uploaded: ${result.url} (copied)`, 'success');
            } catch (_) {
                addNotification(`Log uploaded: ${result.url}`, 'success');
            }
        } catch (e) {
            console.error('Failed to upload log:', e);
            addNotification(`Upload failed: ${e.message}`, 'error');
        } finally {
            setIsUploadingLog(false);
        }
    };
    const warnLockedLuxMod = () => addNotification(t('lux_mod.locked', 'Lux Client is part of this instance and cannot be removed.'), 'warning');

    const handleToggleMod = async (fileName) => {
        if (blockedByHost('addContent')) return;
        if (isLockedLuxMod(fileName)) return warnLockedLuxMod();
        await window.electronAPI.toggleMod(instance.name, fileName);
        loadMods();
    };

    const handleDeleteMod = (fileName, type = 'mod') => {
        if (blockedByHost('removeContent')) return;
        if (type === 'mod' && isLockedLuxMod(fileName)) return warnLockedLuxMod();
        setModToDelete({ name: fileName, type });
    };

    const confirmDeleteMod = async () => {
        if (!modToDelete) return;
        const res = await window.electronAPI.deleteMod(instance.name, modToDelete.name, modToDelete.type);
        const deletedType = modToDelete.type;
        setModToDelete(null);

        if (res && res.success) {
            addNotification(`${deletedType === 'mod' ? 'Mod' : deletedType === 'shader' ? 'Shader' : 'Resource pack'} deleted successfully`, 'success');
            if (deletedType === 'mod') loadMods();
            else if (deletedType === 'resourcepack') loadResourcePacks();
            else if (deletedType === 'shader') loadShaders();
        } else {
            addNotification(`Failed to delete ${deletedType}: ${res?.error || 'Unknown error'}`, 'error');
        }
    };

    const fetchAllContentForUpdateCheck = async () => {
        const [modsRes, packsRes, shadersRes] = await Promise.all([
            window.electronAPI.getMods(instance.name),
            window.electronAPI.getResourcePacks(instance.name),
            window.electronAPI.getShaders(instance.name)
        ]);

        const latestMods = modsRes?.success && Array.isArray(modsRes.mods) ? modsRes.mods : [];
        const latestPacks = packsRes?.success && Array.isArray(packsRes.packs) ? packsRes.packs : [];
        const latestShaders = shadersRes?.success && Array.isArray(shadersRes.shaders) ? shadersRes.shaders : [];

        loadedContentTypesRef.current = {
            mod: Boolean(modsRes?.success) || loadedContentTypesRef.current.mod,
            resourcepack: Boolean(packsRes?.success) || loadedContentTypesRef.current.resourcepack,
            shader: Boolean(shadersRes?.success) || loadedContentTypesRef.current.shader
        };

        setMods(latestMods);
        setResourcePacks(latestPacks);
        setShaders(latestShaders);

        return {
            latestMods,
            latestPacks,
            latestShaders
        };
    };

    const handleCheckUpdates = async (silent = false) => {
        setCheckingUpdates(true);
        try {
            const { latestMods, latestPacks, latestShaders } = await fetchAllContentForUpdateCheck();

            const contentToCheck = [
                ...latestMods.filter(m => m.projectId).map(m => ({ projectId: m.projectId, versionId: m.versionId, source: m.source, type: 'mod', name: m.name })),
                ...latestPacks.filter(p => p.projectId).map(p => ({ projectId: p.projectId, versionId: p.versionId, source: p.source, type: 'resourcepack', name: p.name })),
                ...latestShaders.filter(s => s.projectId).map(s => ({ projectId: s.projectId, versionId: s.versionId, source: s.source, type: 'shader', name: s.name }))
            ];

            if (contentToCheck.length === 0) {
                if (!silent) addNotification("No Modrinth content found to check for updates.", 'info');
                return;
            }

            const res = await window.electronAPI.checkUpdates(instance.name, contentToCheck);
            if (res.success) {
                const updateMap = {};
                res.updates.forEach(u => {
                    updateMap[u.projectId] = u;
                });
                setUpdates(updateMap);
                const count = Object.keys(updateMap).length;
                if (count > 0) {
                    if (!silent) addNotification(`Found ${count} update(s)!`, 'success');
                } else {
                    if (!silent) addNotification("All mods, resource packs and shaders are up to date.", 'success');
                }
            } else {
                if (!silent) addNotification("Failed to check for updates: " + res.error, 'error');
            }
        } catch (e) {
            console.error(e);
            if (!silent) addNotification("Error checking updates: " + e.message, 'error');
        } finally {
            setCheckingUpdates(false);
        }
    };
    // Drop pending updates for content that is no longer installed, so a removed mod stops
    // being counted by "Update All".
    useEffect(() => {
        const installedIdsByType: Record<string, Set<string>> = {
            mod: new Set(mods.map((m: any) => m.projectId).filter(Boolean)),
            resourcepack: new Set(resourcePacks.map((p: any) => p.projectId).filter(Boolean)),
            shader: new Set(shaders.map((s: any) => s.projectId).filter(Boolean))
        };

        setUpdates(prev => {
            const entries = Object.entries(prev);
            if (entries.length === 0) return prev;

            const next = {};
            let removed = false;

            entries.forEach(([projectId, update]: [string, any]) => {
                const type = update?.type || 'mod';
                const installedIds = installedIdsByType[type];

                // Never prune a type we have not loaded yet - its list is empty by default.
                if (installedIds && loadedContentTypesRef.current[type] && !installedIds.has(projectId)) {
                    removed = true;
                    return;
                }

                next[projectId] = update;
            });

            return removed ? next : prev;
        });
    }, [contentSignature]);

    // Re-run the update check whenever the installed content actually changed (install,
    // delete, toggle, update), not only the first time the tab is opened.
    useEffect(() => {
        if (isVanilla || activeTab !== 'content') return;
        if (checkingUpdates || updatingMod || bulkUpdateStatus?.isRunning) return;
        if (!contentSignature) return;
        if (lastCheckedContentSignatureRef.current === contentSignature) return;

        lastCheckedContentSignatureRef.current = contentSignature;
        handleCheckUpdates(true);
    }, [contentSignature, activeTab, isVanilla, checkingUpdates, updatingMod, bulkUpdateStatus?.isRunning]);

    const handleUpdateMod = async (updateData, options: { suppressSuccessNotification?: boolean; suppressErrorNotification?: boolean } = {}) => {
        const { suppressSuccessNotification = false, suppressErrorNotification = false } = options;
        if (blockedByHost('addContent')) return;
        setUpdatingMod(updateData.projectId);
        try {
            const res = await window.electronAPI.updateFile({
                instanceName: instance.name,
                projectType: updateData.type,
                oldFileName: updateData.name,
                newFileName: updateData.filename,
                url: updateData.downloadUrl
            });

            if (res.success) {
                if (!suppressSuccessNotification) {
                    addNotification(`Updated ${updateData.filename}!`, 'success');
                }

                setUpdates(prev => {
                    const next = { ...prev };
                    delete next[updateData.projectId];
                    return next;
                });

                if (updateData.type === 'mod') loadMods();
                else if (updateData.type === 'shader') loadShaders();
                else loadResourcePacks();
                return true;
            } else {
                if (!suppressErrorNotification) {
                    addNotification(`Failed to update: ${res.error}`, 'error');
                }
                return false;
            }
        } catch (e) {
            console.error(e);
            if (!suppressErrorNotification) {
                addNotification(`Update error: ${e.message}`, 'error');
            }
            return false;
        } finally {
            setUpdatingMod(null);
        }
    };

    const handleUpdateAll = async () => {
        if (bulkUpdateStatus?.isRunning) return;
        if (blockedByHost('addContent')) return;

        const updateList = Object.values(updates) as any[];
        if (updateList.length === 0) return;

        addNotification(`Updating ${updateList.length} item(s)...`, 'info');
        const useCompactNotifications = updateList.length >= BULK_UPDATE_NOTIFICATION_THRESHOLD;
        let successCount = 0;
        let failedCount = 0;

        setBulkUpdateStatus({
            isRunning: true,
            total: updateList.length,
            completed: 0,
            currentName: '',
            successCount: 0,
            failedCount: 0
        });

        for (let index = 0; index < updateList.length; index++) {
            const updateData = updateList[index];
            setBulkUpdateStatus((prev) => prev ? {
                ...prev,
                currentName: updateData.filename || updateData.name || 'Unknown',
                completed: index
            } : prev);

            const success = await handleUpdateMod(updateData, {
                suppressSuccessNotification: useCompactNotifications,
                suppressErrorNotification: useCompactNotifications
            });
            if (success) successCount++;
            else failedCount++;

            setBulkUpdateStatus((prev) => prev ? {
                ...prev,
                completed: index + 1,
                successCount,
                failedCount
            } : prev);
        }

        if (useCompactNotifications) {
            if (successCount > 0) {
                addNotification(`${successCount} mods/resource packs/shaders were updated successfully.`, 'success');
            }
            if (failedCount > 0) {
                addNotification(`${failedCount} update(s) failed.`, 'error');
            }
        } else {
            addNotification("All updates completed!", 'success');
        }

        setBulkUpdateStatus((prev) => prev ? {
            ...prev,
            isRunning: false,
            currentName: ''
        } : prev);

        setTimeout(() => {
            setBulkUpdateStatus((prev) => {
                if (!prev?.isRunning) return null;
                return prev;
            });
        }, 5000);
    };
    // A pasted Modrinth or CurseForge link shows exactly that project instead of a text search.
    const handleLinkSearch = async (link: ParsedContentLink) => {
        setSearching(true);
        setLinkNotice(null);
        try {
            const { hit, fallback, projectType } = await resolveContentLink(link);
            const type = hit?.project_type || projectType;
            if (type && !['mod', 'resourcepack', 'shader'].includes(type)) {
                setSearchResults([]);
                setTotalHits(0);
                setLinkNotice(t('instance_details.search.link_unsupported', { type }));
                return;
            }
            if (type === 'mod' && isVanilla) {
                setSearchResults([]);
                setTotalHits(0);
                setLinkNotice(t('instance_details.search.link_needs_loader'));
                return;
            }
            if (type && type !== searchCategory) setSearchCategory(type);
            if (link.source !== provider) setProvider(link.source);
            if (hit) {
                setSearchResults([hit]);
                setTotalHits(1);
            } else {
                setSearchResults(fallback);
                setTotalHits(fallback.length);
                setLinkNotice(t(fallback.length > 0 ? 'instance_details.search.link_fallback' : 'instance_details.search.link_not_found'));
            }
        } catch (err) {
            console.error('Failed to resolve content link:', err);
            setSearchResults([]);
            setTotalHits(0);
            setLinkNotice(t('instance_details.search.link_not_found'));
        } finally {
            setSearching(false);
        }
    };

    const handleSearch = async (e?: any, isAuto = false) => {
        if (e) e.preventDefault();
        const link = parseContentLink(searchQuery);
        if (link) {
            await handleLinkSearch(link);
            return;
        }
        setLinkNotice(null);
        setSearching(true);

        const facets = [
            [`versions:${instance.version}`]
        ];
        if (searchCategory === 'mod' && instance.loader && instance.loader.toLowerCase() !== 'vanilla') {
            facets.push([`categories:${instance.loader.toLowerCase()}`]);
        }
        const index = sortMethod;

        const res = await window.electronAPI.searchModrinth(searchQuery, facets, {
            index,
            offset: searchOffset,
            limit,
            projectType: searchCategory,
            provider
        });
        if (res.success) {
            setSearchResults(res.results);
            setTotalHits(res.total_hits || 0);
        }
        setSearching(false);
    };

    const handleNextPage = () => {
        if (searchOffset + limit < totalHits) setSearchOffset(searchOffset + limit);
    };

    const handlePrevPage = () => {
        if (searchOffset - limit >= 0) setSearchOffset(searchOffset - limit);
    };

    const handleDragOver = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (contentView === 'mods' || contentView === 'resourcepacks' || contentView === 'shaders') {
            setIsDragging(true);
        }
    };

    const handleDragLeave = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
    };

    const handleDrop = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        if (blockedByHost('addContent')) return;

        if (contentView !== 'mods' && contentView !== 'resourcepacks' && contentView !== 'shaders') return;

        const files: any[] = Array.from(e.dataTransfer.files);

        if (contentView === 'mods') {
            const validFiles = files.filter(f => f.name.toLowerCase().endsWith('.jar'));
            if (validFiles.length === 0) {
                addNotification("Please drop .jar files only", 'error');
                return;
            }

            let addedCount = 0;
            let missingPathCount = 0;
            for (const file of validFiles) {
                const filePath = window.electronAPI.resolveDroppedFilePath(file);
                if (!filePath) {
                    missingPathCount++;
                    continue;
                }

                const res = await window.electronAPI.installLocalMod(instance.name, filePath);
                if (res.success) addedCount++;
            }
            if (addedCount > 0) {
                addNotification(`Successfully added ${addedCount} mod(s)`, 'success');
                loadMods();
            } else if (missingPathCount > 0) {
                addNotification('Could not read dropped file path(s). Try dropping from Windows Explorer or use Add Content.', 'error');
            }
        } else {
            const validFiles = files.filter(f => f.name.toLowerCase().endsWith('.zip') || f.name.toLowerCase().endsWith('.rar'));
            if (validFiles.length === 0) {
                addNotification("Please drop .zip or .rar files only", 'error');
                return;
            }

            let addedCount = 0;
            let missingPathCount = 0;
            const projectType = contentView === 'shaders' ? 'shader' : 'resourcepack';
            for (const file of validFiles) {
                const filePath = window.electronAPI.resolveDroppedFilePath(file);
                if (!filePath) {
                    missingPathCount++;
                    continue;
                }

                const res = await window.electronAPI.installLocalMod(instance.name, filePath, projectType);
                if (res.success) addedCount++;
            }
            if (addedCount > 0) {
                if (contentView === 'shaders') {
                    addNotification(`Successfully added ${addedCount} shader pack(s)`, 'success');
                    loadShaders();
                } else {
                    addNotification(`Successfully added ${addedCount} resource pack(s)`, 'success');
                    loadResourcePacks();
                }
            } else if (missingPathCount > 0) {
                addNotification('Could not read dropped file path(s). Try dropping from Windows Explorer or use Add Content.', 'error');
            }
        }
    };

    const handleInstall = async (project) => {
        if (blockedByHost('addContent')) return;
        try {
            setInstallationStatus(prev => ({ ...prev, [project.project_id]: 'installing' }));
            const loaders = (searchCategory === 'resourcepack' || searchCategory === 'shader' || !instance.loader || instance.loader.toLowerCase() === 'vanilla')
                ? []
                : [instance.loader.toLowerCase()];
            const res = await window.electronAPI.getModVersions(
                project.project_id,
                loaders,
                [instance.version],
                project.curseforge_project_id || null
            );

            if (!res || !res.success || !res.versions || res.versions.length === 0) {
                addNotification("No compatible version found!", 'error');
                setInstallationStatus(prev => ({ ...prev, [project.project_id]: 'failed' }));
                return;
            }
            const targetVersion = res.versions[0];
            const file = targetVersion.files.find(f => f.primary) || targetVersion.files[0];
            const installProjectId = targetVersion.project_id || project.project_id;

            const installRes = await window.electronAPI.installMod({
                instanceName: instance.name,
                projectId: installProjectId,
                fallbackCurseForgeProjectId: project.curseforge_project_id || null,
                versionId: targetVersion.id,
                filename: file.filename,
                url: file.url,
                projectType: searchCategory
            });

            if (installRes && installRes.success) {
                addNotification(`Installed ${project.title}!`, 'success');
                setInstallationStatus(prev => ({ ...prev, [project.project_id]: 'success' }));
                Analytics.trackDownload(searchCategory, project.title, project.project_id);

                reloadInstalledFor(searchCategory);
            } else {
                addNotification(`Failed to install: ${installRes?.error || 'Unknown error'}`, 'error');
                setInstallationStatus(prev => ({ ...prev, [project.project_id]: 'failed' }));
            }
        } catch (e) {
            console.error('Install error:', e);
            addNotification(`Installation error: ${e.message}`, 'error');
            setInstallationStatus(prev => ({ ...prev, [project.project_id]: 'failed' }));
        }
    };

    const handleViewProject = async (project) => {
        setSelectedProject(project);
        setProjectVersions([]);
        setLoadingVersions(true);
        try {
            const loaders = (project.project_type === 'resourcepack' || project.project_type === 'shader' || !instance.loader || instance.loader.toLowerCase() === 'vanilla')
                ? []
                : [instance.loader.toLowerCase()];
            const res = await window.electronAPI.getModVersions(
                project.project_id,
                loaders,
                [instance.version],
                project.curseforge_project_id || null
            );
            if (res && res.success && res.versions) {
                setProjectVersions(res.versions);
            }
        } catch (e) {
            console.error('Failed to load versions:', e);
        } finally {
            setLoadingVersions(false);
        }
    };

    const handleInstallVersion = async (version) => {
        if (blockedByHost('addContent')) return;
        try {
            setInstallationStatus(prev => ({ ...prev, [selectedProject.project_id]: 'installing' }));
            const file = version.files.find(f => f.primary) || version.files[0];
            const installProjectId = version.project_id || selectedProject.project_id;
            const installRes = await window.electronAPI.installMod({
                instanceName: instance.name,
                projectId: installProjectId,
                fallbackCurseForgeProjectId: selectedProject.curseforge_project_id || null,
                versionId: version.id,
                filename: file.filename,
                url: file.url,
                projectType: searchCategory
            });

            if (installRes && installRes.success) {
                addNotification(`Installed ${selectedProject.title}!`, 'success');
                setInstallationStatus(prev => ({ ...prev, [selectedProject.project_id]: 'success' }));
                Analytics.trackDownload(searchCategory, selectedProject.title, selectedProject.project_id);
                reloadInstalledFor(searchCategory);
                setSelectedProject(null);
            } else {
                addNotification(`Failed to install: ${installRes?.error || 'Unknown error'}`, 'error');
                setInstallationStatus(prev => ({ ...prev, [selectedProject.project_id]: 'failed' }));
            }
        } catch (e) {
            console.error('Install error:', e);
            addNotification(`Installation error: ${e.message}`, 'error');
            setInstallationStatus(prev => ({ ...prev, [selectedProject.project_id]: 'failed' }));
        }
    };

    const handleLaunch = async () => {
        if (isGuest) {
            addNotification("To do that you have to be logged in", 'error');
            return;
        }
        if (isRunning || isLaunching || isInstalling || localPending) return;
        setLocalPending(true);
        try {
            const result = await window.electronAPI.launchGame(instance.name);
            if (!result.success && !result.modIssues) {
                addNotification(`Launch failed: ${result.error}`, 'error');
            }
        } catch (e) {
            console.error('Launch exception:', e);
            addNotification(`Launch failed: ${e.message}`, 'error');
        } finally {
            setLocalPending(false);
        }
    };
    const handleCodeImportComplete = async (modpackData) => {
        addNotification(`Starting background import for "${modpackData.name}"...`, 'info');

        try {

            const createRes = await window.electronAPI.createInstance(
                modpackData.name,
                modpackData.instanceVersion || modpackData.version,
                modpackData.instanceLoader || modpackData.loader,
                modpackData.icon || null
            );

            if (createRes.success) {
                const instanceName = createRes.instanceName;
                window.electronAPI.installSharedContent(instanceName, modpackData);

                addNotification(`Instance "${instanceName}" created. Mods are being downloaded in the background.`, 'success');
            } else {
                addNotification(`Failed to create instance: ${createRes.error}`, 'error');
            }
        } catch (error) {
            console.error('Code import error:', error);
            addNotification(`Error during import: ${error.message}`, 'error');
        }
    };
    // Filtering used to run twice per render on the whole (up to 1.2 MB) log buffer while
    // every single line was mounted as its own node - that is what froze the launcher on
    // the logs tab. Now it runs once per log change and only the tail gets rendered.
    const filteredLogLines = useMemo(() => {
        if (!log) return [] as Array<{ text: string; tone: 'error' | 'warn' | 'default' }>;

        const lines = log.replace(/\r\n/g, '\n').split('\n');
        const anyFilterActive = logFilters.error || logFilters.warn || logFilters.info || logFilters.debug;
        const result: Array<{ text: string; tone: 'error' | 'warn' | 'default' }> = [];

        for (const line of lines) {
            if (!line.trim()) continue;

            const lower = line.toLowerCase();
            const isError = lower.includes('error');
            const isWarn = lower.includes('warn');
            const isInfo = lower.includes('info');
            const isDebug = lower.includes('debug');

            let keep: boolean;
            if (isError || isWarn || isInfo || isDebug) {
                keep = Boolean(
                    (logFilters.error && isError) ||
                    (logFilters.warn && isWarn) ||
                    (logFilters.info && isInfo) ||
                    (logFilters.debug && isDebug)
                );
            } else {
                keep = anyFilterActive;
            }

            if (!keep) continue;

            result.push({ text: line, tone: isError ? 'error' : isWarn ? 'warn' : 'default' });
        }

        return result;
    }, [log, logFilters]);

    const visibleLogLines = useMemo(() => (
        filteredLogLines.length > MAX_RENDERED_LOG_LINES
            ? filteredLogLines.slice(-MAX_RENDERED_LOG_LINES)
            : filteredLogLines
    ), [filteredLogLines]);

    const hiddenLogLineCount = filteredLogLines.length - visibleLogLines.length;

    const bulkUpdatePercent = bulkUpdateStatus
        ? Math.min(100, Math.round((bulkUpdateStatus.completed / Math.max(bulkUpdateStatus.total, 1)) * 100))
        : 0;
    const bulkUpdateHasFailures = Boolean(bulkUpdateStatus && bulkUpdateStatus.failedCount > 0);

    const TAB_CLASSES = (id) => `px-4 py-2 text-sm font-semibold transition-colors border-b-2 -mb-px ${activeTab === id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-accent-foreground'}`;
    const requestTabChange = (targetTab: string) => {
        if (targetTab === activeTab) return;

        if (activeTab === 'files' && targetTab !== 'files' && fileTabHasUnsavedChanges) {
            setPendingTabTarget(targetTab);
            setShowUnsavedFileModal(true);
            return;
        }

        setActiveTab(targetTab);
    };

    const closeUnsavedFileModal = () => {
        setPendingTabTarget(null);
        setShowUnsavedFileModal(false);
    };

    const continueTabSwitchWithoutSave = () => {
        instanceFileBrowserRef.current?.discardUnsavedChanges();
        setFileTabHasUnsavedChanges(false);

        const target = pendingTabTarget;
        closeUnsavedFileModal();
        if (target) setActiveTab(target);
    };

    const saveThenContinueTabSwitch = async () => {
        const target = pendingTabTarget;
        if (!target) {
            closeUnsavedFileModal();
            return;
        }

        setIsSavingUnsavedFile(true);
        try {
            const didSave = await (instanceFileBrowserRef.current?.saveCurrentFile?.() ?? Promise.resolve(true));
            if (!didSave) return;

            setFileTabHasUnsavedChanges(false);
            closeUnsavedFileModal();
            setActiveTab(target);
        } finally {
            setIsSavingUnsavedFile(false);
        }
    };

    const getModVersion = (fileName) => {

        const parts = fileName.replace('.jar', '').replace('.disabled', '').split('-');
        if (parts.length > 1) {

            for (let i = parts.length - 1; i >= 0; i--) {
                if (/\d/.test(parts[i]) && parts[i].includes('.')) return 'v' + parts[i];
            }
            return 'v' + parts[parts.length - 1];
        }
        return '';
    };
    const getModName = (fileName) => {
        return fileName.replace('.jar', '').replace('.disabled', '').split('-')[0].replace(/_/g, ' ');
    };

    const hasImageIcon = typeof instance?.icon === 'string' && (
        instance.icon.startsWith('data:') ||
        instance.icon.startsWith('app-media://') ||
        instance.icon.startsWith('http://') ||
        instance.icon.startsWith('https://') ||
        instance.icon.startsWith('file://')
    );

    return (
        <div className="h-full flex flex-col bg-transparent" style={accentStyle(pageAccent)}>
            <div className="relative border-b border-border">
                {/* Farbschleier aus dem Instanz-Icon */}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-primary/15 to-transparent" />
                <div className="relative px-6 pt-4 flex items-center gap-4">
                    {clientProfile && (
                        <button
                            type="button"
                            onClick={onBack}
                            className="shrink-0 rounded-lg border border-border bg-card/80 p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            title={t('client_profiles.back', 'All versions')}
                            aria-label={t('client_profiles.back', 'All versions')}
                        >
                            <ArrowLeft className="h-5 w-5" />
                        </button>
                    )}
                    <div className="w-14 h-14 shrink-0 bg-card rounded-lg flex items-center justify-center shadow-md border border-border overflow-hidden">
                        {hasImageIcon ? (
                            <img src={instance.icon} alt="" className="w-full h-full object-cover" />
                        ) : clientProfile ? (
                            <img src="./icon.png" alt="" className="h-10 w-10 object-contain" />
                        ) : (
                            <span className="text-3xl">{instance.icon || '📦'}</span>
                        )}
                    </div>
                    <div className="flex-1 min-w-0">
                        <h1 className="truncate text-xl font-bold text-foreground tracking-tight">{clientProfile ? `Lux Client ${instance.version}` : instance.name}</h1>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <span className="rounded-full border border-border bg-card/70 px-2.5 py-0.5">{instance.loader || 'Vanilla'}</span>
                            <span className="font-mono">{instance.version}</span>
                            {!isVanilla && mods.length > 0 && (
                                <span>{t('instance_details.header.mod_count', { count: mods.length, enabled: mods.filter((m) => m.enabled).length })}</span>
                            )}
                            <LaunchTimeChip instanceName={instance.name} />
                        </div>
                    </div>
                    <ExtensionSlot name="instance.details" context={{ instanceName: instance.name, status, isRunning }} className="flex shrink-0 gap-2 overflow-visible empty:hidden" />
                    {showLuxModOffer && (
                        <div className="flex shrink-0 items-center rounded-lg border border-primary/40 bg-primary/10" title={t('lux_mod.update_title', 'A new Lux Client version is available')}>
                            <button
                                type="button"
                                onClick={handleInstallLuxMod}
                                disabled={installingLuxMod || status === 'installing'}
                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-primary hover:text-foreground disabled:opacity-50 disabled:cursor-not-allowed transition"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" /></svg>
                                {installingLuxMod
                                    ? t('common.installing', 'Installing...')
                                    : t('lux_mod.update', 'Update Lux Client')}
                            </button>
                            <button
                                type="button"
                                onClick={dismissLuxBanner}
                                className="border-l border-primary/30 px-1.5 py-1.5 text-muted-foreground hover:text-foreground transition"
                                title={t('lux_mod.dismiss', 'Hide')}
                                aria-label={t('lux_mod.dismiss', 'Hide')}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>
                    )}
                    <div className="flex shrink-0 items-center gap-2">
                        { }
                        {isRunning ? (
                            <button
                                onClick={() => window.electronAPI.killGame(instance.name)}
                                className="px-5 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transform transition-all bg-red-700 hover:bg-red-600 text-white shadow-md"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                {t('common.stop')}
                            </button>
                        ) : (
                            <button
                                onClick={handleLaunch}
                                className={`px-5 py-2 rounded-lg text-sm font-bold flex items-center gap-2 transform transition-all ${status === 'launching' || status === 'installing' || localPending ? 'bg-gray-600/50 text-gray-300 cursor-not-allowed border-gray-500' : 'bg-primary hover:bg-primary-hover text-black shadow-md border-transparent'}`}
                                disabled={status === 'launching' || status === 'installing' || localPending}
                            >
                                {status === 'launching' || localPending ? (
                                    <>
                                        <svg className="animate-spin h-5 w-5 text-white/80" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                        </svg>
                                        {localPending ? t('common.starting') : t('common.launching')}
                                    </>
                                ) : status === 'installing' ? (
                                    <>
                                        <svg className="animate-spin h-5 w-5 text-white/80" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                        </svg>
                                        {t('common.installing')}
                                    </>
                                ) : (
                                    <>
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" /></svg>
                                        {isPreparedInstance(instance) ? t('client_hub.install_and_play', 'Install & play') : t('common.play')}
                                    </>
                                )}
                            </button>
                        )}

                        { }
                        <button onClick={() => { setSettingsTab('general'); setShowSettings(true); }} className="p-2 rounded-lg bg-card/80 hover:bg-accent text-foreground font-bold border border-border transition-colors" title={t('settings.title')}>
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                        </button>

                        { }
                        <div className="relative" ref={menuRef}>
                            <button
                                onClick={() => setShowMenu(!showMenu)}
                                className="p-2 rounded-lg bg-card/80 hover:bg-accent text-foreground font-bold border border-border transition-colors"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" />
                                </svg>
                            </button>
                            {showMenu && (
                                <div className="absolute right-0 top-full mt-2 w-56 bg-card border border-border rounded-xl shadow-2xl z-50 overflow-hidden text-sm">
                                    <button
                                        onClick={() => {
                                            window.electronAPI.openInstanceFolder(instance.name);
                                            setShowMenu(false);
                                        }}
                                        className="w-full text-left px-4 py-3 hover:bg-accent flex items-center gap-3 transition-colors"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" /></svg>
                                        {t('common.open_folder')}
                                    </button>
                                    <button
                                        onClick={async () => {
                                            setShowMenu(false);
                                            addNotification('Exporting instance...', 'info');
                                            try {
                                                const res = await window.electronAPI.exportInstance(instance.name);
                                                if (res.success) addNotification(`Exported to ${res.path}`, 'success');
                                                else if (res.error !== 'Cancelled') addNotification(`Export failed: ${res.error}`, 'error');
                                            } catch (e) {
                                                addNotification(`Export failed: ${e.message}`, 'error');
                                            }
                                        }}
                                        className="w-full text-left px-4 py-3 hover:bg-accent flex items-center gap-3 transition-colors"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                                        {t('instance_details.actions.export_mcpack')}
                                    </button>
                                    <button
                                        onClick={async () => {
                                            addNotification('Preparing export...', 'info');

                                            try {
                                                const [modsRes, packsRes, shadersRes] = await Promise.all([
                                                    window.electronAPI.getMods(instance.name),
                                                    window.electronAPI.getResourcePacks(instance.name),
                                                    window.electronAPI.getShaders(instance.name)
                                                ]);

                                                if (modsRes.success) setMods(modsRes.mods);
                                                if (packsRes.success) setResourcePacks(packsRes.packs);
                                                if (shadersRes.success) setShaders(shadersRes.shaders);

                                                setCodeModalMode('export');
                                                setShowCodeModal(true);
                                            } catch (e) {
                                                console.error('Failed to prepare export:', e);
                                                addNotification('Failed to load content for export', 'error');
                                            } finally {
                                                setShowMenu(false);
                                            }
                                        }}
                                        className="w-full text-left px-4 py-3 hover:bg-accent flex items-center gap-3 transition-colors"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                        </svg>
                                        {t('instance_details.actions.export_code')}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setShowMenu(false);
                                            setShowCollaborate(true);
                                        }}
                                        className="w-full text-left px-4 py-3 hover:bg-accent flex items-center gap-3 transition-colors"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                                        </svg>
                                        {t('dashboard.context.collaborate', 'Collaborate')}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setShowMenu(false);
                                            setShowBackupManager(true);
                                        }}
                                        className="w-full text-left px-4 py-3 hover:bg-accent flex items-center gap-3 transition-colors text-primary"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0l-4-4m4-4v12" />
                                        </svg>
                                        {t('instance_details.actions.backup_manager')}
                                    </button>
                                    <button
                                        onClick={() => {
                                            setShowMenu(false);
                                            setShowReinstall(true);
                                        }}
                                        className="w-full text-left px-4 py-3 hover:bg-accent flex items-center gap-3 transition-colors text-yellow-500"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                                        {t('instance_details.actions.reinstall')}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                <div className="relative px-6 mt-3 flex gap-1" role="tablist">
                    <button onClick={() => requestTabChange('content')} className={TAB_CLASSES('content')}>{t('instance_details.tabs.content')}</button>

                    <button onClick={() => requestTabChange('files')} className={TAB_CLASSES('files')}>{t('instance_details.tabs.files', 'Files')}</button>
                    <button onClick={() => requestTabChange('worlds')} className={TAB_CLASSES('worlds')}>{t('instance_details.tabs.worlds')}</button>
                    <button onClick={() => requestTabChange('logs')} className={TAB_CLASSES('logs')}>{t('instance_details.tabs.logs')}</button>
                    {luxAccount?.loggedIn && (
                        <button onClick={() => requestTabChange('cloud')} className={TAB_CLASSES('cloud')}>
                            <span className="flex items-center gap-1.5">
                                {t('instance_details.tabs.cloud', 'Cloud')}
                                <CloudStatusBadge
                                    status={luxSync ? luxSync.statusFor(instance.name, instance.instanceId) : 'local'}
                                    compact
                                />
                            </span>
                        </button>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-hidden px-6 pt-3 pb-4">
                {activeTab === 'cloud' && (
                    <div className="h-full overflow-y-auto">
                        <div className="max-w-2xl">
                            <InstanceCloudPanel
                                instanceName={instance.name}
                                instanceId={instance.instanceId}
                            />
                        </div>
                    </div>
                )}

                {activeTab === 'content' && (
                    <div className="h-full flex flex-col min-h-0">
                        <div className="flex flex-wrap justify-between items-center gap-3 mb-3">
                            <div className="flex gap-1 bg-muted p-1 rounded-lg border border-border">
                                {!isVanilla && (
                                    <button
                                        onClick={() => { setContentView('mods'); setLocalSearchQuery(''); }}
                                        className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${contentView === 'mods' ? 'bg-primary text-black shadow-lg shadow-sm' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z" />
                                        </svg>
                                        {t('instance_details.content.mods')}
                                        {mods.length > 0 && <span className="text-xs opacity-60 tabular-nums">{mods.length}</span>}
                                    </button>
                                )}
                                <button
                                    onClick={() => { setContentView('resourcepacks'); setLocalSearchQuery(''); }}
                                    className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${contentView === 'resourcepacks' ? 'bg-primary text-black shadow-lg shadow-sm' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                    </svg>
                                    {t('instance_details.content.resourcepacks')}
                                    {resourcePacks.length > 0 && <span className="text-xs opacity-60 tabular-nums">{resourcePacks.length}</span>}
                                </button>
                                <button
                                    onClick={() => { setContentView('shaders'); setLocalSearchQuery(''); }}
                                    className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${contentView === 'shaders' ? 'bg-primary text-black shadow-lg shadow-sm' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-7.714 2.143L11 21l-2.286-6.857L1 12l7.714-2.143L11 3z" />
                                    </svg>
                                    {t('instance_details.content.shaders')}
                                    {shaders.length > 0 && <span className="text-xs opacity-60 tabular-nums">{shaders.length}</span>}
                                </button>
                            </div>

                            <div className="flex items-center gap-3">
                                {contentView === 'search' && (
                                    <div className="flex gap-1 bg-background p-1 rounded-xl border border-border mr-2 animate-in zoom-in-95 duration-200">
                                        {!isVanilla && (
                                            <button
                                                onClick={() => { setSearchCategory('mod'); setSearchOffset(0); }}
                                                className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${searchCategory === 'mod' ? 'bg-primary text-black shadow-lg shadow-sm' : 'text-muted-foreground hover:text-accent-foreground'}`}
                                            >
                                                {t('instance_details.content.mods')}
                                            </button>
                                        )}
                                        <button
                                            onClick={() => { setSearchCategory('resourcepack'); setSearchOffset(0); }}
                                            className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${searchCategory === 'resourcepack' ? 'bg-primary text-black shadow-lg shadow-sm' : 'text-muted-foreground hover:text-accent-foreground'}`}
                                        >
                                            {t('instance_details.content.packs_short')}
                                        </button>
                                        <button
                                            onClick={() => { setSearchCategory('shader'); setSearchOffset(0); }}
                                            className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${searchCategory === 'shader' ? 'bg-primary text-black shadow-lg shadow-sm' : 'text-muted-foreground hover:text-accent-foreground'}`}
                                        >
                                            {t('instance_details.content.shaders')}
                                        </button>
                                    </div>
                                )}

                                {contentView === 'search' && (
                                    <>
                                        <div className="flex gap-1 bg-background p-1 rounded-xl border border-border animate-in zoom-in-95 duration-200">
                                            <button
                                                onClick={() => { setProvider('modrinth'); setSearchOffset(0); }}
                                                className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${provider === 'modrinth' ? 'bg-primary text-black shadow-sm' : 'text-muted-foreground hover:text-accent-foreground'}`}
                                            >
                                                Modrinth
                                            </button>
                                            <button
                                                onClick={() => { setProvider('curseforge'); setSearchOffset(0); }}
                                                className={`px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${provider === 'curseforge' ? 'bg-primary text-black shadow-sm' : 'text-muted-foreground hover:text-accent-foreground'}`}
                                            >
                                                CurseForge
                                            </button>
                                        </div>
                                        <div className="w-36">
                                            <Dropdown
                                                options={[
                                                    { value: 'relevance', label: t('instance_details.search.relevance') },
                                                    { value: 'downloads', label: t('instance_details.search.downloads') },
                                                    { value: 'newest', label: t('instance_details.search.newest') },
                                                    { value: 'updated', label: t('instance_details.search.updated') }
                                                ]}
                                                value={sortMethod}
                                                onChange={(value) => { setSortMethod(value); setSearchOffset(0); }}
                                            />
                                        </div>
                                    </>
                                )}

                                {(contentView === 'mods' || contentView === 'resourcepacks' || contentView === 'shaders') && (
                                    <>
                                        <button
                                            onClick={() => { setContentView('search'); setLocalSearchQuery(''); }}
                                            className={`${clientProfile ? 'order-last gap-2 px-4 text-sm font-bold' : ''} p-2 rounded-xl border transition-all duration-300 flex items-center justify-center ${clientProfile ? 'bg-primary border-primary text-black hover:bg-primary/90' : (contentView as string) === 'search' ? 'bg-primary border-primary text-black shadow-lg shadow-sm' : 'bg-muted border-border text-muted-foreground hover:text-foreground hover:bg-accent hover:border-border'}`}
                                            title={t('instance_details.actions.add_content')}
                                        >
                                            {clientProfile ? <><Plus className="h-4 w-4" />{t('client_profiles.add_mods', 'Add mods')}</> : <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4" />
                                            </svg>}
                                        </button>
                                        {!isVanilla && Object.keys(updates).length > 0 && (
                                            <button
                                                onClick={handleUpdateAll}
                                                disabled={bulkUpdateStatus?.isRunning}
                                                className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 shadow-lg shadow-sm transition-all transform ${bulkUpdateStatus?.isRunning ? 'bg-muted text-muted-foreground cursor-not-allowed' : 'bg-primary hover:bg-primary/90 text-primary-foreground'}`}
                                            >
                                                {bulkUpdateStatus?.isRunning ? (
                                                    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                    </svg>
                                                ) : (
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                                    </svg>
                                                )}
                                                {bulkUpdateStatus?.isRunning
                                                    ? `Updating ${bulkUpdateStatus.completed}/${bulkUpdateStatus.total}`
                                                    : `${t('instance_details.actions.update_all')} (${Object.keys(updates).length})`}
                                            </button>
                                        )}
                                        {!isVanilla && (
                                            <button
                                                onClick={() => handleCheckUpdates()}
                                                disabled={checkingUpdates}
                                                className={`p-2 rounded-xl border transition-all flex items-center justify-center ${checkingUpdates ? 'bg-muted border-border text-muted-foreground cursor-not-allowed' : 'bg-muted border-border text-muted-foreground hover:text-foreground hover:bg-accent hover:border-border'}`}
                                                title={t('instance_details.actions.check_updates')}
                                            >
                                                {checkingUpdates ? (
                                                    <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                    </svg>
                                                ) : (
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                                                    </svg>
                                                )}
                                            </button>
                                        )}
                                        <div className="relative group">
                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 absolute left-3 top-3 text-muted-foreground group-focus-within:text-primary transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                                            </svg>
                                            <input
                                                type="text"
                                                placeholder={t('instance_details.content.filter_placeholder')}
                                                value={localSearchQuery}
                                                onChange={(e) => setLocalSearchQuery(e.target.value)}
                                                className="bg-muted border border-border rounded-xl py-2 pl-9 pr-3 text-sm text-foreground w-48 focus:w-64 focus:border-primary focus:bg-accent outline-none transition-all shadow-inner"
                                            />
                                        </div>
                                    </>
                                )}

                                {contentView === 'search' && (
                                    <button
                                        onClick={() => { setContentView('mods'); setLocalSearchQuery(''); }}
                                        className="p-2.5 rounded-xl transition-all duration-300 flex items-center justify-center bg-primary text-black shadow-lg shadow-sm"
                                        title={t('instance_details.actions.back_to_content')}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                )}
                            </div>
                        </div>

                        {bulkUpdateStatus && (
                            <div className="mb-4 rounded-2xl border border-border bg-card/80 p-4 shadow-lg backdrop-blur-sm animate-in fade-in slide-in-from-top-1 duration-300">
                                <div className="flex items-center gap-3">
                                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${bulkUpdateStatus.isRunning
                                        ? 'bg-primary/10 border-primary/20 text-primary'
                                        : bulkUpdateHasFailures
                                            ? 'bg-red-500/10 border-red-500/20 text-red-400'
                                            : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'}`}>
                                        {bulkUpdateStatus.isRunning ? (
                                            <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                            </svg>
                                        ) : bulkUpdateHasFailures ? (
                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M4.93 19h14.14a2 2 0 001.74-3l-7.07-12a2 2 0 00-3.48 0l-7.07 12a2 2 0 001.74 3z" />
                                            </svg>
                                        ) : (
                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                                            </svg>
                                        )}
                                    </div>

                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center justify-between gap-3">
                                            <span className="truncate text-sm font-bold text-foreground">
                                                {bulkUpdateStatus.isRunning
                                                    ? t('instance_details.updates.running', 'Updating content')
                                                    : bulkUpdateHasFailures
                                                        ? t('instance_details.updates.finished_with_errors', 'Update finished with errors')
                                                        : t('instance_details.updates.finished', 'Update complete')}
                                            </span>
                                            <span className="shrink-0 text-xs font-bold tabular-nums text-muted-foreground">
                                                {bulkUpdateStatus.completed}/{bulkUpdateStatus.total} · {bulkUpdatePercent}%
                                            </span>
                                        </div>

                                        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                                            <div
                                                className={`relative h-full rounded-full transition-[width] duration-500 ease-out ${bulkUpdateStatus.isRunning
                                                    ? 'bg-gradient-to-r from-primary/60 to-primary'
                                                    : bulkUpdateHasFailures
                                                        ? 'bg-amber-500'
                                                        : 'bg-emerald-500'}`}
                                                style={{ width: `${bulkUpdatePercent}%` }}
                                            >
                                                {bulkUpdateStatus.isRunning && (
                                                    <div className="absolute inset-0 animate-pulse rounded-full bg-white/25"></div>
                                                )}
                                            </div>
                                        </div>

                                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                                            {bulkUpdateStatus.isRunning && bulkUpdateStatus.currentName && (
                                                <span className="min-w-0 max-w-full truncate text-muted-foreground">
                                                    {bulkUpdateStatus.currentName}
                                                </span>
                                            )}
                                            {bulkUpdateStatus.successCount > 0 && (
                                                <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 font-bold text-emerald-400">
                                                    {t('instance_details.updates.success_count', { amount: bulkUpdateStatus.successCount, defaultValue: '{{amount}} updated' })}
                                                </span>
                                            )}
                                            {bulkUpdateHasFailures && (
                                                <span className="rounded-full border border-red-500/20 bg-red-500/10 px-2 py-0.5 font-bold text-red-400">
                                                    {t('instance_details.updates.failed_count', { amount: bulkUpdateStatus.failedCount, defaultValue: '{{amount}} failed' })}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {contentView === 'mods' ? (
                            <div
                                className={`flex-1 overflow-y-auto custom-scrollbar transition-all rounded-xl border border-border bg-card/40 relative ${isDragging ? 'bg-primary/5 ring-2 ring-primary ring-dashed ring-offset-4 ring-offset-background' : ''}`}
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                            >
                                {isDragging && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-primary/10 backdrop-blur-[2px] z-10 rounded-xl pointer-events-none">
                                        <div className="bg-primary text-black p-4 rounded-full shadow-md mb-2 animate-bounce">
                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                            </svg>
                                        </div>
                                        <div className="text-primary font-bold text-lg">{t('instance_details.content.drop_mods')}</div>
                                        <div className="text-[10px] text-primary/60 uppercase tracking-widest mt-1">{t('instance_details.content.accepting_jars')}</div>
                                    </div>
                                )}
                                {mods.filter(m => m.title?.toLowerCase().includes(localSearchQuery.toLowerCase()) || m.name?.toLowerCase().includes(localSearchQuery.toLowerCase())).length === 0 ? (
                                    <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
                                        <div className="text-4xl mb-4 opacity-50">📂</div>
                                        <p className="text-lg font-medium">{t('instance_details.content.no_mods')}</p>
                                        <button onClick={() => setContentView('search')} className="mt-4 text-primary hover:underline">{t('instance_details.content.browse_mods')}</button>
                                    </div>
                                ) : (
                                    mods.filter(m => m.title?.toLowerCase().includes(localSearchQuery.toLowerCase()) || m.name?.toLowerCase().includes(localSearchQuery.toLowerCase()))
                                        .sort((a, b) => Number(isLockedLuxMod(b.name)) - Number(isLockedLuxMod(a.name))
                                            || (a.title || a.name || "").localeCompare(b.title || b.name || ""))
                                        .map(mod => (
                                            <ProjectContextMenu
                                                key={mod.name}
                                                project={{ ...mod, project_type: 'mod' }}
                                                title={mod.title || mod.name}
                                                onDelete={() => handleDeleteMod(mod.name, 'mod')}
                                                deleteLabel={t('instance_details.content.delete_mod', 'Delete Mod')}
                                            >
                                            <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-border/60 hover:bg-accent/60 transition-colors group">
                                                <div className="flex min-w-0 items-center gap-3">
                                                    <RetryableListIcon
                                                        src={isLockedLuxMod(mod.name) ? './icon.png' : mod.icon}
                                                        className="w-8 h-8 rounded-md bg-background object-cover"
                                                        fallback={<div className="w-8 h-8 bg-background rounded-md flex items-center justify-center text-muted-foreground font-mono text-[9px] border border-border">{t('instance.jar_label')}</div>}
                                                    />
                                                    <div className="min-w-0">
                                                        <div className={`truncate text-sm font-semibold ${!mod.enabled ? 'text-muted-foreground line-through' : 'text-foreground'}`}>{isLockedLuxMod(mod.name) ? 'Lux Client' : mod.title || mod.name}</div>
                                                        <div className="flex gap-2 text-[10px] text-muted-foreground">
                                                            <span className="bg-background px-1.5 rounded">{mod.version || 'v?'}</span>
                                                            {clientProfile && isIncludedClientMod(mod.projectId) && (
                                                                <span className="rounded bg-emerald-500/15 px-1.5 font-semibold text-emerald-400">{t('client_profiles.included', 'Included by Lux')}</span>
                                                            )}
                                                            {authorChip(`mods/${mod.name}`)}
                                                            <span className="truncate opacity-50">{mod.name}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex shrink-0 items-center gap-2">
                                                    {updates[mod.projectId] && (
                                                        <button
                                                            onClick={() => handleUpdateMod(updates[mod.projectId])}
                                                            disabled={updatingMod === mod.projectId}
                                                            className={`p-1.5 rounded-md transition-all transform ${updatingMod === mod.projectId ? 'bg-green-500/10 text-green-500 animate-pulse' : 'bg-green-500/20 text-green-400 hover:bg-green-500 hover:text-black'}`}
                                                            title={`Update to ${updates[mod.projectId].newVersionNumber}`}
                                                        >
                                                            {updatingMod === mod.projectId ? (
                                                                <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                                </svg>
                                                            ) : (
                                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                                                </svg>
                                                            )}
                                                        </button>
                                                    )}
                                                    {isLockedLuxMod(mod.name) ? (
                                                        <span
                                                            className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary"
                                                            title={t('lux_mod.locked', 'Lux Client is part of this instance and cannot be removed.')}
                                                        >
                                                            <Lock className="h-3.5 w-3.5" />
                                                            {t('client_profiles.always_on', 'Always on')}
                                                        </span>
                                                    ) : (<>
                                                    <ToggleBox
                                                        checked={mod.enabled}
                                                        onChange={() => handleToggleMod(mod.name)}
                                                    />
                                                    <button
                                                        onClick={() => handleDeleteMod(mod.name, 'mod')}
                                                        className="rounded-md p-1.5 text-muted-foreground opacity-60 transition-all hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100"
                                                        title={t('instance_details.content.delete_mod', 'Delete Mod')}
                                                        aria-label={t('instance_details.content.delete_mod', 'Delete Mod')}
                                                    >
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                                                    </button>
                                                    </>)}
                                                </div>
                                            </div>
                                            </ProjectContextMenu>
                                        ))
                                )}
                            </div>
                        ) : contentView === 'resourcepacks' ? (
                            <div
                                className={`flex-1 overflow-y-auto custom-scrollbar transition-all rounded-xl border border-border bg-card/40 relative ${isDragging ? 'bg-primary/5 ring-2 ring-primary ring-dashed ring-offset-4 ring-offset-background' : ''}`}
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                            >
                                {isDragging && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-primary/10 backdrop-blur-[2px] z-10 rounded-xl pointer-events-none">
                                        <div className="bg-primary text-black p-4 rounded-full shadow-md mb-2 animate-bounce">
                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                            </svg>
                                        </div>
                                        <div className="text-primary font-bold text-lg">{t('instance_details.content.drop_packs')}</div>
                                        <div className="text-[10px] text-primary/60 uppercase tracking-widest mt-1">{t('instance_details.content.accepting_archives')}</div>
                                    </div>
                                )}
                                {loadingResourcePacks ? (
                                    <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
                                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4"></div>
                                        <p>{t('instance_details.content.listing_packs')}</p>
                                    </div>
                                ) : resourcePacks.filter(p => p.title?.toLowerCase().includes(localSearchQuery.toLowerCase()) || p.name?.toLowerCase().includes(localSearchQuery.toLowerCase())).length === 0 ? (
                                    <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
                                        <div className="text-4xl mb-4 opacity-50">🎨</div>
                                        <p className="text-lg font-medium">{t('instance_details.content.no_packs')}</p>
                                        <p className="text-sm opacity-50 mb-4">{t('instance_details.content.check_folder_packs')}</p>
                                        <button onClick={() => { setContentView('search'); setSearchCategory('resourcepack'); }} className="mt-4 text-primary hover:underline font-bold">{t('instance_details.content.browse_packs')}</button>
                                    </div>
                                ) : (
                                    resourcePacks.filter(p => p.title?.toLowerCase().includes(localSearchQuery.toLowerCase()) || p.name?.toLowerCase().includes(localSearchQuery.toLowerCase()))
                                        .sort((a, b) => (a.title || a.name || "").localeCompare(b.title || b.name || ""))
                                        .map(pack => (
                                            <ProjectContextMenu
                                                key={pack.name}
                                                project={{ ...pack, project_type: 'resourcepack' }}
                                                title={pack.title || pack.name}
                                                onDelete={() => handleDeleteMod(pack.name, 'resourcepack')}
                                                deleteLabel={t('instance_details.content.delete_resourcepack', 'Delete Resource Pack')}
                                            >
                                            <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-border/60 hover:bg-accent/60 transition-colors group">
                                                <div className="flex min-w-0 items-center gap-3">
                                                    <RetryableListIcon
                                                        src={pack.icon}
                                                        className="w-8 h-8 rounded-md bg-background object-cover"
                                                        fallback={<div className="w-8 h-8 bg-background rounded-md flex items-center justify-center text-muted-foreground font-mono text-[7px] border border-border text-center leading-tight whitespace-pre-line">{t('instance.res_pack_label')}</div>}
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="truncate text-sm font-semibold text-foreground">{pack.title}</div>
                                                        <div className="flex gap-2 text-[10px] text-muted-foreground">
                                                            {pack.version && <span className="bg-background px-1.5 rounded">{pack.version}</span>}
                                                            {authorChip(`resourcepacks/${pack.name}`)}
                                                            <span className="truncate opacity-50">{pack.name}</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex shrink-0 items-center gap-2">
                                                    {updates[pack.projectId] && (
                                                        <button
                                                            onClick={() => handleUpdateMod(updates[pack.projectId])}
                                                            disabled={updatingMod === pack.projectId}
                                                            className={`p-1.5 rounded-md transition-all transform ${updatingMod === pack.projectId ? 'bg-green-500/10 text-green-500 animate-pulse' : 'bg-green-500/20 text-green-400 hover:bg-green-500 hover:text-black'}`}
                                                            title={`Update to ${updates[pack.projectId].newVersionNumber}`}
                                                        >
                                                            {updatingMod === pack.projectId ? (
                                                                <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                                </svg>
                                                            ) : (
                                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                                                </svg>
                                                            )}
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => handleDeleteMod(pack.name, 'resourcepack')}
                                                        className="rounded-md p-1.5 text-muted-foreground opacity-60 transition-all hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100"
                                                        title={t('instance_details.content.delete_resourcepack', 'Delete Resource Pack')}
                                                        aria-label={t('instance_details.content.delete_resourcepack', 'Delete Resource Pack')}
                                                    >
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                                                    </button>
                                                </div>
                                            </div>
                                            </ProjectContextMenu>
                                        ))
                                )}
                            </div>
                        ) : contentView === 'shaders' ? (
                            <div
                                className={`flex-1 overflow-y-auto custom-scrollbar transition-all rounded-xl border border-border bg-card/40 relative ${isDragging ? 'bg-primary/5 ring-2 ring-primary ring-dashed ring-offset-4 ring-offset-background' : ''}`}
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                            >
                                {isDragging && (
                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-primary/10 backdrop-blur-[2px] z-10 rounded-xl pointer-events-none">
                                        <div className="bg-primary text-black p-4 rounded-full shadow-md mb-2 animate-bounce">
                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                            </svg>
                                        </div>
                                        <div className="text-primary font-bold text-lg">{t('instance_details.content.drop_shaders')}</div>
                                        <div className="text-[10px] text-primary/60 uppercase tracking-widest mt-1">{t('instance_details.content.accepting_archives')}</div>
                                    </div>
                                )}
                                {loadingShaders ? (
                                    <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
                                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mb-4"></div>
                                        <p>{t('instance_details.content.listing_shaders')}</p>
                                    </div>
                                ) : shaders.filter(s => s.title?.toLowerCase().includes(localSearchQuery.toLowerCase()) || s.name?.toLowerCase().includes(localSearchQuery.toLowerCase())).length === 0 ? (
                                    <div className="flex flex-col items-center justify-center h-64 text-muted-foreground">
                                        <div className="text-4xl mb-4 opacity-50">✨</div>
                                        <p className="text-lg font-medium">{t('instance_details.content.no_shaders')}</p>
                                        <p className="text-sm opacity-50 mb-4">{t('instance_details.content.check_folder_shaders')}</p>
                                        <button onClick={() => { setContentView('search'); setSearchCategory('shader'); }} className="mt-4 text-primary hover:underline font-bold">{t('instance_details.content.browse_shaders')}</button>
                                    </div>
                                ) : (
                                    shaders.filter(s => s.title?.toLowerCase().includes(localSearchQuery.toLowerCase()) || s.name?.toLowerCase().includes(localSearchQuery.toLowerCase()))
                                        .sort((a, b) => (a.title || a.name || "").localeCompare(b.title || b.name || ""))
                                        .map(shader => (
                                            <ProjectContextMenu
                                                key={shader.name}
                                                project={{ ...shader, project_type: 'shader' }}
                                                title={shader.title || shader.name}
                                                onDelete={() => handleDeleteMod(shader.name, 'shader')}
                                                deleteLabel={t('instance_details.content.delete_shader', 'Delete Shader')}
                                            >
                                            <div className="flex items-center justify-between gap-3 px-3 py-1.5 border-b border-border/60 hover:bg-accent/60 transition-colors group">
                                                <div className="flex min-w-0 items-center gap-3">
                                                    <RetryableListIcon
                                                        src={shader.icon}
                                                        className="w-8 h-8 rounded-md bg-background object-cover"
                                                        fallback={<div className="w-10 h-10 bg-primary/20 rounded-lg flex items-center justify-center text-primary font-mono text-[10px] border border-primary/20 text-center leading-tight whitespace-pre-line">{t('instance.shader_label')}</div>}
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="truncate text-sm font-semibold text-foreground">{shader.title}</div>
                                                        <div className="flex gap-2 text-[10px] text-muted-foreground">
                                                            {authorChip(`shaderpacks/${shader.name}`)}
                                                            <span className="truncate opacity-50">{shader.name}</span>
                                                        </div>
                                                        <button
                                                            onClick={(e) => { e.stopPropagation(); handlePreview(shader); }}
                                                            className="text-[10px] bg-muted hover:bg-accent text-foreground px-2 py-0.5 rounded mt-1 border border-border flex items-center gap-1 transition-colors"
                                                        >
                                                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                                            {t('instance_details.content.preview')}
                                                        </button>
                                                    </div>
                                                </div>
                                                <div className="flex shrink-0 items-center gap-2">
                                                    {updates[shader.projectId] && (
                                                        <button
                                                            onClick={() => handleUpdateMod(updates[shader.projectId])}
                                                            disabled={updatingMod === shader.projectId}
                                                            className={`p-1.5 rounded-md transition-all transform ${updatingMod === shader.projectId ? 'bg-green-500/10 text-green-500 animate-pulse' : 'bg-green-500/20 text-green-400 hover:bg-green-500 hover:text-black'}`}
                                                            title={`Update to ${updates[shader.projectId].newVersionNumber}`}
                                                        >
                                                            {updatingMod === shader.projectId ? (
                                                                <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                                </svg>
                                                            ) : (
                                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                                                </svg>
                                                            )}
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => handleDeleteMod(shader.name, 'shader')}
                                                        className="rounded-md p-1.5 text-muted-foreground opacity-60 transition-all hover:bg-red-500/15 hover:text-red-400 group-hover:opacity-100"
                                                        title={t('instance_details.content.delete_shader', 'Delete Shader')}
                                                        aria-label={t('instance_details.content.delete_shader', 'Delete Shader')}
                                                    >
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                                                    </button>
                                                </div>
                                            </div>
                                            </ProjectContextMenu>
                                        ))
                                )}
                            </div>
                        ) : (
                            <div className="flex-1 min-h-0 flex flex-col">
                                <form onSubmit={handleSearch} className="flex items-center gap-2 mb-3 animate-in fade-in slide-in-from-top-2 duration-300">
                                    <div className="relative group w-full max-w-md">
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground group-focus-within:text-primary transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                                        <input
                                            type="text"
                                            value={searchQuery}
                                            onChange={(e) => setSearchQuery(e.target.value)}
                                            placeholder={t('instance_details.search.placeholder')}
                                            className="w-full h-9 bg-muted border border-border rounded-lg pl-9 pr-3 text-sm text-foreground focus:border-primary outline-none transition-all"
                                            autoFocus
                                        />
                                    </div>
                                    <button
                                        type="submit"
                                        className="h-9 px-3 shrink-0 bg-primary hover:bg-primary-hover text-black text-xs font-bold rounded-lg border border-transparent transition-all flex items-center gap-1.5"
                                        title={t('instance_details.search.search_btn')}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                                        {t('instance_details.search.search_btn')}
                                    </button>
                                    <div className="ml-auto text-xs text-muted-foreground whitespace-nowrap pl-2">
                                        {linkNotice
                                            ? <span className="text-amber-500">{linkNotice}</span>
                                            : t('instance_details.search.showing_results', { count: searchResults.length })}
                                    </div>
                                </form>

                                <div className="flex-1 min-h-0 overflow-y-auto pr-1 custom-scrollbar">
                                    {searching ? (
                                        <div className="flex justify-center py-20"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div></div>
                                    ) : searchResults.length === 0 ? (
                                        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
                                            <div className="text-4xl mb-4">🔍</div>
                                            <p>{linkNotice || t('instance_details.search.no_results', { query: searchQuery })}</p>
                                        </div>
                                    ) : (
                                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6 gap-3">
                                            {searchResults.map(result => {
                                                const status = installationStatus[result.project_id];
                                                return (
                                                    <ProjectContextMenu key={result.project_id} project={result}>
                                                        <div
                                                            className="group bg-card p-3 rounded-xl border border-border hover:border-primary/50 transition-colors cursor-pointer flex flex-col h-full min-h-[168px]"
                                                            onClick={() => handleViewProject(result)}
                                                        >
                                                            <div className="flex items-start gap-2.5">
                                                                <img
                                                                    src={result.icon_url || 'https://cdn.modrinth.com/placeholder.svg'}
                                                                    alt=""
                                                                    loading="lazy"
                                                                    className="w-11 h-11 rounded-lg bg-background object-cover shrink-0"
                                                                    onError={(e) => { (e.target as HTMLImageElement).src = 'https://cdn.modrinth.com/placeholder.svg'; }}
                                                                />
                                                                <div className="min-w-0 flex-1">
                                                                    <h3 className="font-bold text-sm leading-tight text-foreground line-clamp-2" title={result.title}>{result.title}</h3>
                                                                    {result.author && <p className="text-[11px] text-muted-foreground truncate mt-0.5">{result.author}</p>}
                                                                </div>
                                                            </div>
                                                            <p className="text-xs text-muted-foreground line-clamp-2 mt-2 leading-snug flex-1">{result.description}</p>
                                                            <div className="flex items-center gap-1 mt-2 flex-wrap">
                                                                {getSourceTags(result.source, result.sources).map((sourceTag) => (
                                                                    <span key={`${result.project_id}-${sourceTag}`} className="text-[9px] bg-background text-muted-foreground px-1.5 py-0.5 rounded border border-border uppercase">{sourceTag}</span>
                                                                ))}
                                                                {Number(result.downloads) > 0 && (
                                                                    <span className="text-[9px] bg-background text-muted-foreground px-1.5 py-0.5 rounded border border-border flex items-center gap-0.5">
                                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-2.5 w-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                                                        {formatCompactNumber(result.downloads)}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-1.5 mt-2">
                                                                <button
                                                                    onClick={(e) => { e.stopPropagation(); handleInstall(result); }}
                                                                    disabled={status === 'installing' || status === 'success'}
                                                                    className={`flex-1 h-8 rounded-lg font-bold text-xs transition-all border border-border flex items-center justify-center gap-1.5 ${status === 'success' ? 'bg-emerald-500 text-white' :
                                                                        status === 'failed' ? 'bg-red-500/20 text-red-500' :
                                                                            status === 'installing' ? 'bg-muted text-muted-foreground cursor-wait' :
                                                                                'bg-muted hover:bg-primary hover:text-black text-foreground'
                                                                        }`}
                                                                    title="Install latest version"
                                                                >
                                                                    {status === 'installing' ? (
                                                                        <div className="h-3.5 w-3.5 border-2 border-white/20 border-t-white rounded-full animate-spin"></div>
                                                                    ) : status === 'success' ? (
                                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>
                                                                    ) : status === 'failed' ? (
                                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                                                    ) : (
                                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                                                    )}
                                                                    {status === 'installing' ? t('instance_details.search.installing') :
                                                                        status === 'success' ? t('instance_details.search.installed') :
                                                                            status === 'failed' ? t('instance_details.search.failed') : t('instance_details.search.install')}
                                                                </button>
                                                                {result.project_type === 'shader' && (
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handlePreview(result); }}
                                                                        className="h-8 w-8 shrink-0 rounded-lg bg-muted hover:bg-accent text-foreground border border-border flex items-center justify-center transition-colors"
                                                                        title="Preview"
                                                                    >
                                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </ProjectContextMenu>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                { }
                                <div className="flex justify-between items-center bg-card p-1.5 rounded-xl border border-border shrink-0 mt-3">
                                    <button
                                        onClick={handlePrevPage}
                                        disabled={searchOffset === 0 || searching}
                                        className={`px-4 py-1.5 rounded-lg bg-muted hover:bg-accent disabled:opacity-30 disabled:cursor-not-allowed transition-colors font-bold text-xs flex items-center gap-2 ${searchOffset === 0 ? 'invisible' : ''}`}
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                                        {t('instance_details.search.previous')}
                                    </button>
                                    <div className="flex flex-col items-center">
                                        <span className="text-foreground font-bold text-sm">
                                            {Math.floor(searchOffset / limit) + 1}
                                        </span>
                                        <span className="text-[10px] text-muted-foreground uppercase tracking-widest font-bold">
                                            {t('instance_details.search.page_of', { count: Math.ceil(totalHits / limit) || 1 })}
                                        </span>
                                    </div>
                                    <button
                                        onClick={handleNextPage}
                                        disabled={searchOffset + limit >= totalHits || searching}
                                        className={`px-4 py-1.5 rounded-lg bg-muted hover:bg-accent disabled:opacity-30 disabled:cursor-not-allowed transition-colors font-bold text-xs flex items-center gap-2 ${searchOffset + limit >= totalHits ? 'invisible' : ''}`}
                                    >
                                        {t('instance_details.search.next')}
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
                {activeTab === 'worlds' && (
                    <div className="flex flex-col gap-6 overflow-y-auto pr-2 custom-scrollbar flex-1 min-h-0">
                        { }
                        <div className="flex items-center justify-between mb-8">
                            <div>
                                <h2 className="text-2xl font-bold text-foreground flex items-center gap-3">
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                    {t('instance_details.worlds.local_worlds')}
                                </h2>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {worlds.length === 0 ? (
                                <div className="col-span-full flex flex-col items-center justify-center py-20 text-muted-foreground bg-muted rounded-xl border border-dashed border-border">
                                    <div className="text-5xl mb-4 opacity-50">🌍</div>
                                    <p className="text-lg font-medium">{t('instance_details.worlds.no_worlds')}</p>
                                </div>
                            ) : (
                                worlds.map(world => (
                                    <div key={world.folderName} className="bg-card rounded-xl border border-border hover:border-border transition-all flex flex-col group overflow-hidden shadow-lg">
                                        { }
                                        <div className="relative h-32 bg-background overflow-hidden shrink-0">
                                            {world.hasIcon ? (
                                                <img src={world.iconData} alt="" className="w-full h-full object-cover transition-transform duration-500" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-5xl bg-gradient-to-br from-green-900/20 to-blue-900/20 text-white/10 group-hover:text-white/20 transition-colors">
                                                    🌍
                                                </div>
                                            )}
                                            { }
                                            <div className="absolute top-3 left-3 flex gap-2">
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shadow-lg ${world.gameMode === 'Creative' ? 'bg-purple-500/80 text-white' :
                                                    world.gameMode === 'Survival' ? 'bg-green-500/80 text-white' :
                                                        world.gameMode === 'Adventure' ? 'bg-orange-500/80 text-white' :
                                                            world.gameMode === 'Spectator' ? 'bg-blue-500/80 text-white' :
                                                                'bg-gray-500/80 text-white'
                                                    }`}>
                                                    {world.gameMode || 'Unknown'}
                                                </span>
                                                {world.hardcore && (
                                                    <span className="bg-black/80 text-red-500 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider shadow-lg border border-red-500/30">
                                                        {t('instance_details.worlds.hardcore')}
                                                    </span>
                                                )}
                                            </div>
                                            { }
                                            <div className="absolute bottom-3 right-3">
                                                <span className="bg-black/60 backdrop-blur-md text-white/70 px-2 py-0.5 rounded-md text-[10px] font-bold border border-white/5">
                                                    {world.version || 'Unknown'}
                                                </span>
                                            </div>
                                        </div>

                                        { }
                                        <div className="p-4 flex-1 flex flex-col">
                                            <h3 className="text-foreground font-bold text-lg truncate group-hover:text-primary transition-colors mb-1" title={world.name}>
                                                {world.name}
                                            </h3>

                                            <div className="grid grid-cols-2 gap-2 mt-auto pt-4 border-t border-border">
                                                <div className="flex flex-col">
                                                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">{t('instance_details.worlds.last_played')}</span>
                                                    <span className="text-xs text-foreground truncate" title={formatWorldDate(world.lastPlayed)}>
                                                        {formatWorldDate(world.lastPlayed)}
                                                    </span>
                                                </div>
                                                <div className="flex flex-col items-end">
                                                    <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">{t('instance_details.worlds.size')}</span>
                                                    <span className="text-xs text-foreground">
                                                        {formatSize(world.size)}
                                                    </span>
                                                </div>
                                            </div>

                                            { }
                                            <div className="grid grid-cols-4 gap-2 mt-4 pt-4 border-t border-border">
                                                <button
                                                    onClick={() => handleOpenWorldFolder(world)}
                                                    className="p-2 bg-muted hover:bg-accent text-muted-foreground hover:text-accent-foreground rounded-lg transition-all flex items-center justify-center group/btn"
                                                    title={t('common.open_folder')}
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                                                    </svg>
                                                </button>
                                                <button
                                                    onClick={() => handleWorldBackupManager(world)}
                                                    className="p-2 bg-muted hover:bg-accent text-muted-foreground hover:text-accent-foreground rounded-lg transition-all flex items-center justify-center group/btn"
                                                    title={t('instance_details.actions.backup_manager')}
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a2 2 0 002 2h12a2 2 0 002-2v-1m-4-8l-4-4m0 0l-4-4m4-4v12" />
                                                    </svg>
                                                </button>
                                                <button
                                                    onClick={() => handleExportWorld(world)}
                                                    className="p-2 bg-muted hover:bg-accent text-muted-foreground hover:text-accent-foreground rounded-lg transition-all flex items-center justify-center group/btn"
                                                    title={t('instance_details.worlds.export_zip')}
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
                                                    </svg>
                                                </button>
                                                <button
                                                    onClick={() => setWorldToDelete(world)}
                                                    className="p-2 bg-red-500/5 hover:bg-red-500/20 text-red-500/70 hover:text-red-500 rounded-lg transition-all flex items-center justify-center group/btn"
                                                    title={t('instance_details.worlds.delete_world')}
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                    </svg>
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                )}
                {activeTab === 'logs' && (
                    <div
                        className="flex flex-col h-full bg-background rounded-xl border border-border overflow-hidden shadow-inner"
                        style={{ backgroundColor: 'rgba(var(--background-dark-color-rgb, 17, 17, 17), var(--console-opacity, 0.8))' }}
                    >
                        { }
                        <div className="flex items-center justify-between p-2 bg-card border-b border-border">
                            <div className="relative w-56">
                                <LogFilePicker
                                    files={logFiles}
                                    value={selectedLog}
                                    onChange={(name) => {
                                        setShowLastRun(false);
                                        setSelectedLog(name);
                                    }}
                                />
                            </div>

                            <div className="flex gap-4">
                                {['Info', 'Warn', 'Error', 'Debug'].map(level => (
                                    <label key={level} className="flex items-center gap-2 cursor-pointer select-none group">
                                        <div className={`w-3 h-3 rounded flex items-center justify-center border ${logFilters[level.toLowerCase()] ? 'bg-primary border-primary' : 'border-gray-600 bg-transparent'}`}>
                                            {logFilters[level.toLowerCase()] && <svg className="w-2.5 h-2.5 text-black" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>}
                                        </div>
                                        <input
                                            type="checkbox"
                                            checked={logFilters[level.toLowerCase()]}
                                            onChange={() => setLogFilters(prev => ({ ...prev, [level.toLowerCase()]: !prev[level.toLowerCase()] }))}
                                            className="hidden"
                                        />
                                        <span className={`text-xs font-bold uppercase ${logFilters[level.toLowerCase()] ? 'text-foreground' : 'text-muted-foreground group-hover:text-accent-foreground'}`}>{level}</span>
                                    </label>
                                ))}
                            </div>

                            <div className="flex gap-2">
                                <label className="flex items-center gap-2 cursor-pointer select-none group mr-2">
                                    <div className={`w-3 h-3 rounded flex items-center justify-center border ${autoScroll ? 'bg-primary border-primary' : 'border-gray-600 bg-transparent'}`}>
                                        {autoScroll && <svg className="w-2.5 h-2.5 text-black" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>}
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={autoScroll}
                                        onChange={() => setAutoScroll(prev => !prev)}
                                        className="hidden"
                                    />
                                    <span className={`text-xs font-bold uppercase ${autoScroll ? 'text-foreground' : 'text-muted-foreground group-hover:text-accent-foreground'}`}>{t('instance_details.logs.auto_scroll')}</span>
                                </label>
                                <button onClick={() => { loadLogFiles(); loadLog(); }} className="px-3 py-1 bg-muted hover:bg-accent rounded-lg text-xs font-bold text-foreground uppercase tracking-wide border border-border transition-colors">{t('instance_details.logs.refresh')}</button>
                                <button
                                    onClick={handleUploadLog}
                                    disabled={isUploadingLog}
                                    className="px-3 py-1 bg-muted hover:bg-accent disabled:opacity-60 disabled:cursor-not-allowed rounded-lg text-xs font-bold text-foreground uppercase tracking-wide border border-border transition-colors"
                                >
                                    {isUploadingLog ? t('common.loading', 'Loading...') : t('instance_details.logs.upload', 'Upload')}
                                </button>
                                <button onClick={handleCopyLog} className="px-3 py-1 bg-muted hover:bg-accent rounded-lg text-xs font-bold text-foreground uppercase tracking-wide border border-border transition-colors">{t('instance_details.logs.copy')}</button>
                                <button onClick={() => setLog('')} className="px-3 py-1 bg-muted hover:bg-red-500/20 hover:text-red-400 rounded-lg text-xs font-bold text-foreground uppercase tracking-wide border border-border transition-colors">{t('instance_details.logs.clear')}</button>
                            </div>
                        </div>

                        { }
                        {/* select-text, weil der Body der App auf select-none steht -- sinnvoll
                            fuer eine Oberflaeche, die man bedient, aber nicht fuer ein Log, das
                            man liest und weitergibt. Ohne das liess sich hier keine einzige
                            Zeile markieren, und der Copy-Knopf daneben nimmt immer alles. */}
                        {selectedLog === 'latest.log' && showLastRun && !isRunning && !isLaunching && (
                            <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-border bg-card/70 text-xs text-muted-foreground">
                                <span>{t('instance_details.logs.last_run_banner', 'Instance is not running - this is the log of the last start.')}</span>
                                <button
                                    onClick={() => setShowLastRun(false)}
                                    className="px-2 py-0.5 rounded-md bg-muted hover:bg-accent text-[10px] font-bold uppercase tracking-wide text-foreground border border-border transition-colors"
                                >
                                    {t('instance_details.logs.hide_last_run', 'Hide')}
                                </button>
                            </div>
                        )}
                        <div ref={logContainerRef} className="flex-1 overflow-y-auto p-4 font-mono text-xs text-foreground custom-scrollbar select-text cursor-text">
                            {selectedLog === 'latest.log' && !showLastRun && !isRunning && !isLaunching && visibleLogLines.length === 0 ? (
                                <div className="flex flex-col items-center gap-3 py-10 text-center font-sans">
                                    <div className="text-muted-foreground italic">
                                        {t('instance_details.logs.not_running', 'The instance is not running. The log of the next start will appear here.')}
                                    </div>
                                    <button
                                        onClick={() => setShowLastRun(true)}
                                        className="px-3 py-1 bg-muted hover:bg-accent rounded-lg text-xs font-bold text-foreground uppercase tracking-wide border border-border transition-colors"
                                    >
                                        {t('instance_details.logs.show_last_run', 'Show log of the last start')}
                                    </button>
                                </div>
                            ) : visibleLogLines.length > 0 ? (
                                <>
                                    {hiddenLogLineCount > 0 && (
                                        <div className="mb-2 rounded-lg border border-border bg-card/70 px-3 py-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                                            {t('instance_details.logs.truncated', {
                                                amount: hiddenLogLineCount,
                                                defaultValue: '{{amount}} older lines hidden - use Copy or Upload for the complete log'
                                            })}
                                        </div>
                                    )}
                                    {visibleLogLines.map((line, i) => (
                                        <div key={i} className={`whitespace-pre-wrap leading-relaxed py-0.5 border-b border-transparent hover:bg-accent ${line.tone === 'error' ? 'text-red-400 font-bold' : line.tone === 'warn' ? 'text-yellow-400' : 'text-muted-foreground'}`}>
                                            {line.text}
                                        </div>
                                    ))}
                                </>
                            ) : (
                                <div className="text-muted-foreground italic py-10 text-center">
                                    {t('instance_details.logs.no_logs')}
                                </div>
                            )}
                        </div>
                    </div>
                )
                }
                {activeTab === 'files' && (
                    <div className="h-full">
                        <InstanceFileBrowser
                            ref={instanceFileBrowserRef}
                            instanceName={instance.name}
                            onDirtyChange={setFileTabHasUnsavedChanges}
                        />
                    </div>
                )}
            </div >

            {showUnsavedFileModal && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[120] flex items-center justify-center p-4">
                    <div className="bg-card border border-border rounded-xl p-6 w-full max-w-lg shadow-2xl animate-in fade-in zoom-in duration-200">
                        <h3 className="text-xl font-bold text-foreground mb-2">
                            {t('instance_details.files.unsaved_title', 'Unsaved changes')}
                        </h3>
                        <p className="text-muted-foreground mb-6">
                            {t('instance_details.files.unsaved_desc', 'You have unsaved changes in the current file. What do you want to do?')}
                        </p>
                        <div className="flex gap-3">
                            <button
                                onClick={closeUnsavedFileModal}
                                className="flex-1 px-4 py-2 rounded-xl bg-muted hover:bg-accent text-foreground font-bold transition-all"
                            >
                                {t('instance_details.files.back_to_file', 'Back to file')}
                            </button>
                            <button
                                onClick={continueTabSwitchWithoutSave}
                                className="flex-1 px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 text-red-300 font-bold border border-red-500/30 transition-all"
                            >
                                {t('instance_details.files.discard_changes', 'Do not save')}
                            </button>
                            <button
                                onClick={saveThenContinueTabSwitch}
                                disabled={isSavingUnsavedFile}
                                className="flex-1 px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover disabled:opacity-60 text-black font-bold transition-all"
                            >
                                {isSavingUnsavedFile ? t('common.loading', 'Loading...') : t('common.save', 'Save')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            { }
            {
                showSettings && (
                    <InstanceSettingsModal
                        instance={instance}
                        instanceStatus={status}
                        initialTab={settingsTab}
                        onClose={() => setShowSettings(false)}
                        onSave={handleSettingsSave}
                        onDelete={onBack}
                    />
                )
            }

            { }
            {
                showReinstall && (
                    <ReinstallModal
                        instance={instance}
                        onClose={() => setShowReinstall(false)}
                        onConfirm={async (type, options) => {
                            setShowReinstall(false);
                            try {
                                const res = await window.electronAPI.reinstallInstance(instance.name, type, options);
                                if (res?.success) {
                                    addNotification(t('instance_details.actions.reinstall_started', 'Reinstall started'), 'success');
                                } else {
                                    addNotification('Reinstall failed: ' + (res?.error || 'Unknown error'), 'error');
                                }
                            } catch (e) {
                                addNotification('Reinstall error: ' + e.message, 'error');
                            }
                        }}
                    />
                )
            }

            { }
            {
                showCodeModal && (
                    <ModpackCodeModal
                        isOpen={showCodeModal}
                        onClose={() => setShowCodeModal(false)}
                        mode={codeModalMode}
                        instanceData={instance}
                        mods={mods}
                        resourcePacks={resourcePacks}
                        shaders={shaders}
                        onImportComplete={handleCodeImportComplete}
                    />
                )
            }

            { }
            {
                selectedProject && (
                    <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-8 backdrop-blur-sm" onClick={() => setSelectedProject(null)}>
                        <div className="bg-popover w-full max-w-3xl max-h-[80vh] rounded-xl border border-border flex flex-col overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
                            { }
                            <div className="p-6 border-b border-border flex items-center gap-4">
                                <img src={selectedProject.icon_url || 'https://cdn.modrinth.com/placeholder.svg'} alt="" className="w-16 h-16 rounded-xl bg-card" />
                                <div className="flex-1">
                                    <h2 className="text-2xl font-bold">{selectedProject.title}</h2>
                                    <p className="text-muted-foreground text-sm">{selectedProject.description}</p>
                                </div>
                                <button onClick={() => setSelectedProject(null)} className="text-muted-foreground hover:text-accent-foreground p-2 hover:bg-accent rounded-lg transition-colors">
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                </button>
                            </div>

                            { }
                            <div className="flex-1 overflow-y-auto p-4">
                                {loadingVersions ? (
                                    <div className="flex justify-center py-20"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div></div>
                                ) : projectVersions.length === 0 ? (
                                    <div className="text-center text-muted-foreground py-20">{t('search.no_versions')}</div>
                                ) : (
                                    <div className="space-y-2">
                                        {projectVersions.map(version => {
                                            const isCompatible = version.game_versions?.includes(instance.version) && version.loaders?.some(l => l.toLowerCase() === modrinthLoaderOf(instance));
                                            return (
                                                <div key={version.id} className={`p-4 rounded-xl border flex items-center gap-4 ${isCompatible ? 'bg-card border-primary/30' : 'bg-card border-border'}`}>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="font-bold text-foreground">{version.version_number}</span>
                                                            <span className={`text-xs px-2 py-0.5 rounded ${version.version_type === 'release' ? 'bg-green-500/20 text-green-400' : version.version_type === 'beta' ? 'bg-yellow-500/20 text-yellow-400' : 'bg-red-500/20 text-red-400'}`}>
                                                                {version.version_type}
                                                            </span>
                                                            {isCompatible && <span className="text-xs px-2 py-0.5 rounded bg-primary/20 text-primary">{t('instance_details.project.compatible')}</span>}
                                                        </div>
                                                        <div className="text-xs text-muted-foreground mt-1 flex flex-wrap gap-2">
                                                            <span>MC: {version.game_versions?.slice(0, 5).join(', ')}{version.game_versions?.length > 5 ? '...' : ''}</span>
                                                            <span>|</span>
                                                            <span>{version.loaders?.join(', ')}</span>
                                                        </div>
                                                    </div>
                                                    <button
                                                        onClick={() => handleInstallVersion(version)}
                                                        className="bg-muted hover:bg-primary hover:text-black text-foreground px-4 py-2 rounded-lg font-bold text-sm transition-all border border-border flex items-center gap-2 shrink-0"
                                                    >
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                                        {t('search.install')}
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )
            }

            { }
            {
                showPreviewModal && previewProject && (
                    <div className="fixed inset-0 bg-black/90 backdrop-blur-md z-[200] flex items-center justify-center p-4 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                        <div className="bg-card w-full max-w-5xl h-[85vh] rounded-xl border border-border shadow-2xl flex flex-col overflow-hidden animate-scale-in">
                            { }
                            <div className="p-6 border-b border-border flex justify-between items-start bg-background">
                                <div className="flex gap-4">
                                    <img
                                        src={previewProject.icon_url || 'https://cdn.modrinth.com/placeholder.svg'}
                                        className="w-16 h-16 rounded-xl shadow-lg"
                                        alt=""
                                    />
                                    <div>
                                        <h2 className="text-2xl font-bold text-foreground mb-1">{previewProject.title}</h2>
                                        <p className="text-muted-foreground text-sm max-w-xl line-clamp-2">{previewProject.description}</p>
                                    </div>
                                </div>
                                <button
                                    onClick={() => setShowPreviewModal(false)}
                                    className="p-2 hover:bg-accent rounded-lg transition-colors text-muted-foreground hover:text-accent-foreground"
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                </button>
                            </div>

                            { }
                            <div className="flex-1 overflow-y-auto custom-scrollbar p-6 bg-background/50">
                                {previewProject.gallery && previewProject.gallery.length > 0 ? (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {previewProject.gallery.map((img, idx) => (
                                            <div
                                                key={idx}
                                                className="relative group rounded-xl overflow-hidden border border-border bg-background aspect-video cursor-zoom-in"
                                                onClick={() => setLightboxIndex(idx)}
                                            >
                                                <img
                                                    src={img.url}
                                                    alt={img.title || 'Gallery Image'}
                                                    className="w-full h-full object-cover transition-transform duration-500"
                                                />
                                                {img.title && (
                                                    <div className="absolute bottom-0 left-0 right-0 p-2 bg-black/70 backdrop-blur-sm text-xs text-center text-white opacity-0 group-hover:opacity-100 transition-opacity">
                                                        {img.title}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-4">
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-16 w-16 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                        </svg>
                                        <p>{t('search.no_gallery')}</p>
                                    </div>
                                )}
                            </div>

                            { }
                            <div className="p-6 border-t border-border bg-card flex justify-end gap-4">
                                <button
                                    onClick={() => setShowPreviewModal(false)}
                                    className="px-6 py-3 rounded-xl hover:bg-accent text-foreground font-bold transition-colors"
                                >
                                    {t('instance_details.logs.clear').toLowerCase().includes('clear') ? 'Close' : 'Schließen'}
                                </button>
                                <button
                                    onClick={() => {
                                        handleInstall(previewProject);
                                    }}
                                    disabled={installationStatus[previewProject.project_id] === 'installing' || installationStatus[previewProject.project_id] === 'success'}
                                    className={`font-bold px-8 py-3 rounded-xl transition-all shadow-lg flex items-center gap-2 ${installationStatus[previewProject.project_id] === 'success'
                                        ? 'bg-emerald-500 text-white shadow-sm'
                                        : 'bg-primary text-black shadow-sm hover:bg-primary-hover'
                                        }`}
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v2H7a1 1 0 100 2h2v2a1 1 0 102 0v-2h2a1 1 0 100-2h-2V7z" clipRule="evenodd" />
                                    </svg>
                                    {installationStatus[previewProject.project_id] === 'success' ? 'Installed' : 'Install'}
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }

            { }
            {
                lightboxIndex !== -1 && previewProject && previewProject.gallery && (
                    <div
                        className="fixed inset-0 bg-black/95 z-[210] flex items-center justify-center animate-fade-in backdrop-blur-xl select-none"
                        onClick={() => setLightboxIndex(-1)}
                    >
                        { }
                        <button
                            className="absolute top-6 right-6 p-2 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors z-50"
                            onClick={() => setLightboxIndex(-1)}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>

                        { }
                        <button
                            className="absolute left-6 top-1/2 -translate-y-1/2 p-4 bg-black/50 hover:bg-white/10 rounded-full text-white transition-colors z-50 backdrop-blur-sm group"
                            onClick={handlePrevImage}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                            </svg>
                        </button>
                        <button
                            className="absolute right-6 top-1/2 -translate-y-1/2 p-4 bg-black/50 hover:bg-white/10 rounded-full text-white transition-colors z-50 backdrop-blur-sm group"
                            onClick={handleNextImage}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8 group-hover:translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                            </svg>
                        </button>

                        { }
                        <div className="absolute top-6 left-6 text-white font-bold bg-black/50 px-4 py-2 rounded-full backdrop-blur-sm">
                            {lightboxIndex + 1} / {previewProject.gallery.length}
                        </div>

                        { }
                        <div
                            className="w-full h-full flex items-center justify-center p-4 md:p-20"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <img
                                src={previewProject.gallery[lightboxIndex].url}
                                alt={previewProject.gallery[lightboxIndex].title || t('instance.lightbox_image')}
                                className="max-w-full max-h-full object-contain rounded-lg shadow-2xl animate-scale-in"
                            />
                            {previewProject.gallery[lightboxIndex].title && (
                                <div className="absolute bottom-10 left-1/2 -translate-x-1/2 bg-black/70 backdrop-blur-md px-6 py-3 rounded-full text-white font-medium">
                                    {previewProject.gallery[lightboxIndex].title}
                                </div>
                            )}
                        </div>
                    </div>
                )
            }

            { }
            { }
            {
                worldToDelete && (
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
                        <div className="bg-card border border-border rounded-xl p-6 w-full max-w-md shadow-2xl animate-in fade-in zoom-in duration-200">
                            <div className="w-16 h-16 bg-red-500/20 text-red-500 rounded-xl flex items-center justify-center text-3xl mb-4 mx-auto">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                </svg>
                            </div>
                            <h3 className="text-xl font-bold text-foreground text-center mb-2">{t('instance.delete_world_title')}</h3>
                            <p className="text-muted-foreground text-center mb-6">
                                {t('instance.delete_world_confirm', { name: worldToDelete.name })}
                                <br />
                                <span className="text-red-500/80 text-sm mt-2 block">{t('instance.undone_warning')}</span>
                            </p>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => setWorldToDelete(null)}
                                    className="flex-1 px-4 py-2 rounded-xl bg-muted hover:bg-accent text-foreground font-bold transition-all"
                                >
                                    {t('common.cancel')}
                                </button>
                                <button
                                    onClick={handleDeleteWorld}
                                    className="flex-1 px-4 py-2 rounded-xl bg-red-700 hover:bg-red-600 text-white font-bold transition-all shadow-lg shadow-red-700/20"
                                >
                                    {t('instance.delete_world_btn')}
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }

            { }
            {
                modToDelete && (
                    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
                        <div className="bg-card border border-border rounded-xl p-6 w-full max-w-md shadow-2xl animate-in fade-in zoom-in duration-200">
                            <div className="w-16 h-16 bg-red-500/20 text-red-500 rounded-xl flex items-center justify-center text-3xl mb-4 mx-auto">
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                </svg>
                            </div>
                            <h3 className="text-xl font-bold text-foreground text-center mb-2">
                                {modToDelete.type === 'mod' ? t('instance.delete_mod_title') :
                                    modToDelete.type === 'shader' ? t('instance.delete_shader_title') :
                                        t('instance.delete_pack_title')}
                            </h3>
                            <p className="text-muted-foreground text-center mb-6">
                                {t('instance.delete_mod_confirm', { name: modToDelete.name || modToDelete.filename })}
                                <br />
                                <span className="text-red-500/80 text-sm mt-2 block">{t('instance.undone_warning')}</span>
                            </p>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => setModToDelete(null)}
                                    className="flex-1 px-4 py-2 rounded-xl bg-muted hover:bg-accent text-foreground font-bold transition-all"
                                >
                                    {t('common.cancel')}
                                </button>
                                <button
                                    onClick={confirmDeleteMod}
                                    className="flex-1 px-4 py-2 rounded-xl bg-red-700 hover:bg-red-600 text-white font-bold transition-all shadow-lg shadow-red-700/20"
                                >
                                    {modToDelete.type === 'mod' ? t('instance.delete_mod_btn') :
                                        modToDelete.type === 'shader' ? t('instance.delete_shader_btn') :
                                            t('instance.delete_pack_btn')}
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }

            <CollaborateModal
                open={showCollaborate}
                instanceName={instance.name}
                onClose={() => setShowCollaborate(false)}
                onLeft={() => {
                    setShowCollaborate(false);
                    onBack && onBack();
                }}
            />

            { }
            {
                showBackupManager && (
                    <BackupManagerModal
                        instance={instance}
                        worlds={worlds}
                        onClose={() => {
                            setShowBackupManager(false);
                            loadWorlds();
                        }}
                    />
                )
            }
        </div >
    );
}

export default InstanceDetails;
