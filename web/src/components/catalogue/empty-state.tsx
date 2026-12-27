import type { ReactNode } from "react";

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-card border border-dashed bg-surface/50 px-6 py-12 text-center">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {children ? <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div> : null}
      {action ? <div className="mt-6 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function NotConfigured() {
  return (
    <EmptyState title="The catalogue database is not connected yet">
      Set <code className="font-mono text-foreground">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
      <code className="font-mono text-foreground">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>, then apply the migrations in{" "}
      <code className="font-mono text-foreground">supabase/migrations</code>. No sample data is shown in its place.
    </EmptyState>
  );
}
