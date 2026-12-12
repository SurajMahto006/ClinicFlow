import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from './ui/Button';
import { Card } from './ui/Card';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  public override state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected interface error occurred.',
    };
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  public override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-background text-on-surface flex items-center justify-center px-4 py-12">
          <Card className="max-w-md w-full p-6 sm:p-8 flex flex-col items-center text-center gap-4">
            <span className="w-12 h-12 rounded-full bg-error-container text-on-error-container flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-1">
              <h1 className="font-headline text-headline-md text-on-surface">
                Something went wrong
              </h1>
              <p className="text-body-md text-on-surface-variant">
                {this.state.message}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button onClick={this.handleReset}>Try again</Button>
              <Button
                variant="outline"
                onClick={() => {
                  window.location.assign('/');
                }}
              >
                Reload application
              </Button>
            </div>
          </Card>
        </div>
      );
    }

    return this.props.children;
  }
}
