import React from 'react';
import { ExtensionContext } from '../../context/ExtensionContext';

type Props = {
    extensionId: string;
    children: React.ReactNode;
    // Shown in place of the crashed extension UI. Default: nothing.
    fallback?: React.ReactNode;
};

// Wraps anything an extension renders. A crash here stays inside the extension:
// its UI disappears, the extension is switched off, and the rest of the
// launcher keeps running.
class ExtensionBoundary extends React.Component<Props, { hasError: boolean }> {
    static contextType = ExtensionContext;
    declare context: any;

    constructor(props: Props) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error: any, errorInfo: any) {
        console.error(`[Extension:${this.props.extensionId}] Render error:`, error, errorInfo);
        if (this.context && typeof this.context.reportExtensionCrash === 'function') {
            this.context.reportExtensionCrash(this.props.extensionId, error);
        }
    }

    render() {
        if (this.state.hasError) return this.props.fallback ?? null;
        return this.props.children;
    }
}

export default ExtensionBoundary;
