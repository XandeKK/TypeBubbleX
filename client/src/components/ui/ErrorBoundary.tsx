import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  sectionLabel?: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(
      `[TypeBubbleX] Uncaught error in ${this.props.sectionLabel ?? 'workspace'}:`,
      error,
      info.componentStack
    );
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: null });
  };

  public render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-[320px] items-center justify-center p-6">
        <div className="w-full max-w-md rounded-lg border border-[#3B262B] bg-[#12161D] p-5 text-[#E6EDF3] shadow-xl">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-md bg-[#2A171C] p-2 text-[#F87171]">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-[#F0F6FC]">
                {this.props.sectionLabel ? `${this.props.sectionLabel} encountered an error` : 'Workspace error'}
              </h2>
              <p className="mt-1.5 break-words text-xs leading-relaxed text-[#9AA5B4]">
                {this.state.errorMessage}
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2D3646] bg-[#1A212D] px-3 py-1.5 text-xs font-medium text-[#E6EDF3] transition hover:bg-[#232D3D]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reload Section
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
