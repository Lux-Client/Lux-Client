import React from 'react';
import { useExtensions } from '../../context/ExtensionContext';
import ExtensionBoundary from './ExtensionBoundary';
import { useTranslation } from 'react-i18next';

const ExtensionSlot = ({ name, className, context, style }: { name: string; className?: string; context?: any; style?: React.CSSProperties }) => {
    const { getViews } = useExtensions();
    const { t } = useTranslation();
    const views = getViews(name);

    if (views.length === 0) return null;

    const declaredWidth = views.reduce((sum, view) => sum + (Number(view.width) || 0), 0);
    const slotStyle = declaredWidth > 0 ? { minWidth: declaredWidth, ...style } : style;

    return (
        <div className={className} style={slotStyle}>
            {views.map(view => {
                const Component = view.component;
                return (
                    <ExtensionBoundary
                        key={view.id}
                        extensionId={view.extensionId}
                        fallback={<div className="text-red-500 text-xs p-2 bg-red-500/10 rounded">{t('extensions.crashed_short', 'Extension crashed and was disabled')}</div>}
                    >
                        <Component context={context} api={view.api} />
                    </ExtensionBoundary>
                );
            })}
        </div>
    );
};
export default ExtensionSlot;