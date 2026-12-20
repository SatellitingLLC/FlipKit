"use client";

import { RotateCcw, Save, Sparkles, Tags, Trash2, Wand2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogActionButton,
  AlertDialogCancelButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, Input, InputAffix, Select, Textarea } from "@/components/ui/input";
import { DemoNotice, Notice } from "@/components/ui/notice";
import {
  conditionGradeMeta,
  conditionGrades,
  type ConditionGrade,
} from "@/features/condition/types";
import { formatMoney, parseMoneyToCents } from "@/lib/format";
import { itemDetailsPatchSchema, type ItemDetailsPatch } from "@/lib/schemas";
import {
  inventoryStatusMeta,
  inventoryStatuses,
  type InventoryItem,
  type InventoryStatus,
} from "../types";

type FormState = {
  title: string;
  brand: string;
  model: string;
  category: string;
  description: string;
  conditionGrade: ConditionGrade;
  conditionScore: number;
  conditionSummary: string;
  conditionNotes: string;
  defects: string[];
  costBasis: string;
  status: InventoryStatus;
};

function formFromItem(item: InventoryItem): FormState {
  return {
    title: item.title,
    brand: item.brand,
    model: item.model,
    category: item.category,
    description: item.description,
    conditionGrade: item.conditionGrade,
    conditionScore: item.conditionScore,
    conditionSummary: item.conditionSummary,
    conditionNotes: item.conditionNotes,
    defects: [...item.defects],
    costBasis: (item.costBasisCents / 100).toFixed(2),
    status: item.status,
  };
}

