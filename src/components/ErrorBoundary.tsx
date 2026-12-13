import React from 'react';
import { isChunkLoadError, recoverUpdatedDeployment } from '../lib/deploymentRecovery';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    if (isChunkLoadError(error)) void recoverUpdatedDeployment();
  }

  render() {
    if (this.state.hasError) {
      const loadingFailed = isChunkLoadError(this.state.errorMessage);
      let friendly = loadingFailed
        ? 'This screen could not load. Reload Pulse Flow to try the latest version.'
        : this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed?.error) {
          friendly = `${parsed.error} (${parsed.operationType || 'operation'} on ${parsed.path || 'database'})`;
        }
      } catch {
        // Not JSON
      }

      return (
        <div className="min-h-screen bg-[#F5F5F7] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white rounded-3xl border border-black/5 p-8 shadow-sm">
            <h2 className="text-xl font-bold text-[#18181B]">Something went wrong</h2>
            <p className="mt-2 text-sm text-zinc-600 break-words">{friendly}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-6 px-5 py-2.5 rounded-xl bg-[#18181B] text-white text-sm font-medium hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
