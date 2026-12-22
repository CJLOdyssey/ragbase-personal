'use client';

import { Component } from 'react';
import type { ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Client render error boundary with a safe retry path. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(): void {
    // The fallback already exposes a recovery path; avoid leaking details to users.
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="error-state" role="alert">
          <h2>页面暂时无法显示</h2>
          <p>请刷新页面重试；若问题持续，请稍后再试。</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            刷新页面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
