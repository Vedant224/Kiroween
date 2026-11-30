// Error boundary: when a component throws while rendering, show a plain message and a reset button instead of a blank page.
// The error itself is not shown or logged. Stored review cards are untouched; a run in progress is lost.
import { Component } from "react";
import type { ReactNode } from "react";
import { Button } from "./ui/button.js";

export function ErrorFallback({ onReset }: { onReset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-4xl p-4">
      <p className="text-lg font-semibold">Something went wrong. Reload the page, or press the button to start again.</p>
      <Button className="mt-3" onClick={onReset}>
        Start again
      </Button>
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  failed: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override render() {
    if (this.state.failed) return <ErrorFallback onReset={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}
