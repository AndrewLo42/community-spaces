import { FeedSkeleton, Loading } from "@/components/skeletons";
import { Card, Skeleton } from "@/components/ui";

/** Opening a group: its header, then the feed. */
export default function GroupLoading() {
  return (
    <Loading className="space-y-6">
      <Card className="overflow-hidden">
        <Skeleton className="h-24 rounded-none sm:h-32" />
        <div className="space-y-2 p-5">
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="h-4 w-40" />
        </div>
      </Card>
      <FeedSkeleton />
    </Loading>
  );
}
