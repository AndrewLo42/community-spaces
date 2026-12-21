import { Loading, RowListSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui";

export default function NotificationsLoading() {
  return (
    <Loading className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">Notifications</h1>
      <div className="flex gap-2">
        {["w-12", "w-16", "w-14", "w-12", "w-14"].map((w, i) => (
          <Skeleton key={i} className={`h-8 rounded-full ${w}`} />
        ))}
      </div>
      <RowListSkeleton />
    </Loading>
  );
}
