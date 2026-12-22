"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, EyeOff, GripVertical } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, MotionConfig, Reorder, useDragControls } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { StatusNote, useStatusNote } from "@/components/ui/status-note";
import { useReorderCategories, type MenuCategory } from "@/hooks/use-menu";
import { ApiError } from "@/lib/api";
import { moveBy } from "@/lib/category-menu";
import { useI18n } from "@/lib/i18n/context";

const sameOrder = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/** Drag-and-drop order of the menu categories, for every ordering screen. Nothing changes until it is saved. */
export function CategoryOrderDialog({
  branchId,
  categories,
  onSaved,
}: {
  branchId: string | null;
  categories: MenuCategory[];
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  // The unsaved order, and the saved order it started from.
  const [edit, setEdit] = useState<{ base: string[]; order: string[] } | null>(null);
  const [moved, setMoved] = useState("");
  const { note, show, clear } = useStatusNote();
  const reorder = useReorderCategories(branchId);

  const saved = categories.map((c) => c.id);
  const byId = new Map(categories.map((c) => [c.id, c]));
  // A category deleted elsewhere while this is open cannot be shown any more.
  const order = edit ? edit.order.filter((id) => byId.has(id)) : saved;
  const changed = !sameOrder(order, saved);
  // Somebody else changed the menu since this edit began. The server refuses such a save, so say it before trying too.
  const refused = reorder.error instanceof ApiError && reorder.error.status === 409;
  const outdated = !reorder.isPending && edit !== null && (refused || (changed && !sameOrder(edit.base, saved)));
  const locked = reorder.isPending || outdated;

  const setOrder = (next: string[]) => setEdit({ base: edit?.base ?? saved, order: next });
  const discard = () => {
    setEdit(null);
    reorder.reset();
    setMoved("");
    clear();
  };
  const move = (id: string, by: -1 | 1) => {
    const next = moveBy(order, id, by);
    setOrder(next);
    setMoved(t("{name}: position {position} of {total}", { name: byId.get(id)!.name, position: next.indexOf(id) + 1, total: next.length }));
  };
  const loadLatest = () => {
    discard();
    void queryClient.invalidateQueries({ queryKey: ["menu", "categories", branchId] });
  };
  const save = () => {
    clear();
    reorder.mutate({ categoryIds: order, expectedCategoryIds: edit?.base ?? saved }, {
      onSuccess: () => {
        discard();
        setOpen(false);
        onSaved();
      },
      onError: (error) => {
        if (!(error instanceof ApiError && error.status === 409)) show("error", t("Could not save the category order. Please try again."));
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (reorder.isPending) return;
        discard();
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button variant="outline" size="sm">
            <ArrowUpDown aria-hidden /> {t("Change category order")}
          </Button>
        }
      />
      <DialogContent className="flex flex-col overflow-hidden sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Category order")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("Drag the categories into the order staff and guests should see. It applies to every ordering screen once you save.")}
        </p>
        <p role="status" className="sr-only">{moved}</p>
        <MotionConfig reducedMotion="user">
          <motion.div layoutScroll className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1">
            <Reorder.Group axis="y" values={order} onReorder={setOrder} className="flex flex-col gap-2 py-1">
              {order.map((id, i) => (
                <Row
                  key={id}
                  category={byId.get(id)!}
                  position={i + 1}
                  last={i === order.length - 1}
                  locked={locked}
                  onMove={(by) => move(id, by)}
                />
              ))}
            </Reorder.Group>
          </motion.div>
        </MotionConfig>
        <StatusNote note={note} onClear={clear} />
        {outdated && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-foreground">
            <span className="min-w-0 flex-1 basis-48">{t("Someone else changed the categories. Your order was not saved.")}</span>
            <Button type="button" size="sm" variant="outline" onClick={loadLatest}>{t("Load latest order")}</Button>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" className="sm:mr-auto" disabled={!changed || locked} onClick={discard}>
            {t("Reset changes")}
          </Button>
          <Button type="button" variant="outline" disabled={reorder.isPending} onClick={() => { discard(); setOpen(false); }}>
            {t("Cancel")}
          </Button>
          <Button type="button" disabled={!changed || locked} onClick={save}>
            {reorder.isPending ? t("Saving…") : t("Save order")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  category,
  position,
  last,
  locked,
  onMove,
}: {
  category: MenuCategory;
  position: number;
  last: boolean;
  locked: boolean;
  onMove: (by: -1 | 1) => void;
}) {
  const { t } = useI18n();
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={category.id}
      dragListener={false}
      dragControls={controls}
      whileDrag={{ scale: 1.02, boxShadow: "0 8px 24px rgb(0 0 0 / 0.18)" }}
      className="relative flex select-none items-center gap-2 rounded-xl border border-border bg-card py-1 pe-1"
    >
      {/* Pointer only: the arrow buttons do the same job for the keyboard and screen readers. */}
      <span
        aria-hidden
        data-testid="category-drag-handle"
        title={t("Drag to move")}
        onPointerDown={(e) => { if (!locked) controls.start(e); }}
        className="flex h-11 w-9 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground active:cursor-grabbing"
      >
        <GripVertical className="h-5 w-5" />
      </span>
      <span className="w-5 shrink-0 text-end text-xs tabular-nums text-muted-foreground">{position}</span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm font-medium text-foreground [overflow-wrap:anywhere]">{category.name}</span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          {t("{items} items{value}", { items: category._count.items, value: "" })}
          {!category.showOnWebsite && <><EyeOff className="ms-1 h-3 w-3" aria-hidden /> {t("Hidden from website")}</>}
        </span>
      </span>
      <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={position === 1 || locked} aria-label={t("Move {value} up", { value: category.name })} onClick={() => onMove(-1)}>
        <ArrowUp className="h-4 w-4" />
      </Button>
      <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={last || locked} aria-label={t("Move {value} down", { value: category.name })} onClick={() => onMove(1)}>
        <ArrowDown className="h-4 w-4" />
      </Button>
    </Reorder.Item>
  );
}
