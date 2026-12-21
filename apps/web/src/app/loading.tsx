import { HeadingSkeleton, Loading, PostSkeleton, SideCardSkeleton } from "@/components/skeletons";

/** Shown the moment someone navigates, until the next page's data is ready. */
export default function PageLoading() {
  return (
    <Loading className="grid gap-8 lg:grid-cols-[1fr_17rem]">
      <div className="min-w-0 space-y-4">
        <HeadingSkeleton />
        <PostSkeleton />
        <PostSkeleton />
      </div>
      <div className="hidden space-y-4 lg:block">
        <SideCardSkeleton />
        <SideCardSkeleton rows={2} />
      </div>
    </Loading>
  );
}
