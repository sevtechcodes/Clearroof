import { Component, ReactNode } from "react";

/** Can this browser create a WebGL context? (Some laptops, remote desktops and locked-down browsers can't.) */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Keeps one broken widget from blanking the whole page: if a child throws while rendering,
 * show `fallback` instead (and tell the parent, e.g. to switch the 3D view off).
 */
export class SafeView extends Component<{ fallback: ReactNode; onError?: (e: Error) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.warn("View failed, showing fallback:", error.message);
    this.props.onError?.(error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
