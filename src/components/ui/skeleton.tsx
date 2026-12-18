import { cn } from "@/lib/utils";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("shimmer rounded-2xl", className)} />;
}

export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl animate-fade space-y-6 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-3">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-56" />
        </div>
        <Skeleton className="h-11 w-32 rounded-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
        <Skeleton className="h-28" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
        <Skeleton className="h-72" />
      </div>
    </div>
  );
}

export function ItemDetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-6xl animate-fade space-y-5 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <Skeleton className="h-5 w-28" />
      <Skeleton className="h-10 w-3/4 max-w-xl" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Skeleton className="aspect-square w-full rounded-4xl" />
          <Skeleton className="h-28 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-11 w-full max-w-md rounded-full" />
          <Skeleton className="h-120 w-full rounded-3xl" />
        </div>
      </div>
    </div>
  );
}
