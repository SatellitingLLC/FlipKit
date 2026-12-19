"use client";

/* eslint-disable @next/next/no-img-element */
import {
  Columns2,
  ImagePlus,
  Loader2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { toast } from "sonner";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { LoadingStatus } from "@/components/ui/loading-status";
import {
  AlertDialog,
  AlertDialogActionButton,
  AlertDialogCancelButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { enhanceImageBlob, prepareImageFile } from "@/features/photos/client-image";
import {
  groupPhotoSlots,
  type GallerySlot,
  type PhotoRecord,
} from "@/features/photos/types";
import type { InventoryItem } from "../types";

const MAX_PHOTOS = 12;

function baseNameEnhanced(fileName: string): string {
  return `${fileName.replace(/\.[a-z0-9]+$/i, "") || "photo"}-enhanced.jpg`;
}

function saveRecord(record: PhotoRecord): {
  id: string;
  itemId: string;
  parentId: string | null;
  role: PhotoRecord["role"];
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  sortOrder: number;
  storagePath: string | null;
  createdAt: string;
} {
  return {
    id: record.id,
    itemId: record.itemId,
    parentId: record.parentId,
    role: record.role,
    fileName: record.fileName,
    mimeType: record.mimeType,
    width: record.width,
    height: record.height,
    sizeBytes: record.sizeBytes,
    sortOrder: record.sortOrder,
    storagePath: record.storagePath,
    createdAt: record.createdAt,
  };
}

export function PhotosTab({
  item,
  photos,
  photoUrls,
  loading,
  error,
  disabled = false,
  onRetry,
  onPhotoError,
  onBusyChange,
  onPhotosChanged,
}: {
  item: InventoryItem;
  photos: PhotoRecord[];
  photoUrls: Record<string, string>;
  loading: boolean;
  error?: string | null;
  disabled?: boolean;
  onRetry?: () => void;
  onPhotoError?: (photoId: string) => void;
  onBusyChange?: (busy: boolean) => void;
  onPhotosChanged: () => Promise<void>;
}) {
  const { photos: photoRepo, userId } = useFlipKit();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [enhanceProgress, setEnhanceProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [compareSlot, setCompareSlot] = useState<GallerySlot | null>(null);
  const [deleteSlot, setDeleteSlot] = useState<GallerySlot | null>(null);

  const slots = useMemo(() => groupPhotoSlots(photos), [photos]);
  const slotCount = slots.length;
  const working = busy !== null || uploadingCount > 0 || loading;

  useEffect(() => {
    onBusyChange?.(busy !== null || uploadingCount > 0);
  }, [busy, uploadingCount, onBusyChange]);

  async function addFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    const remaining = MAX_PHOTOS - slotCount - uploadingCount;
    if (remaining <= 0) {
      toast.warning(`This item already has the maximum of ${MAX_PHOTOS} photos.`);
      return;
    }
    const accepted = incoming.slice(0, remaining);
    if (incoming.length > accepted.length) {
      toast.warning(
        `Only ${MAX_PHOTOS} photos are allowed per item. Extra files were skipped.`,
      );
    }
    setUploadingCount((count) => count + accepted.length);
    let maxSort = slots.reduce((max, slot) => Math.max(max, slot.original.sortOrder), -1);
    let saved = 0;
    await Promise.all(
      accepted.map(async (file) => {
        try {
          const prepared = await prepareImageFile(file);
          maxSort += 1;
          await photoRepo.save(
            userId,
            {
              itemId: item.id,
              parentId: null,
              role: "original",
              fileName: prepared.fileName,
              mimeType: prepared.mimeType,
              width: prepared.width,
              height: prepared.height,
              sizeBytes: prepared.blob.size,
              sortOrder: maxSort,
              storagePath: null,
            },
            prepared.blob,
          );
          saved += 1;
        } catch (error) {
          toast.error("Photo skipped", {
            description:
              error instanceof Error
                ? error.message
                : "That file could not be processed.",
          });
        } finally {
          setUploadingCount((count) => Math.max(0, count - 1));
        }
      }),
    );
    await onPhotosChanged();
    if (saved > 0) {
      toast.success(saved === 1 ? "Photo added" : `${saved} photos added`, {
        description: "Use Studio enhance to create polished copies for your listing.",
      });
    }
  }

  function handleInput(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) void addFiles(event.target.files);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer.files.length > 0) void addFiles(event.dataTransfer.files);
  }

  async function enhanceSlot(slot: GallerySlot) {
    const key = `enhance:${slot.original.id}`;
    setBusy(key);
    try {
      const blob = await photoRepo.getBlob(slot.original);
      if (!blob) throw new Error("The original photo file could not be read.");
      const enhanced = await enhanceImageBlob(blob, slot.original.fileName);
      await photoRepo.save(
        userId,
        {
          ...(slot.enhanced
            ? { id: slot.enhanced.id, createdAt: slot.enhanced.createdAt }
            : {}),
          itemId: item.id,
          parentId: slot.original.id,
          role: "enhanced",
          fileName: baseNameEnhanced(slot.original.fileName),
          mimeType: enhanced.mimeType,
          width: enhanced.width,
          height: enhanced.height,
          sizeBytes: enhanced.blob.size,
          sortOrder: slot.original.sortOrder,
          storagePath: null,
        },
        enhanced.blob,
      );
      await onPhotosChanged();
      toast.success("Studio enhance applied", {
        description:
          "The original is untouched. The enhanced copy is now used for covers and listings.",
      });
    } catch (error) {
      toast.error("Could not enhance photo", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function enhanceAll() {
    if (slots.length === 0) return;
    setBusy("enhance-all");
    setEnhanceProgress({ done: 0, total: slots.length });
    let failed = 0;
    for (let index = 0; index < slots.length; index += 1) {
      const slot = slots[index]!;
      try {
        const blob = await photoRepo.getBlob(slot.original);
        if (!blob) throw new Error("Original photo is missing.");
        const enhanced = await enhanceImageBlob(blob, slot.original.fileName);
        await photoRepo.save(
          userId,
          {
            ...(slot.enhanced
              ? { id: slot.enhanced.id, createdAt: slot.enhanced.createdAt }
              : {}),
            itemId: item.id,
            parentId: slot.original.id,
            role: "enhanced",
            fileName: baseNameEnhanced(slot.original.fileName),
            mimeType: enhanced.mimeType,
            width: enhanced.width,
            height: enhanced.height,
            sizeBytes: enhanced.blob.size,
            sortOrder: slot.original.sortOrder,
            storagePath: null,
          },
          enhanced.blob,
        );
      } catch {
        failed += 1;
      }
      setEnhanceProgress({ done: index + 1, total: slots.length });
    }
    await onPhotosChanged();
    setBusy(null);
    setEnhanceProgress(null);
    if (failed === 0) {
      toast.success("All photos enhanced", {
        description: "Originals were kept alongside the polished copies.",
      });
    } else {
      toast.warning(`${failed} of ${slots.length} photos could not be enhanced`, {
        description: "The originals are safe. Try enhancing those photos individually.",
      });
    }
  }

  async function makeCover(slot: GallerySlot) {
    if (slots[0]?.original.id === slot.original.id) return;
    const key = `cover:${slot.original.id}`;
    setBusy(key);
    try {
      const blob = await photoRepo.getBlob(slot.original);
      if (!blob) throw new Error("The original photo file could not be read.");
      const minSort = slots.reduce(
        (min, current) => Math.min(min, current.original.sortOrder),
        slot.original.sortOrder,
      );
      await photoRepo.save(
        userId,
        { ...saveRecord(slot.original), sortOrder: minSort - 1 },
        blob,
      );
      await onPhotosChanged();
      toast.success("Cover photo updated");
    } catch (error) {
      toast.error("Could not update cover", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function confirmDelete() {
    if (!deleteSlot) return;
    const target = deleteSlot;
    setDeleteSlot(null);
    setBusy(`delete:${target.original.id}`);
    try {
      await photoRepo.delete(userId, target.original.id);
      await onPhotosChanged();
      toast.success("Photo removed", {
        description: "The original and any enhanced copy were deleted.",
      });
    } catch (error) {
      toast.error("Could not remove photo", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5" aria-busy={working}>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {uploadingCount > 0
          ? `Uploading ${uploadingCount} photo${uploadingCount === 1 ? "" : "s"}.`
          : enhanceProgress
            ? `Enhancing photos ${enhanceProgress.done} of ${enhanceProgress.total}.`
            : busy
              ? "Working on photos."
              : ""}
      </p>
      <Card>
        <CardHeader className="flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Photos</CardTitle>
            <CardDescription className="mt-1">
              Originals stay untouched. Enhanced copies are used as covers and in your
              listing — {slotCount}/{MAX_PHOTOS} photos.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void enhanceAll()}
              disabled={slots.length === 0 || busy !== null || disabled}
              loading={busy === "enhance-all"}
              data-testid="enhance-all"
            >
              {busy === "enhance-all" ? null : <Sparkles className="size-3.5" />}
              {enhanceProgress
                ? `Enhancing ${enhanceProgress.done}/${enhanceProgress.total}`
                : "Enhance all"}
            </Button>
            <Button
              variant="accent"
              size="sm"
              onClick={() => inputRef.current?.click()}
              disabled={
                busy !== null ||
                disabled ||
                uploadingCount > 0 ||
                slotCount + uploadingCount >= MAX_PHOTOS
              }
              aria-busy={uploadingCount > 0 || undefined}
              data-testid="add-photos"
            >
              <Upload className="size-3.5" aria-hidden="true" />
              Add photos
            </Button>
          </div>
        </CardHeader>
        <div className="px-5 pb-5 sm:px-6 sm:pb-6">
          <input
            ref={inputRef}
            data-testid="photos-tab-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            tabIndex={-1}
            className="sr-only"
            onChange={handleInput}
            aria-label="Add photos to this item"
          />

          {loading ? (
            <>
              <LoadingStatus label="Loading photos" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-hidden="true">
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="aspect-square animate-pulse rounded-3xl bg-canvas"
                  />
                ))}
              </div>
            </>
          ) : error && slots.length === 0 ? (
            <div className="rounded-3xl border border-danger/20 bg-danger-soft/60 p-4 text-sm text-danger">
              <Notice
                tone="danger"
                compact
                title="Photos could not be loaded"
                action={
                  onRetry ? (
                    <Button variant="secondary" size="sm" onClick={onRetry}>
                      Retry
                    </Button>
                  ) : undefined
                }
              >
                {error}
              </Notice>
            </div>
          ) : slots.length === 0 ? (
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-4 py-10 text-center transition-colors ${
                dragActive
                  ? "border-tangerine bg-tangerine-soft/40"
                  : "border-control bg-canvas/45"
              }`}
            >
              <span className="flex size-14 items-center justify-center rounded-3xl bg-sage text-forest">
                <ImagePlus className="size-6" />
              </span>
              <p className="mt-3 text-[15px] font-bold">Add your first photo</p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
                Drop images here or choose files. JPG, PNG, or WebP up to 25 MB each.
              </p>
              <Button
                variant="accent"
                className="mt-4"
                onClick={() => inputRef.current?.click()}
                disabled={busy !== null || disabled}
              >
                <Upload className="size-4" /> Choose photos
              </Button>
            </div>
          ) : (
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`rounded-3xl transition-colors ${dragActive ? "ring-dashed bg-tangerine-soft/40 p-2 ring-2 ring-tangerine" : ""}`}
            >
              {error ? (
                <div className="mb-3">
                  <Notice
                    tone="danger"
                    compact
                    title="Some photos could not be loaded"
                    action={
                      onRetry ? (
                        <Button variant="secondary" size="sm" onClick={onRetry}>
                          Retry
                        </Button>
                      ) : undefined
                    }
                  >
                    {error}
                  </Notice>
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {slots.map((slot, index) => {
                  const isCover = index === 0;
                  const displayUrl = photoUrls[slot.display.id];
                  const enhancing =
                    busy === `enhance:${slot.original.id}` || busy === "enhance-all";
                  return (
                    <div
                      key={slot.original.id}
                      className="group overflow-hidden rounded-3xl border border-line bg-white shadow-[0_1px_2px_rgb(22_35_29/0.04)]"
                      data-testid="photo-slot"
                    >
                      <div className="relative aspect-square overflow-hidden bg-canvas">
                        {displayUrl ? (
                          <img
                            src={displayUrl}
                            alt={`${isCover ? "Cover" : `Photo ${index + 1}`}${slot.enhanced ? " (enhanced)" : ""}`}
                            className="size-full object-cover"
                            onError={() => onPhotoError?.(slot.display.id)}
                          />
                        ) : (
                          <div className="shimmer size-full" aria-hidden="true" />
                        )}
                        <div className="absolute top-2 left-2 flex flex-wrap gap-1.5">
                          {isCover ? (
                            <Badge tone="lime" className="shadow-sm">
                              Cover
                            </Badge>
                          ) : null}
                        </div>
                        <span
                          className={`absolute bottom-2 left-2 rounded-full px-2.5 py-1 text-[10px] font-bold shadow-sm backdrop-blur-sm ${
                            slot.enhanced
                              ? "bg-forest/90 text-lime"
                              : "bg-paper/90 text-ink"
                          }`}
                        >
                          {slot.enhanced ? "Studio enhanced" : "Original"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 border-t border-line/70 p-1.5">
                        <button
                          type="button"
                          onClick={() => void enhanceSlot(slot)}
                          disabled={busy !== null || disabled}
                          className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[11px] font-bold text-forest transition hover:bg-sage disabled:cursor-not-allowed disabled:opacity-45"
                          aria-label={
                            slot.enhanced
                              ? `Re-enhance photo ${index + 1}`
                              : `Enhance photo ${index + 1}`
                          }
                          title={slot.enhanced ? "Re-enhance" : "Enhance"}
                        >
                          {enhancing ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Wand2 className="size-4" />
                          )}
                          <span className="hidden sm:inline">
                            {slot.enhanced ? "Re-enhance" : "Enhance"}
                          </span>
                        </button>
                        {slot.enhanced ? (
                          <button
                            type="button"
                            onClick={() => setCompareSlot(slot)}
                            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted transition hover:bg-canvas hover:text-ink"
                            aria-label={`Compare before and after for photo ${index + 1}`}
                            title="Compare before & after"
                          >
                            <Columns2 className="size-4" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void makeCover(slot)}
                          disabled={busy !== null || disabled || isCover}
                          className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted transition hover:bg-butter hover:text-warning disabled:cursor-not-allowed disabled:opacity-35"
                          aria-label={`Make photo ${index + 1} the cover`}
                          title={isCover ? "Current cover" : "Make cover"}
                        >
                          {busy === `cover:${slot.original.id}` ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Star className="size-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteSlot(slot)}
                          disabled={busy !== null || disabled}
                          className="inline-flex size-9 cursor-pointer items-center justify-center rounded-xl text-muted transition hover:bg-danger-soft hover:text-danger disabled:cursor-not-allowed disabled:opacity-35"
                          aria-label={`Delete photo ${index + 1}`}
                          title="Delete photo"
                        >
                          {busy === `delete:${slot.original.id}` ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Trash2 className="size-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {Array.from({ length: uploadingCount }).map((_, index) => (
                  <div
                    key={`uploading-${index}`}
                    className="flex aspect-square flex-col items-center justify-center gap-2 rounded-3xl border border-dashed border-line-strong bg-canvas/60 text-muted"
                  >
                    <Loader2 className="size-5 animate-spin" />
                    <span className="text-[11px] font-semibold">Uploading…</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      <div className="rounded-2xl border border-line/80 bg-paper/70 p-4 text-xs leading-relaxed text-muted">
        <strong className="font-bold text-ink">How Studio enhance works:</strong> each
        enhanced copy is processed by Sharp on your FlipKit server — EXIF auto-rotate,
        exposure and color lift, gentle sharpening, resized to 2000px, and saved as an
        optimized JPEG. Each enhanced copy must be 3.5 MB or smaller. Nothing is sent to a
        third-party image service, and originals are always kept. Clear, well-lit original
        photos give the best results.
      </div>

      {/* Compare dialog */}
      <Dialog
        open={compareSlot !== null}
        onOpenChange={(open) => !open && setCompareSlot(null)}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Before &amp; after</DialogTitle>
            <DialogDescription>
              The enhanced copy is used for covers, thumbnails, and listing photos. The
              original is never changed.
            </DialogDescription>
          </DialogHeader>
          {compareSlot ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <figure className="overflow-hidden rounded-2xl border border-line bg-canvas">
                <div className="aspect-square">
                  {photoUrls[compareSlot.original.id] ? (
                    <img
                      src={photoUrls[compareSlot.original.id]}
                      alt="Original photo"
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="shimmer size-full" />
                  )}
                </div>
                <figcaption className="flex items-center justify-between px-3.5 py-2.5 text-xs font-bold">
                  Original
                  <span className="font-medium text-muted">
                    {compareSlot.original.width} × {compareSlot.original.height}
                  </span>
                </figcaption>
              </figure>
              <figure className="overflow-hidden rounded-2xl border border-forest/20 bg-canvas">
                <div className="aspect-square">
                  {compareSlot.enhanced && photoUrls[compareSlot.enhanced.id] ? (
                    <img
                      src={photoUrls[compareSlot.enhanced.id]}
                      alt="Studio enhanced photo"
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="shimmer size-full" />
                  )}
                </div>
                <figcaption className="flex items-center justify-between px-3.5 py-2.5 text-xs font-bold">
                  <span className="inline-flex items-center gap-1.5 text-forest">
                    <Wand2 className="size-3.5" /> Studio enhanced
                  </span>
                  <span className="font-medium text-muted">
                    {compareSlot.enhanced
                      ? `${compareSlot.enhanced.width} × ${compareSlot.enhanced.height}`
                      : "—"}
                  </span>
                </figcaption>
              </figure>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog
        open={deleteSlot !== null}
        onOpenChange={(open) => !open && setDeleteSlot(null)}
      >
        <AlertDialogContent>
          <AlertDialogTitle>Delete this photo?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the original photo and its Studio enhanced copy from your
            workspace. Other photos are not affected. This cannot be undone.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancelButton>Keep photo</AlertDialogCancelButton>
            <AlertDialogActionButton destructive onClick={() => void confirmDelete()}>
              Delete photo
            </AlertDialogActionButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
