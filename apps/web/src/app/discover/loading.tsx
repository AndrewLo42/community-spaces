import { CardGridSkeleton, Loading } from "@/components/skeletons";
import { Skeleton } from "@/components/ui";

export default function DiscoverLoading() {
  return (
    <Loading className="space-y-6">
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-tight">Discover groups</h1>
        <p className="mt-1 text-sm text-muted">Find the people near you who care about the same things.</p>
      </div>
      <Skeleton className="h-10 w-full rounded-lg" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <CardGridSkeleton />
    </Loading>
  );
}
