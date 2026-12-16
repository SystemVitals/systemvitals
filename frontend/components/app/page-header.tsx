import type { ReactNode } from "react";

/**
 * Shared title row for every signed-in page so headings, descriptions, and
 * primary actions sit in the same place wherever the user navigates.
 */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0 space-y-1.5">
        <h1 className="font-heading text-[1.75rem] leading-tight font-extrabold tracking-[-.04em] sm:text-[2rem]">{title}</h1>
        {description && (
          <p className="max-w-2xl break-words text-[15px] text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-3 md:shrink-0">{actions}</div>
      )}
    </div>
  );
}
