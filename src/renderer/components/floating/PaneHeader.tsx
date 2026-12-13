import React from 'react';
import { ExternalLink, Minimize2, PanelBottomClose, PanelLeftClose, PanelRightClose } from 'lucide-react';
import { DetachablePaneId } from '@shared/ipc/channels';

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
            title="Dock pane back into main workspace"
            data-testid={`btn-dock-${paneId}`}
          >
            <Minimize2 size={13} />
            <span>Dock</span>
          </button>
        ) : (
          <>
            <button
              className="slv-btn slv-btn-icon"
              style={{ height: 23, minWidth: 23 }}
              onClick={handleDetach}
              title="Tear off into floating window"
              data-testid={`btn-detach-${paneId}`}
            >
              <ExternalLink size={13} />
            </button>
            {onCollapse && (
              <button
                className="slv-btn slv-btn-icon"
                style={{ height: 23, minWidth: 23 }}
                onClick={onCollapse}
                title="Collapse pane"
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
