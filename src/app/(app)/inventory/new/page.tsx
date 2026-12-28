"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Camera,
  Check,
  ImagePlus,
  Info,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { toast } from "sonner";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Switch } from "@/components/ui/switch";
import {
  createPendingCapture,
  type CapturePhotoInput,
} from "@/features/capture/capture-service";
import {
  resolvedConditionPreference,
  stockPhotoAllowance,
  type CaptureFlow,
  type ConditionPreference,
} from "@/features/capture/capture-flow";
import { PUBLIC_SHARE_PHOTO_LIMIT } from "@/features/public-share/limits";
import { getCaptureProviderStatus } from "@/components/providers/provider-summary";
import { postJson } from "@/features/providers/remote";
import { prepareImageFile, type PreparedImage } from "@/features/photos/client-image";
import { cn } from "@/lib/utils";

const MAX_PHOTOS = 8;

const CONDITION_OPTIONS: Array<{ value: ConditionPreference; label: string }> = [
  { value: "auto", label: "Auto (AI decides)" },
  { value: "new", label: "New" },
  { value: "used", label: "Used" },
];

type PendingPhoto = {
  key: string;
  fileName: string;
  previewUrl: string;
  prepared: PreparedImage;
};

const HINT_SUGGESTIONS = [
  "Nikon FG-20 film camera",
  "Sony wireless headphones",
  "Mid-century table lamp",
  "Vintage denim jacket",
];

