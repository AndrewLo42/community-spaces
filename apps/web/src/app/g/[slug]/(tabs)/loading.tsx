import { FeedSkeleton, Loading } from "@/components/skeletons";

/** Switching tabs inside a group keeps its header and fills in below it. */
export default function GroupTabLoading() {
  return (
    <Loading>
      <FeedSkeleton />
    </Loading>
  );
}
