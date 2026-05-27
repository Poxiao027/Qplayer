import React from 'react';
import './TitleBar.css';

const electronAPI = (window as any).electronAPI;

const TitleBar: React.FC = () => {
  const handleMinimize = () => electronAPI?.minimizeWindow();
  const handleMaximize = () => electronAPI?.maximizeWindow();
  const handleClose = () => electronAPI?.closeWindow();

  return (
    <div className="titlebar">
      <div className="titlebar-drag">
        <div className="titlebar-logo">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="2" />
            <path d="M10 8.5L16 12L10 15.5V8.5Z" fill="currentColor" />
          </svg>
          <span className="titlebar-text">QPlayer</span>
        </div>
      </div>
      <div className="titlebar-controls">
        <button className="titlebar-btn" onClick={handleMinimize} title="最小化">
          <svg width="12" height="12" viewBox="0 0 12 12"><rect y="5" width="12" height="1.5" fill="currentColor" rx="0.75" /></svg>
        </button>
        <button className="titlebar-btn" onClick={handleMaximize} title="最大化">
          <svg width="12" height="12" viewBox="0 0 12 12"><rect x="1" y="1" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
        </button>
        <button className="titlebar-btn titlebar-btn-close" onClick={handleClose} title="关闭">
          <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1 1L11 11M11 1L1 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
        </button>
      </div>
    </div>
  );
};

export default TitleBar;