export default function CapturePage() {
  const router = useRouter();
  const uid = useId();
  const enhanceId = `${uid}-auto-enhance`;
  const hintId = `${uid}-item-hint`;
  const stockPhotosId = `${uid}-use-stock-photos`;
  const conditionLabelId = `${uid}-condition`;
  const { inventory, photos: photoRepo, userId, config } = useFlipKit();
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [processingCount, setProcessingCount] = useState(0);
  const [hint, setHint] = useState("");
  const [autoEnhance, setAutoEnhance] = useState(true);
  const [captureFlow, setCaptureFlow] = useState<CaptureFlow>("photo_only");
  const [conditionPreference, setConditionPreference] =
    useState<ConditionPreference>("auto");
  const [useStockPhotos, setUseStockPhotos] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const libraryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const resetOnHideRef = useRef(false);
  const aliveRef = useRef(true);
  const hiddenRef = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);

  const resetCaptureForm = useCallback(() => {
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
    objectUrlsRef.current.clear();
    setPhotos([]);
    setProcessingCount(0);
    setHint("");
    setAutoEnhance(true);
    setCaptureFlow("photo_only");
    setConditionPreference("auto");
    setUseStockPhotos(true);
    setDragActive(false);
    setSubmitting(false);
    setSubmitError(null);
  }, []);

  // With Cache Components, Next.js hides (rather than unmounts) visited routes using React Activity.
  // Revoke preview URLs whenever the route hides/unmounts, and rebuild them for a preserved draft on return.
  useLayoutEffect(() => {
    // A successful submit can finish while this route is already hidden; never let
    // that stale reset flag wipe a fresh draft when the route is shown again.
    resetOnHideRef.current = false;
    const urls = objectUrlsRef.current;
    setPhotos((current) => {
      if (current.length === 0) return current;
      let changed = false;
      const next = current.map((photo) => {
        if (photo.previewUrl) return photo;
        const previewUrl = URL.createObjectURL(photo.prepared.blob);
        urls.add(previewUrl);
        changed = true;
        return { ...photo, previewUrl };
      });
      return changed ? next : current;
    });
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      if (resetOnHideRef.current) {
        resetOnHideRef.current = false;
        resetCaptureForm();
        return;
      }
      setPhotos((current) => current.map((photo) => ({ ...photo, previewUrl: "" })));
    };
  }, [resetCaptureForm]);

  useEffect(() => {
    aliveRef.current = true;
    hiddenRef.current =
      typeof document !== "undefined" && document.visibilityState === "hidden";
    function handleVisibilityChange() {
      hiddenRef.current = document.visibilityState === "hidden";
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      aliveRef.current = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (submitError) errorRef.current?.focus();
  }, [submitError]);

  const captureProviders = getCaptureProviderStatus(config.providers);

  async function addFiles(fileList: FileList | File[]) {
    if (!aliveRef.current || submitting) return;
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    const remaining = MAX_PHOTOS - photos.length - processingCount;
    if (remaining <= 0) {
      toast.warning(`You can attach up to ${MAX_PHOTOS} photos per item.`);
      return;
    }
    const accepted = incoming.slice(0, remaining);
    if (incoming.length > accepted.length) {
      toast.warning(
        `Only ${MAX_PHOTOS} photos fit per item — the extra files were skipped.`,
      );
    }
    setProcessingCount((count) => count + accepted.length);

    await Promise.all(
      accepted.map(async (file) => {
        try {
          const prepared = await prepareImageFile(file);
          if (!aliveRef.current) return;
          const previewUrl = URL.createObjectURL(prepared.blob);
          objectUrlsRef.current.add(previewUrl);
          setPhotos((current) => {
            if (
              !aliveRef.current ||
              !objectUrlsRef.current.has(previewUrl) ||
              current.length >= MAX_PHOTOS
            ) {
              URL.revokeObjectURL(previewUrl);
              objectUrlsRef.current.delete(previewUrl);
              return current;
            }
            return [
              ...current,
              {
                key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
                fileName: prepared.fileName,
                previewUrl,
                prepared,
              },
            ];
          });
        } catch (error) {
          if (aliveRef.current) {
            toast.error("Photo skipped", {
              description:
                error instanceof Error
                  ? error.message
                  : "That file could not be processed.",
            });
          }
        } finally {
          // Always release the preparing slot, even if the route was hidden while
          // the image was being prepared, so returning cannot leave submit blocked.
          setProcessingCount((count) => Math.max(0, count - 1));
        }
      }),
    );
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (!submitting && event.target.files) void addFiles(event.target.files);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (submitting) return;
    if (event.dataTransfer.files.length > 0) void addFiles(event.dataTransfer.files);
  }

  function removePhoto(key: string) {
    setPhotos((current) => {
      const target = current.find((photo) => photo.key === key);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return current.filter((photo) => photo.key !== key);
    });
  }

  async function handleSubmit() {
    if (submitting) return;
    if (photos.length === 0) {
      const message = "Add at least one photo to analyze the item.";
      setSubmitError(message);
      return;
    }
    setSubmitError(null);
    setSubmitting(true);
    const payloadPhotos: CapturePhotoInput[] = photos.map((photo) => ({
      blob: photo.prepared.blob,
      fileName: photo.prepared.fileName,
    }));
    let createdItemId: string | null = null;
    try {
      const { item } = await createPendingCapture(
        { inventory, photos: photoRepo },
        {
          userId,
          hint,
          photos: payloadPhotos,
          captureFlow,
          conditionPreference: resolvedConditionPreference(
            captureFlow,
            conditionPreference,
          ),
          stockPhotosEnabled: captureFlow === "stock_photos" && useStockPhotos,
          autoEnhance,
        },
      );
      createdItemId = item.id;
      await postJson<{ started: boolean; itemId: string }>("/api/capture/process", {
        itemId: item.id,
      });
    } catch (error) {
      // If the item was persisted but background processing could not start,
      // remove its photos and item row so no stuck "analyzing" duplicate remains.
      if (createdItemId) {
        try {
          await photoRepo.deleteByItem(userId, createdItemId);
        } catch {
          // Keep trying to remove the item row even if photo cleanup fails.
        }
        try {
          await inventory.delete(userId, createdItemId);
        } catch {
          // Rollback is best-effort; surface the original failure below.
        }
      }
      setSubmitting(false);
      const message = error instanceof Error ? error.message : "Please try again.";
      setSubmitError(message);
      if (aliveRef.current && !hiddenRef.current) {
        toast.error("Could not add the item", { description: message });
      }
      return;
    }
    // Always clear the capture draft before leaving, even when the document is hidden,
    // so returning to this preserved route cannot submit the same item twice.
    resetCaptureForm();
    resetOnHideRef.current = true;
    if (!hiddenRef.current) {
      toast.success("Item added — AI is processing it in the background", {
        description: "You can watch progress from your inventory.",
      });
    }
    router.push("/inventory");
  }

  const readyCount = photos.length;
  const stockPhotosLead = captureFlow === "stock_photos" && useStockPhotos;
  const sellerFirstPhotoIsCover = !stockPhotosLead;
  const photoGuidance = stockPhotosLead
    ? `Up to ${MAX_PHOTOS} photos. Stock product photos are placed first when enabled, then your photos are appended — your first photo may not be the cover.`
    : `Up to ${MAX_PHOTOS} photos. The first photo becomes your cover — include any flaws.`;
  const canSubmit = readyCount > 0 && processingCount === 0 && !submitting;
  const liveMessage = submitting
    ? "Saving the item and starting AI processing in the background."
    : processingCount > 0
      ? "Preparing photos."
      : "";

  return (
    <div
      className="mx-auto w-full max-w-[1120px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-10"
      aria-busy={submitting}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="capture-live-status"
      >
        {liveMessage}
      </div>
      <Link
        href="/inventory"
        className="inline-flex items-center gap-1.5 text-[13px] font-bold text-muted transition hover:text-forest"
      >
        <ArrowLeft className="size-4" />
        Back to inventory
      </Link>

      <div className="mt-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-[11px] font-extrabold tracking-[0.2em] text-tangerine-deep uppercase">
            Fast capture
          </p>
          <h1 className="mt-1.5 font-display text-[34px] leading-none font-semibold text-ink sm:text-[42px]">
            Capture an item
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Add a few clear photos, choose how FlipKit should source them, and AI will
            analyze, research, price, and draft the listing in the background.
          </p>
        </div>
        <Badge
          tone={captureProviders.configured ? "green" : "amber"}
          className="self-start sm:self-auto"
        >
          <Sparkles className="size-3" />
          {captureProviders.label}
        </Badge>
      </div>

      {!submitting && submitError ? (
        <div
          ref={errorRef}
          tabIndex={-1}
          className="mt-4 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
          data-testid="capture-error"
        >
          <Notice tone="danger" title="Could not add the item" role="alert">
            {submitError}
          </Notice>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-7">
        <div className="space-y-5">
          {/* Capture flow */}
          <Card className="p-4 sm:p-6" data-testid="capture-flow-card">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-full bg-forest text-[11px] font-extrabold text-lime">
                1
              </span>
              <h2 className="text-[17px] font-bold">Choose how to capture</h2>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              Pick whether FlipKit should add matching stock product photos for a
              new-in-box item, or work only from the photos you take.
            </p>
            <div
              role="group"
              aria-label="Capture flow"
              className="mt-4 grid gap-3 sm:grid-cols-2"
            >
              <button
                type="button"
                aria-pressed={captureFlow === "stock_photos"}
                data-testid="capture-flow-stock_photos"
                onClick={() => setCaptureFlow("stock_photos")}
                disabled={submitting}
                className={cn(
                  "w-full cursor-pointer rounded-2xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-60",
                  captureFlow === "stock_photos"
                    ? "border-forest bg-sage/45 shadow-soft"
                    : "border-line bg-paper hover:border-line-strong",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-[14px] font-bold text-ink">
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-xl",
                        captureFlow === "stock_photos"
                          ? "bg-forest text-lime"
                          : "bg-canvas text-muted",
                      )}
                    >
                      <Sparkles className="size-4" aria-hidden="true" />
                    </span>
                    New in box + stock photos
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border",
                      captureFlow === "stock_photos"
                        ? "border-forest bg-forest text-lime"
                        : "border-control bg-white text-transparent",
                    )}
                  >
                    <Check className="size-3" />
                  </span>
                </span>
                <span className="mt-2 block text-xs leading-relaxed text-muted">
                  AI identifies the item and treats it as new in box. Matching
                  stock/product photos are added first, then your photos are appended —
                  capped so your photos fit within the {PUBLIC_SHARE_PHOTO_LIMIT}-photo
                  marketplace limit.
                </span>
              </button>
              <button
                type="button"
                aria-pressed={captureFlow === "photo_only"}
                data-testid="capture-flow-photo_only"
                onClick={() => setCaptureFlow("photo_only")}
                disabled={submitting}
                className={cn(
                  "w-full cursor-pointer rounded-2xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-60",
                  captureFlow === "photo_only"
                    ? "border-forest bg-sage/45 shadow-soft"
                    : "border-line bg-paper hover:border-line-strong",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="flex items-center gap-2 text-[14px] font-bold text-ink">
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-xl",
                        captureFlow === "photo_only"
                          ? "bg-forest text-lime"
                          : "bg-canvas text-muted",
                      )}
                    >
                      <Camera className="size-4" aria-hidden="true" />
                    </span>
                    My photos only
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border",
                      captureFlow === "photo_only"
                        ? "border-forest bg-forest text-lime"
                        : "border-control bg-white text-transparent",
                    )}
                  >
                    <Check className="size-3" />
                  </span>
                </span>
                <span className="mt-2 block text-xs leading-relaxed text-muted">
                  AI uses only the photos you add — no stock or web photos. Choose the
                  item condition yourself or let AI decide.
                </span>
              </button>
            </div>

            {captureFlow === "stock_photos" ? (
              <div
                className="mt-4 space-y-3 rounded-2xl bg-sage/45 p-3.5"
                data-testid="stock-flow-options"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor={stockPhotosId} className="cursor-pointer">
                      Use stock photos
                    </Label>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">
                      Add matching stock/product photos in front of yours. Up to{" "}
                      {stockPhotoAllowance(readyCount)} stock photos fit next to your{" "}
                      {readyCount} photo{readyCount === 1 ? "" : "s"} within the{" "}
                      {PUBLIC_SHARE_PHOTO_LIMIT}-photo limit.
                    </p>
                  </div>
                  <Switch
                    id={stockPhotosId}
                    checked={useStockPhotos}
                    onCheckedChange={setUseStockPhotos}
                    disabled={submitting}
                  />
                </div>
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-forest">
                  <Check className="size-3 shrink-0" aria-hidden="true" />
                  Condition is fixed to new in box for this flow.
                </p>
              </div>
            ) : (
              <div
                className="mt-4 rounded-2xl bg-sage/45 p-3.5"
                data-testid="photo-only-options"
              >
                <p id={conditionLabelId} className="text-[13px] font-bold text-ink">
                  Condition
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">
                  Let AI decide, or mark the item new or used.
                </p>
                <div
                  role="group"
                  aria-labelledby={conditionLabelId}
                  className="mt-2.5 flex flex-wrap gap-2"
                >
                  {CONDITION_OPTIONS.map((option) => {
                    const active = conditionPreference === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setConditionPreference(option.value)}
                        aria-pressed={active}
                        data-testid={`condition-${option.value}`}
                        disabled={submitting}
                        className={cn(
                          "inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-60",
                          active
                            ? "border-forest bg-forest text-paper"
                            : "border-control bg-white text-muted hover:border-ink hover:text-ink",
                        )}
                      >
                        {active ? <Check className="size-3" aria-hidden="true" /> : null}
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </Card>

          {/* Photos */}
          <Card className="p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-full bg-forest text-[11px] font-extrabold text-lime">
                    2
                  </span>
                  <h2 className="text-[17px] font-bold">Add photos</h2>
                </div>
                <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                  {photoGuidance}
                </p>
              </div>
              <span className="tabular shrink-0 rounded-full bg-canvas px-2.5 py-1 text-[11px] font-bold text-muted">
                {readyCount}/{MAX_PHOTOS}
              </span>
            </div>

            <input
              ref={libraryInputRef}
              data-testid="photo-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              tabIndex={-1}
              className="sr-only"
              onChange={handleInputChange}
              aria-label="Add photos from your device"
              disabled={submitting}
            />
            <input
              ref={cameraInputRef}
              data-testid="camera-input"
              type="file"
              accept="image/*"
              capture="environment"
              tabIndex={-1}
              className="sr-only"
              onChange={handleInputChange}
              aria-label="Take a photo with your camera"
              disabled={submitting}
            />

            {photos.length === 0 ? (
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={cn(
                  "mt-4 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed px-4 py-8 text-center transition-colors sm:py-10",
                  dragActive
                    ? "border-tangerine bg-tangerine-soft/50"
                    : "border-control bg-canvas/45",
                )}
              >
                <div className="gradient-warm flex size-16 items-center justify-center rounded-3xl text-tangerine-deep shadow-soft">
                  {processingCount > 0 ? (
                    <Loader2 className="size-7 animate-spin" />
                  ) : (
                    <ImagePlus className="size-7" strokeWidth={1.7} />
                  )}
                </div>
                <p className="mt-4 text-[15px] font-bold">
                  {processingCount > 0
                    ? "Preparing your photos…"
                    : "Drop photos here, or choose how to add them"}
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted">
                  JPG, PNG, or WebP up to 25 MB each. Photos are resized to 1800px and
                  stored with your item.
                </p>
                <div className="mt-4 flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  <Button
                    variant="accent"
                    onClick={() => cameraInputRef.current?.click()}
                    disabled={submitting}
                  >
                    <Camera className="size-4" />
                    Take photo
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => libraryInputRef.current?.click()}
                    disabled={submitting}
                  >
                    <Upload className="size-4" />
                    Choose photos
                  </Button>
                </div>
              </div>
            ) : (
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={cn(
                  "mt-4 rounded-3xl border-2 border-dashed p-3 transition-colors sm:p-4",
                  dragActive
                    ? "border-tangerine bg-tangerine-soft/40"
                    : "border-transparent bg-canvas/45",
                )}
              >
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {photos.map((photo, index) => (
                    <div
                      key={photo.key}
                      className="group relative aspect-square overflow-hidden rounded-2xl border border-line bg-canvas"
                    >
                      <img
                        src={photo.previewUrl}
                        alt={`Photo ${index + 1}: ${photo.fileName}`}
                        className="size-full object-cover"
                      />
                      {index === 0 && sellerFirstPhotoIsCover ? (
                        <span className="absolute top-2 left-2 rounded-full bg-forest/90 px-2 py-1 text-[10px] font-bold text-lime backdrop-blur-sm">
                          Cover
                        </span>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => removePhoto(photo.key)}
                        aria-label={`Remove photo ${index + 1}`}
                        disabled={submitting}
                        className="absolute top-2 right-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-ink/70 text-white backdrop-blur-sm transition hover:bg-danger disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <X className="size-4" />
                      </button>
                      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-ink/70 to-transparent px-2.5 pt-6 pb-2 text-[10px] font-semibold text-white">
                        {photo.prepared.width} × {photo.prepared.height}
                      </span>
                    </div>
                  ))}
                  {Array.from({ length: processingCount }).map((_, index) => (
                    <div
                      key={`processing-${index}`}
                      className="flex aspect-square flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line-strong bg-canvas/70 text-muted"
                    >
                      <Loader2 className="size-5 animate-spin" />
                      <span className="text-[11px] font-semibold">Preparing…</span>
                    </div>
                  ))}
                  {photos.length + processingCount < MAX_PHOTOS ? (
                    <button
                      type="button"
                      onClick={() => libraryInputRef.current?.click()}
                      disabled={submitting}
                      className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-line-strong bg-paper/60 text-muted transition hover:border-forest hover:bg-white hover:text-forest disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ImagePlus className="size-6" />
                      <span className="text-xs font-bold">Add more</span>
                    </button>
                  ) : null}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-muted">
                    Tap <strong className="font-bold text-ink">Add more</strong> or drop
                    files anywhere in this area.
                  </p>
                  <div className="flex gap-2 sm:hidden">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => cameraInputRef.current?.click()}
                      disabled={submitting}
                    >
                      <Camera className="size-4" /> Camera
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {photos.length > 0 ? (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-sage/55 px-3.5 py-3">
                <div className="flex items-center gap-2.5">
                  <Wand2 className="size-4 shrink-0 text-forest" />
                  <div>
                    <Label htmlFor={enhanceId} className="cursor-pointer">
                      Studio enhance photos
                    </Label>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">
                      Keep originals and add a polished copy with balanced light and
                      gentle sharpen. Studio enhance accepts photos up to 3.5 MB.
                    </p>
                  </div>
                </div>
                <Switch
                  id={enhanceId}
                  checked={autoEnhance}
                  onCheckedChange={setAutoEnhance}
                  disabled={submitting}
                />
              </div>
            ) : null}
          </Card>

          {/* Context */}
          <Card className="p-4 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-full bg-forest text-[11px] font-extrabold text-lime">
                3
              </span>
              <h2 className="text-[17px] font-bold">
                Add a quick note{" "}
                <span className="font-medium text-muted">(optional)</span>
              </h2>
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              A short note helps the AI identify the right model, edition, or variation.
            </p>
            <div className="mt-4">
              <Label htmlFor={hintId} className="sr-only">
                Item note
              </Label>
              <Input
                id={hintId}
                data-testid="item-hint"
                value={hint}
                onChange={(event) => setHint(event.target.value)}
                placeholder="e.g. Nikon FG-20 film camera with 50mm lens"
                maxLength={240}
                disabled={submitting}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                {HINT_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setHint(suggestion)}
                    aria-pressed={hint === suggestion}
                    disabled={submitting}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                      hint === suggestion
                        ? "border-forest bg-forest text-paper"
                        : "border-control bg-white text-muted hover:border-ink hover:text-ink",
                    )}
                  >
                    {hint === suggestion ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : null}
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <div className="flex flex-col-reverse items-stretch gap-3 sm:flex-row sm:items-center sm:justify-between">
            <Link
              href="/inventory"
              className="inline-flex h-11 items-center justify-center rounded-full px-4 text-sm font-bold text-muted transition hover:text-ink"
            >
              Cancel
            </Link>
            <Button
              variant="accent"
              size="lg"
              className="w-full sm:min-w-[260px]"
              disabled={!canSubmit}
              loading={submitting}
              onClick={handleSubmit}
              data-testid="analyze-item"
            >
              <Sparkles className="size-[18px]" />
              {processingCount > 0
                ? "Preparing photos…"
                : submitting
                  ? "Adding item…"
                  : "Save & process item"}
            </Button>
          </div>
        </div>

        {/* Sidebar guidance */}
        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <div className="gradient-forest p-5 text-paper">
              <span className="inline-flex size-10 items-center justify-center rounded-2xl bg-white/10 text-lime">
                <ShieldCheck className="size-5" />
              </span>
              <h2 className="mt-3.5 font-display text-[22px] leading-tight font-semibold">
                Photos that sell
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-paper/80">
                A little care at capture saves time when you review the listing.
              </p>
            </div>
            <ul className="space-y-3.5 p-5">
              {[
                {
                  title: "Use soft, even light",
                  body: "Daylight near a window beats harsh overhead bulbs.",
                },
                {
                  title: "Fill the frame",
                  body: "Make the item cover most of the shot, then add detail angles.",
                },
                {
                  title: "Show the flaws",
                  body: "Close-ups of wear build buyer trust and reduce returns.",
                },
                {
                  title: "Keep the cover clean",
                  body: stockPhotosLead
                    ? "Stock product photos are placed first when enabled, then your photos are appended — so your first photo may not be the cover."
                    : "The first photo becomes the thumbnail on marketplaces.",
                },
              ].map((tip, index) => (
                <li key={tip.title} className="flex gap-3">
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-sage text-[10px] font-extrabold text-forest">
                    {index + 1}
                  </span>
                  <div>
                    <p className="text-[13px] font-bold text-ink">{tip.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">
                      {tip.body}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <div className="flex gap-2.5 rounded-3xl border border-line/80 bg-paper/70 p-4 text-xs leading-relaxed text-muted">
            <Info className="mt-0.5 size-4 shrink-0 text-forest" />
            <div>
              <p>
                <strong className="font-bold text-ink">Private storage:</strong> photos
                upload to your private Supabase Storage bucket and sensitive provider keys
                stay on the server.
              </p>
              <p className="mt-1.5">
                Photos and notes are sent to your configured AI provider for analysis.
                Nothing is sent to eBay unless you publish a listing.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
