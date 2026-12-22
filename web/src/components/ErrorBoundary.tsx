import { Component, type ErrorInfo, type ReactNode } from "react";
import { isChunkError } from "../lib/lazy";

interface Props { children: ReactNode; resetKey?: string; fullPage?: boolean }
interface State { error: Error | null }

/** Shows a message instead of a blank screen when a page throws while rendering or its code
 *  cannot be loaded. `resetKey` (the current route) clears the error on navigation, so one
 *  broken page never blocks the others. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State { return { error }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page error:", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    return (
      <div className={`${this.props.fullPage ? "min-h-dvh" : "min-h-[60dvh]"} grid place-items-center p-6`} role="alert">
        <div className="card max-w-md space-y-3 p-5 text-center">
          <h1 className="text-lg font-semibold">{chunk ? "This page could not be loaded" : "Something went wrong on this page"}</h1>
          <p className="text-sm text-muted">
            {chunk
              ? "The connection dropped, or the dashboard was just updated. Reloading gets the latest version."
              : "The rest of the dashboard still works. Try again, or go back to the overview."}
          </p>
          <p className="break-words text-xs text-muted">{error.message.slice(0, 200)}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {!chunk && <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>}
            <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload page</button>
            <a className="btn" href="#/" onClick={() => this.setState({ error: null })}>Overview</a>
          </div>
        </div>
      </div>
    );
  }
}
