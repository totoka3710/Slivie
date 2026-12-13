import React from 'react';
import { ExternalLink, Minimize2, PanelBottomClose, PanelLeftClose, PanelRightClose } from 'lucide-react';
import { DetachablePaneId } from '@shared/ipc/channels';
import { useI18n } from '@renderer/i18n';

export interface PaneHeaderProps {
  paneId: DetachablePaneId;
  title: string;
  isFloatingWindow: boolean;
  onCollapse?: () => void;
  extraActions?: React.ReactNode;
}

export const PaneHeader: React.FC<PaneHeaderProps> = ({
  paneId,
  title,
  isFloatingWindow,
  onCollapse,
  extraActions,
}) => {
  const { t } = useI18n();
  const handleDetach = async (): Promise<void> => {
    if (window.slivieApi) {
      await window.slivieApi.detachPane(paneId);
    }
  };

  const handleDockBack = async (): Promise<void> => {
    if (window.slivieApi) {
      await window.slivieApi.dockPane(paneId);
    }
  };

  const CollapseIcon =
    paneId === 'left'
      ? PanelLeftClose
      : paneId === 'inspector'
        ? PanelRightClose
        : PanelBottomClose;

  return (
    <div className="slv-pane-header">
      <span className="slv-pane-title">{title}</span>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          maxWidth: '100%',
        }}
      >
        {extraActions}
        {isFloatingWindow ? (
          <button
            className="slv-btn slv-btn-primary"
            style={{ height: 23, padding: '0 7px', fontSize: 11 }}
            onClick={handleDockBack}
            title={t('pane.dockTitle')}
            data-testid={`btn-dock-${paneId}`}
          >
            <Minimize2 size={13} />
            <span>{t('common.dock')}</span>
          </button>
        ) : (
          <>
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 23, minWidth: 23 }}
              onClick={handleDetach}
              title={t('pane.detachTitle')}
              data-testid={`btn-detach-${paneId}`}
            >
              <ExternalLink size={13} />
            </button>
            {onCollapse && (
              <button
                className="slv-btn slv-btn-icon"
                style={{ height: 23, minWidth: 23 }}
                onClick={onCollapse}
                title={t('pane.collapseTitle')}
                data-testid={`btn-collapse-${paneId}`}
              >
                <CollapseIcon size={13} />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};