export function OverviewTab({
  item,
  busy,
  onSaveDetails,
  onReanalyze,
  onDelete,
}: {
  item: InventoryItem;
  busy: string | null;
  onSaveDetails: (patch: ItemDetailsPatch) => Promise<void>;
  onReanalyze: (hint: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  const [form, setForm] = useState<FormState>(() => formFromItem(item));
  const [defectDraft, setDefectDraft] = useState("");
  const [hint, setHint] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const syncToken = `${item.id}:${item.updatedAt}`;
  const [syncedToken, setSyncedToken] = useState(syncToken);
  if (syncedToken !== syncToken) {
    // Derived-state reset when the persisted item changes (save, re-analysis, or switching items).
    setSyncedToken(syncToken);
    setForm(formFromItem(item));
    setErrors({});
  }
  const dirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(formFromItem(item)),
    [form, item],
  );

  const analysis = item.aiAnalysis;
  const profile = conditionGradeMeta[form.conditionGrade];

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function addDefect() {
    const value = defectDraft.trim();
    if (!value) return;
    if (form.defects.length >= 20) {
      toast.warning("You can list up to 20 condition flaws.");
      return;
    }
    update("defects", [...form.defects, value]);
    setDefectDraft("");
  }

  async function handleSave() {
    const costCents = parseMoneyToCents(form.costBasis);
    if (costCents === null || costCents < 0) {
      setErrors({ costBasis: "Enter a valid cost basis (e.g. 24.50)." });
      document.getElementById(fieldId("cost-basis"))?.focus();
      return;
    }
    const candidate = {
      title: form.title,
      brand: form.brand,
      model: form.model,
      category: form.category,
      description: form.description,
      conditionGrade: form.conditionGrade,
      conditionScore: form.conditionScore,
      conditionSummary: form.conditionSummary,
      conditionNotes: form.conditionNotes,
      defects: form.defects,
      costBasisCents: costCents,
      status: form.status,
    };
    const parsed = itemDetailsPatchSchema.safeParse(candidate);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        nextErrors[key] = issue.message;
      }
      setErrors(nextErrors);
      const firstKey = Object.keys(nextErrors)[0];
      if (firstKey) {
        const focusIdMap: Record<string, string> = {
          title: fieldId("title"),
          brand: fieldId("brand"),
          model: fieldId("model"),
          category: fieldId("category"),
          description: fieldId("description"),
          conditionSummary: fieldId("condition-summary"),
          conditionNotes: fieldId("condition-notes"),
          costBasisCents: fieldId("cost-basis"),
        };
        const target = focusIdMap[firstKey];
        if (target) document.getElementById(target)?.focus();
      }
      toast.error("Please fix the highlighted fields.");
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await onSaveDetails(parsed.data);
      toast.success("Item details saved");
    } catch (error) {
      toast.error("Could not save item details", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  const reanalyzing = busy === "analyzing";

  return (
    <div className="space-y-5">
      {analysis ? (
        analysis.demo ? (
          <DemoNotice title="Demo analysis — not computer vision">
            {analysis.disclaimer}
          </DemoNotice>
        ) : (
          <Notice tone="info" title="AI-generated analysis">
            {analysis.disclaimer}
          </Notice>
        )
      ) : (
        <Notice
          tone="warning"
          role="status"
          title="No analysis yet"
          action={
            <Button
              size="sm"
              variant="accent"
              loading={reanalyzing}
              onClick={() => void onReanalyze(hint)}
              data-testid="run-analysis"
            >
              <Sparkles className="size-3.5" />
              Analyze item
            </Button>
          }
        >
          {analysis === null && busy !== "analyzing"
            ? "Add an optional note below and run the analysis to fill in identification, condition, pricing, and your listing draft."
            : "Running analysis…"}
        </Notice>
      )}

      {/* Details */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3">
          <div>
            <CardTitle>Item details</CardTitle>
            <CardDescription className="mt-1">
              These fields feed your pricing, shipping, and listing copy.
            </CardDescription>
          </div>
          {dirty ? (
            <Badge tone="amber">Unsaved changes</Badge>
          ) : (
            <Badge tone="green">Saved</Badge>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <Field
            label="Title"
            htmlFor={fieldId("title")}
            error={errors.title}
            hint="Short and descriptive — the listing editor trims to 80 characters."
          >
            <Input
              id={fieldId("title")}
              data-testid="item-title-input"
              value={form.title}
              onChange={(event) => update("title", event.target.value)}
              maxLength={200}
              placeholder="What is it?"
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Brand" htmlFor={fieldId("brand")} error={errors.brand}>
              <Input
                id={fieldId("brand")}
                value={form.brand}
                onChange={(event) => update("brand", event.target.value)}
                placeholder="e.g. Nikon"
              />
            </Field>
            <Field label="Model" htmlFor={fieldId("model")} error={errors.model}>
              <Input
                id={fieldId("model")}
                value={form.model}
                onChange={(event) => update("model", event.target.value)}
                placeholder="e.g. FG-20"
              />
            </Field>
          </div>

          <Field
            label="Category"
            htmlFor={fieldId("category")}
            error={errors.category}
            hint="Use “ > ” to separate category levels."
          >
            <Input
              id={fieldId("category")}
              value={form.category}
              onChange={(event) => update("category", event.target.value)}
              placeholder="Cameras & Photo > Film Cameras"
            />
          </Field>

          <Field
            label="Description"
            htmlFor={fieldId("description")}
            error={errors.description}
          >
            <Textarea
              id={fieldId("description")}
              value={form.description}
              onChange={(event) => update("description", event.target.value)}
              rows={6}
              placeholder="Describe the item, what makes it special, and what's included."
              className="min-h-36"
            />
          </Field>

          {analysis ? (
            <div className="space-y-3 rounded-2xl bg-canvas/60 p-4">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wide text-muted uppercase">
                <Tags className="size-3.5" /> AI-suggested specifics
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(analysis.attributes).map(([key, value]) => (
                  <span
                    key={key}
                    className="rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] font-semibold text-ink"
                  >
                    <span className="text-muted">{key}:</span> {value}
                  </span>
                ))}
              </div>
              {analysis.photoNotes.length > 0 ? (
                <ul className="space-y-1 text-[11px] leading-relaxed text-muted">
                  {analysis.photoNotes.map((note) => (
                    <li key={note}>• {note}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Condition */}
      <Card>
        <CardHeader>
          <CardTitle>Condition assessment</CardTitle>
          <CardDescription>
            Condition changes your recommended price. Be candid — honest flaws build trust
            and reduce returns.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <Field label="Condition grade" htmlFor={fieldId("grade")}>
              <Select
                id={fieldId("grade")}
                value={form.conditionGrade}
                onChange={(event) =>
                  update("conditionGrade", event.target.value as ConditionGrade)
                }
              >
                {conditionGrades.map((grade) => (
                  <option key={grade} value={grade}>
                    {conditionGradeMeta[grade].label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={`Condition score: ${form.conditionScore}/10`}
              htmlFor={fieldId("score")}
              hint={profile.description}
            >
              <div className="flex h-12 items-center gap-3 rounded-2xl border border-line bg-white px-4">
                <input
                  id={fieldId("score")}
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={form.conditionScore}
                  onChange={(event) =>
                    update("conditionScore", Number(event.target.value))
                  }
                  className="h-1.5 w-full cursor-pointer accent-forest"
                />
                <span className="tabular w-9 shrink-0 text-right text-sm font-extrabold text-forest">
                  {form.conditionScore}/10
                </span>
              </div>
            </Field>
          </div>

          <Field
            label="Condition summary"
            htmlFor={fieldId("condition-summary")}
            error={errors.conditionSummary}
          >
            <Textarea
              id={fieldId("condition-summary")}
              value={form.conditionSummary}
              onChange={(event) => update("conditionSummary", event.target.value)}
              rows={2}
              placeholder="One or two sentences a buyer should know."
            />
          </Field>

          <Field
            label="Internal notes"
            htmlFor={fieldId("condition-notes")}
            error={errors.conditionNotes}
            hint="Not shown publicly. Great for measurements, testing notes, or sourcing details."
          >
            <Textarea
              id={fieldId("condition-notes")}
              value={form.conditionNotes}
              onChange={(event) => update("conditionNotes", event.target.value)}
              rows={2}
              placeholder="e.g. Tested with fresh batteries; serial 123456."
            />
          </Field>

          <div>
            <p className="text-[13px] font-bold text-ink">Known flaws</p>
            <p className="mt-0.5 text-xs text-muted">
              List anything a careful buyer would notice.
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {form.defects.length === 0 ? (
                <span className="rounded-full bg-success-soft px-3 py-1.5 text-xs font-bold text-success">
                  No flaws noted
                </span>
              ) : (
                form.defects.map((defect, index) => (
                  <span
                    key={`${defect}-${index}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white py-1 pr-1 pl-3 text-xs font-semibold text-ink"
                  >
                    {defect}
                    <button
                      type="button"
                      onClick={() =>
                        update(
                          "defects",
                          form.defects.filter((_, i) => i !== index),
                        )
                      }
                      className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-muted transition hover:bg-danger-soft hover:text-danger"
                      aria-label={`Remove flaw: ${defect}`}
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>
            <div className="mt-2.5 flex gap-2">
              <Input
                value={defectDraft}
                onChange={(event) => setDefectDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addDefect();
                  }
                }}
                placeholder="Add a flaw, then press Enter"
                maxLength={180}
                aria-label="New flaw"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={addDefect}
                disabled={!defectDraft.trim()}
              >
                Add
              </Button>
            </div>
          </div>

          {analysis && analysis.condition.positives.length > 0 ? (
            <div className="rounded-2xl bg-success-soft/60 p-4">
              <p className="text-xs font-bold tracking-wide text-success uppercase">
                Positives from analysis
              </p>
              <ul className="mt-2 grid gap-1.5 text-[13px] leading-relaxed text-ink sm:grid-cols-2">
                {analysis.condition.positives.map((positive) => (
                  <li key={positive} className="flex gap-2">
                    <span className="mt-0.5 text-success">✓</span>
                    {positive}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Accounting + status */}
      <Card>
        <CardHeader>
          <CardTitle>Cost &amp; status</CardTitle>
          <CardDescription>
            Cost basis powers profit estimates. Status controls how the item appears in
            your vault.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Cost basis"
            htmlFor={fieldId("cost-basis")}
            error={errors.costBasis}
            hint="What you paid or the value of your trade."
          >
            <InputAffix
              id={fieldId("cost-basis")}
              prefix="$"
              inputMode="decimal"
              value={form.costBasis}
              onChange={(event) => update("costBasis", event.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field
            label="Inventory status"
            htmlFor={fieldId("status")}
            hint={
              form.status === "demo_listed"
                ? "Demo listed items were only simulated — nothing went to eBay."
                : undefined
            }
          >
            <Select
              id={fieldId("status")}
              value={form.status}
              onChange={(event) =>
                update("status", event.target.value as InventoryStatus)
              }
            >
              {inventoryStatuses.map((status) => (
                <option key={status} value={status}>
                  {inventoryStatusMeta[status].label}
                </option>
              ))}
            </Select>
          </Field>
          {item.pricing ? (
            <div className="rounded-2xl bg-canvas/70 p-4 text-xs leading-relaxed text-muted sm:col-span-2">
              At the current price of{" "}
              <strong className="font-bold text-ink">
                {formatMoney(item.listingPriceCents ?? item.pricing.recommendedCents)}
              </strong>
              , estimated fees are{" "}
              <strong className="font-bold text-ink">
                {formatMoney(item.pricing.estimatedFeeCents)}
              </strong>{" "}
              and projected profit is{" "}
              <strong
                className={
                  item.pricing.profitCents >= 0
                    ? "font-bold text-success"
                    : "font-bold text-danger"
                }
              >
                {formatMoney(item.pricing.profitCents)}
              </strong>
              . Saving a lower cost basis or new condition re-prices the item in the
              Research &amp; price tab.
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="dangerGhost" type="button" disabled={busy !== null}>
              <Trash2 className="size-4" /> Delete item
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>Delete this item?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes{" "}
              <strong className="font-semibold text-ink">{item.title}</strong>, its
              photos, analysis, and listing draft from your workspace. This cannot be
              undone.
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancelButton>Keep item</AlertDialogCancelButton>
              <AlertDialogActionButton destructive onClick={() => void onDelete()}>
                Delete permanently
              </AlertDialogActionButton>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Button
          type="button"
          variant="accent"
          size="lg"
          className="w-full sm:w-auto sm:min-w-[190px]"
          loading={saving}
          disabled={!dirty || busy !== null}
          onClick={handleSave}
          data-testid="save-item-details"
        >
          {!saving ? <Save className="size-4" /> : null}
          {dirty ? "Save changes" : "All changes saved"}
        </Button>
      </div>

      {/* Re-run analysis */}
      {analysis ? (
        <Card className="border-dashed bg-paper/60">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wand2 className="size-4 text-forest" /> Refresh with{" "}
              {analysis.demo ? "demo analysis" : "AI"}
            </CardTitle>
            <CardDescription>
              Re-run identification, condition, research, pricing, shipping, and the
              listing draft. This overwrites those fields and discards manual listing
              edits.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5 sm:flex-row">
            <Input
              value={hint}
              onChange={(event) => setHint(event.target.value)}
              placeholder="Optional note to steer the analysis"
              maxLength={240}
              aria-label="Analysis note"
            />
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="secondary"
                  loading={reanalyzing}
                  disabled={busy !== null && !reanalyzing}
                >
                  <RotateCcw className="size-4" /> Re-run analysis
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogTitle>Refresh this item with AI?</AlertDialogTitle>
                <AlertDialogDescription>
                  FlipKit will re-run analysis, market research, pricing, and shipping,
                  then regenerate the listing draft. Any manual edits to those sections
                  will be replaced.
                </AlertDialogDescription>
                <AlertDialogFooter>
                  <AlertDialogCancelButton>Cancel</AlertDialogCancelButton>
                  <AlertDialogActionButton onClick={() => void onReanalyze(hint)}>
                    Refresh item
                  </AlertDialogActionButton>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
