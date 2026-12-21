import { Card, Skeleton, cx } from "./ui";

/** Wraps a loading placeholder so screen readers hear "Loading" once instead of nothing. */
export function Loading({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">Loading…</span>
      {children}
    </div>
  );
}

/** A page title and its one-line description. */
export function HeadingSkeleton({ className }: { className?: string }) {
  return (
    <div className={cx("space-y-2", className)}>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-80 max-w-full" />
    </div>
  );
}

/** Stand-in for a post: avatar, name line, then a few lines of text. */
export function PostSkeleton() {
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <Skeleton className="size-9 rounded-full" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-20" />
        </div>
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-11/12" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    </Card>
  );
}

/** Stand-in for a sidebar card such as "Coming up" or "About". */
export function SideCardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <Card className="space-y-3 p-4">
      <Skeleton className="h-4 w-24" />
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cx("h-3.5", i % 2 ? "w-3/4" : "w-full")} />
      ))}
    </Card>
  );
}

/** Stand-in for a grid of group or event cards. */
export function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} className="overflow-hidden">
          <Skeleton className="h-2 rounded-none" />
          <div className="space-y-2 p-4">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </Card>
      ))}
    </div>
  );
}

/** Stand-in for a list of rows, such as notifications. */
export function RowListSkeleton({ count = 5 }: { count?: number }) {
  return (
    <Card className="divide-y divide-line">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-4">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </Card>
  );
}

/** A group's feed with its sidebar. */
export function FeedSkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <div className="space-y-4">
        <PostSkeleton />
        <PostSkeleton />
      </div>
      <div className="hidden space-y-4 lg:block">
        <SideCardSkeleton />
        <SideCardSkeleton rows={2} />
      </div>
    </div>
  );
}

/** A post opened on its own: the post, then its comments. */
export function PostDetailSkeleton() {
  return (
    <Loading className="space-y-6">
      <PostSkeleton />
      <div className="space-y-4">
        <Skeleton className="h-3 w-24" />
        {[0, 1].map((i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="size-8 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3 w-28" />
              <Skeleton className={cx("h-3.5", i ? "w-1/2" : "w-4/5")} />
            </div>
          </div>
        ))}
        <Skeleton className="h-20 w-full rounded-lg" />
      </div>
    </Loading>
  );
}
