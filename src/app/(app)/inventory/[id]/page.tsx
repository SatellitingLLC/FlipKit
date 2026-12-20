import { Suspense } from "react";
import { ItemWorkspace } from "@/features/inventory/components/item-workspace";
import { ItemDetailSkeleton } from "@/components/ui/skeleton";

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<ItemDetailSkeleton />}>
      <ItemWorkspace itemId={id} />
    </Suspense>
  );
}
