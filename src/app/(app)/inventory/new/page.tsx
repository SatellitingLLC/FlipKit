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
import { Switch } from "@/components/ui/switch";
import {
  captureNewItem,
  type CapturePhotoInput,
  type CaptureStage,
} from "@/features/capture/capture-service";
import { describePipelineStage } from "@/features/inventory/pipeline";
import {
  enhanceImageBlob,
  prepareImageFile,
  type PreparedImage,
} from "@/features/photos/client-image";
import { cn } from "@/lib/utils";

const MAX_PHOTOS = 8;

type PendingPhoto = {
  key: string;
  fileName: string;
  previewUrl: string;
  prepared: PreparedImage;
};

const PROGRESS_STEPS: Array<{ stage: CaptureStage; label: string; detail: string }> = [
  {
    stage: "saving",
    label: "Storing your photos",
    detail: "Originals are saved to your private inventory vault.",
  },
  {
    stage: "enhancing",
    label: "Polishing photos",
    detail: "Auto-rotate, balanced exposure, gentle sharpen with Sharp.",
  },
  {
    stage: "analyzing",
    label: "Analyzing the item",
    detail: describePipelineStage("analyzing"),
  },
  {
    stage: "researching",
    label: "Researching comps",
    detail: describePipelineStage("researching"),
  },
  {
    stage: "pricing",
    label: "Calculating price",
    detail: describePipelineStage("pricing"),
  },
  {
    stage: "shipping",
    label: "Planning shipping",
    detail: describePipelineStage("shipping"),
  },
  {
    stage: "drafting",
    label: "Writing your listing",
    detail: describePipelineStage("drafting"),
  },
  {
    stage: "finalizing",
    label: "Finishing up",
    detail: describePipelineStage("finalizing"),
  },
];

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
  const {
    inventory,
    photos: photoRepo,
    ai,
    research,
    listing,
    userId,
    config,
  } = useFlipKit();
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [processingCount, setProcessingCount] = useState(0);
  const [hint, setHint] = useState("");
  const [autoEnhance, setAutoEnhance] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [stage, setStage] = useState<CaptureStage>("saving");

  const libraryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const resetOnHideRef = useRef(false);

  // With Cache Components, Next.js hides (rather than unmounts) visited routes using React Activity.
  // After a successful capture, clear the form when this page is hidden so the next visit starts fresh.
  // An unfinished draft is intentionally preserved if the user navigates away before submitting.
  useLayoutEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      if (!resetOnHideRef.current) return;
      resetOnHideRef.current = false;
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      setPhotos([]);
      setProcessingCount(0);
      setHint("");
      setAutoEnhance(true);
      setDragActive(false);
      setSubmitting(false);
      setStage("saving");
    };
  }, []);

  const libraryDemo = config.mode === "local" || ai.demo;

  async function addFiles(fileList: FileList | File[]) {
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
          const previewUrl = URL.createObjectURL(prepared.blob);
          objectUrlsRef.current.add(previewUrl);
          setPhotos((current) => {
            if (current.length >= MAX_PHOTOS) {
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
          toast.error("Photo skipped", {
            description:
              error instanceof Error
                ? error.message
                : "That file could not be processed.",
          });
        } finally {
          setProcessingCount((count) => Math.max(0, count - 1));
        }
      }),
    );
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) void addFiles(event.target.files);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (event.dataTransfer.files.length > 0) void addFiles(event.dataTransfer.files);
  }

  function removePhoto(key: string) {
    setPhotos((current) => {
      const target = current.find((photo) => photo.key === key);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        objectUrlsRef.current.delete(target.previewUrl);
      }
      return current.filter((photo) => photo.key !== key);
    });
  }

  async function handleSubmit() {
    if (submitting) return;
    if (photos.length === 0) {
      toast.error("Add at least one photo to analyze the item.");
      return;
    }
    setSubmitting(true);
    setStage("saving");
    const payloadPhotos: CapturePhotoInput[] = photos.map((photo) => ({
      blob: photo.prepared.blob,
      fileName: photo.prepared.fileName,
      width: photo.prepared.width,
      height: photo.prepared.height,
      mimeType: photo.prepared.mimeType,
    }));
    try {
      const result = await captureNewItem(
        {
          inventory,
          photos: photoRepo,
          ai,
          research,
          listing,
          enhancePhoto: enhanceImageBlob,
          onProgress: setStage,
        },
        {
          userId,
          hint,
          photos: payloadPhotos,
          autoEnhance,
        },
      );
      if (result.analysisFailed) {
        toast.error("Item saved, but analysis needs attention", {
          description: result.warnings[result.warnings.length - 1],
          duration: 8000,
        });
      } else {
        toast.success("Item captured", {
          description:
            "Your analysis, pricing, shipping, and listing draft are ready to review.",
        });
        if (result.warnings.length > 0) {
          toast.warning("Some steps were skipped", {
            description: result.warnings[0],
            duration: 7000,
          });
        }
      }
      resetOnHideRef.current = true;
      router.push(`/inventory/${result.item.id}`);
    } catch (error) {
      setSubmitting(false);
      toast.error("Could not capture the item", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  const readyCount = photos.length;
  const canSubmit = readyCount > 0 && processingCount === 0 && !submitting;

  return (
    <div className="mx-auto w-full max-w-[1120px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-10">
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
            Add a few clear photos, drop in a quick note, and FlipKit will handle the
            research, pricing, and listing draft.
          </p>
        </div>
        <Badge
          tone={config.mode === "local" ? "lime" : "green"}
          className="self-start sm:self-auto"
        >
          <Sparkles className="size-3" />
          {config.mode === "local" ? "Demo AI + demo comps" : `AI: ${ai.label}`}
        </Badge>
      </div>

      {submitting ? (
        <CaptureProgress currentStage={stage} />
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-7">
          <div className="space-y-5">
            {/* Photos */}
            <Card className="p-4 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="flex size-7 items-center justify-center rounded-full bg-forest text-[11px] font-extrabold text-lime">
                      1
                    </span>
                    <h2 className="text-[17px] font-bold">Add photos</h2>
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                    Up to {MAX_PHOTOS} photos. The first photo becomes your cover —
                    include any flaws.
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
                className="sr-only"
                onChange={handleInputChange}
                aria-label="Add photos from your device"
              />
              <input
                ref={cameraInputRef}
                data-testid="camera-input"
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                onChange={handleInputChange}
                aria-label="Take a photo with your camera"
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
                      : "border-line-strong bg-canvas/45",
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
                    >
                      <Camera className="size-4" />
                      Take photo
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => libraryInputRef.current?.click()}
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
                        {index === 0 ? (
                          <span className="absolute top-2 left-2 rounded-full bg-forest/90 px-2 py-1 text-[10px] font-bold text-lime backdrop-blur-sm">
                            Cover
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => removePhoto(photo.key)}
                          aria-label={`Remove photo ${index + 1}`}
                          className="absolute top-2 right-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-ink/70 text-white backdrop-blur-sm transition hover:bg-danger"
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
                        className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-line-strong bg-paper/60 text-muted transition hover:border-forest hover:bg-white hover:text-forest"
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
                        gentle sharpen.
                      </p>
                    </div>
                  </div>
                  <Switch
                    id={enhanceId}
                    checked={autoEnhance}
                    onCheckedChange={setAutoEnhance}
                  />
                </div>
              ) : null}
            </Card>

            {/* Context */}
            <Card className="p-4 sm:p-6">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-forest text-[11px] font-extrabold text-lime">
                  2
                </span>
                <h2 className="text-[17px] font-bold">
                  Add a quick note{" "}
                  <span className="font-medium text-muted">(optional)</span>
                </h2>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
                {libraryDemo
                  ? "Demo analysis uses this note to match a sample catalog profile. It does not inspect photo pixels."
                  : "A short note helps the AI identify the right model, edition, or variation."}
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
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  {HINT_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setHint(suggestion)}
                      className={cn(
                        "cursor-pointer rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors",
                        hint === suggestion
                          ? "border-forest bg-forest text-paper"
                          : "border-line bg-white text-muted hover:border-line-strong hover:text-ink",
                      )}
                    >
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
                {processingCount > 0 ? "Preparing photos…" : "Analyze & save item"}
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
                <p className="mt-1.5 text-xs leading-relaxed text-paper/65">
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
                    body: "The first photo becomes the thumbnail on marketplaces.",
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
              <p>
                {config.mode === "local" ? (
                  <>
                    <strong className="font-bold text-ink">Local mode:</strong> photos and
                    items stay in this browser. Analysis, comps, and publishing are
                    clearly labeled demos.
                  </>
                ) : (
                  <>
                    <strong className="font-bold text-ink">Connected mode:</strong> photos
                    upload to your private Supabase Storage bucket and sensitive provider
                    keys stay on the server.
                  </>
                )}
              </p>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function CaptureProgress({ currentStage }: { currentStage: CaptureStage }) {
  const currentIndex = Math.max(
    0,
    PROGRESS_STEPS.findIndex((step) => step.stage === currentStage),
  );
  const percent = Math.round(((currentIndex + 1) / PROGRESS_STEPS.length) * 100);
  const current = PROGRESS_STEPS[currentIndex] ?? PROGRESS_STEPS[0]!;

  return (
    <div className="mx-auto mt-8 max-w-2xl animate-enter">
      <Card className="overflow-hidden">
        <div className="gradient-forest p-6 text-paper sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-white/10">
              <Loader2 className="size-5 animate-spin text-lime" />
            </span>
            <div>
              <p className="text-[11px] font-extrabold tracking-[0.18em] text-lime uppercase">
                Working on it
              </p>
              <h2
                className="mt-0.5 font-display text-[26px] leading-tight font-semibold"
                data-testid="capture-progress-label"
              >
                {current.label}…
              </h2>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-paper/65">{current.detail}</p>
          <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-lime transition-[width] duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="tabular mt-2 text-right text-[11px] font-semibold text-paper/45">
            {percent}%
          </p>
        </div>
        <ol className="divide-y divide-line/70 p-2 sm:p-3">
          {PROGRESS_STEPS.map((step, index) => {
            const done = index < currentIndex;
            const active = index === currentIndex;
            return (
              <li key={step.stage} className="flex items-center gap-3 px-3 py-3">
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold transition-colors",
                    done && "border-success/20 bg-success-soft text-success",
                    active && "border-forest bg-forest text-lime",
                    !done && !active && "border-line bg-canvas text-muted-soft",
                  )}
                >
                  {done ? (
                    <Check className="size-3.5" />
                  ) : active ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    index + 1
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-bold",
                      active ? "text-ink" : done ? "text-ink/75" : "text-muted",
                    )}
                  >
                    {step.label}
                  </p>
                  {active ? (
                    <p className="mt-0.5 text-xs text-muted">{step.detail}</p>
                  ) : null}
                </div>
                {done ? (
                  <span className="text-[11px] font-bold text-success">Done</span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </Card>
      <p className="mt-4 text-center text-xs text-muted">
        Keep this tab open. Your item is saved as soon as the first step finishes; you can
        finish any remaining steps from the item page if something interrupts.
      </p>
    </div>
  );
}
