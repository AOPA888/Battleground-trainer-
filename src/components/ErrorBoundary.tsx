import React from 'react';
import { getCurrentLanguage } from '../i18n';
import { clearAutosave } from '../utils/storage';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.stack || error?.message || String(error),
    };
  }

  componentDidCatch(error: Error): void {
    console.error('[bg-trainer] Uncaught UI error:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isEn = getCurrentLanguage() === 'en';
    return (
      <div className="setup-screen">
        <div className="setup-card" style={{ maxWidth: 620, textAlign: 'center' }}>
          <div className="setup-title" style={{ color: '#fca5a5', marginBottom: 10 }}>
            {isEn ? '⚠ Runtime Error Occurred' : '⚠ 发生运行时异常'}
          </div>
          <div style={{ fontSize: 13, color: '#e5e7eb', marginBottom: 12 }}>
            {isEn
              ? 'Sorry, an uncaught error occurred while resolving or rendering the match. Reload to restore your autosave, or clear it to return to the menu.'
              : '很抱歉，对局结算或渲染时遇到了未捕获的错误。你可以直接重载页面恢复自动存档，或清除存档返回主菜单。'}
          </div>
          <pre
            style={{
              textAlign: 'left',
              background: 'rgba(0,0,0,0.55)',
              border: '1px solid rgba(252,165,165,0.4)',
              borderRadius: 8,
              padding: 10,
              fontSize: 11,
              color: '#fecaca',
              maxHeight: 180,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              marginBottom: 18,
            }}
          >
            {this.state.message}
          </pre>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
            <button onClick={() => window.location.reload()}>{isEn ? 'Reload Page' : '重载页面'}</button>
            <button
              className="btn-primary"
              onClick={() => {
                clearAutosave();
                window.location.reload();
              }}
            >
              {isEn ? 'Clear Save & Return to Menu' : '清除坏档并返回主菜单'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
