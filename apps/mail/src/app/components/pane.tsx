import { cn } from "@/lib/utils";

/** The subject above a conversation, the same while it loads and once it has. */
export const threadTitle = "px-3 text-2xl leading-tight font-bold tracking-[-0.025em] text-balance [overflow-wrap:anywhere] md:px-4";

/**
 * A sheet on the app's frame: a top that stays, and a body that scrolls under it. The inbox is one; an
 * open email makes it two, side by side. On a phone the page itself scrolls, so the browser's bars
 * can fold away. `relative` and not the body: what's pinned to the sheet (the selection bar) doesn't scroll.
 */
export function Pane({
  top,
  label,
  className,
  bodyRef,
  open,
  fab,
  children,
}: {
  top: React.ReactNode;
  /** Names the part for screen readers, when there are two. */
  label?: string;
  className?: string;
  bodyRef?: React.Ref<HTMLDivElement>;
  /** No sheet: what's inside lies on the frame itself, each piece on its own surface (the inbox's rows). */
  open?: boolean;
  /** On a phone, room at the end for the floating New message button. */
  fab?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={label} className={cn("relative flex min-w-0 flex-1 flex-col md:min-h-0 md:overflow-hidden", !open && "bg-card max-md:rounded-t-2xl md:rounded-2xl", className)}>
      <div className="@container shrink-0">{top}</div>
      <div ref={bodyRef} className={cn("scrollbar-thin flex flex-1 flex-col md:min-h-0 md:overflow-y-auto", fab && "max-md:pb-24")}>
        {children}
      </div>
    </section>
  );
}
