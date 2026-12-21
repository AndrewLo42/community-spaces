import { Loading, SideCardSkeleton } from "@/components/skeletons";
import { Card, Skeleton } from "@/components/ui";

export default function EventLoading() {
  return (
    <Loading className="mx-auto max-w-3xl space-y-6">
      <Skeleton className="h-4 w-28" />
      <Card className="space-y-5 p-5 sm:p-6">
        <div className="flex gap-4">
          <Skeleton className="h-16 w-14 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-4 w-32" />
          </div>
        </div>
        <div className="space-y-2.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </Card>
      <SideCardSkeleton rows={4} />
    </Loading>
  );
}
