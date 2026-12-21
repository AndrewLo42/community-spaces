import { CardGridSkeleton, Loading } from "@/components/skeletons";
import { Skeleton } from "@/components/ui";

export default function GroupsLoading() {
  return (
    <Loading className="space-y-10">
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-tight">My groups</h1>
        <Skeleton className="mt-2 h-4 w-64 max-w-full" />
      </div>
      <CardGridSkeleton count={3} />
    </Loading>
  );
}
