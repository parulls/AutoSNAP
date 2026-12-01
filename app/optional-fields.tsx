import type { ReactNode } from "react";

export default function OptionalFields({ children, title = "Pengaturan opsional" }: { children: ReactNode; title?: string }) {
  return <details className="advanced-settings wide">
    <summary>{title}</summary>
    <div className="form-grid">{children}</div>
  </details>;
}
