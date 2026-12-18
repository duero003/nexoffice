import type { ReactNode } from "react";

/** A full-viewport office shell; the canvas fills whatever the controls leave. */
export function OneScreen({
  children,
  className = "",
  maxWidth,
}: {
  children: ReactNode;
  className?: string;
  maxWidth?: string;
}) {
  return (
    <div
      className={`mx-auto flex h-dvh w-full flex-col overflow-hidden ${className}`}
      style={maxWidth ? { maxWidth } : undefined}
    >
      {children}
    </div>
  );
}

function Fill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <main className={`min-h-0 flex-1 ${className}`}>{children}</main>;
}

OneScreen.Fill = Fill;
