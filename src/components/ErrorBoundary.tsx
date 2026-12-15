import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    try {
      const key = 'gallry_error_log';
      const log = JSON.parse(localStorage.getItem(key) || '[]') as Array<{ time: number; message: string; stack?: string }>;
      log.unshift({
        time: Date.now(),
        message: error.message,
        stack: `${error.stack || ''}\n${info.componentStack || ''}`.slice(0, 2000),
      });
      localStorage.setItem(key, JSON.stringify(log.slice(0, 10)));
    } catch {
      // Never fail inside the error logger.
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-[100dvh] w-full flex flex-col items-center justify-center gap-4 p-8 text-center bg-bgBase text-textMain">
          <h1 className="text-2xl font-black">Something went wrong</h1>
          <p className="text-sm text-textMuted max-w-sm">
            Gallry hit an unexpected error. Your files and vault are safe. Reload to continue.
          </p>
          <p className="text-xs font-mono text-red-500 max-w-md break-words">{this.state.message}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-3 rounded-xl font-bold bg-accent text-white"
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
