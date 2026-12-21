"use client";
import { DndContext, DragOverlay, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { useState, type CSSProperties, type ReactNode } from "react";

const DRAG_DISTANCE = 6;
const TOUCH_DELAY = 200;
const DRAG_MS = 200;
const DRAG_EASE = "cubic-bezier(.22,.8,.3,1)";

export function SortableTile({ id, attrs, className = "pd-wtile", children }: {
  id: string; attrs?: Record<string, string | undefined>; className?: string; children: ReactNode;
}) {
  const tile = useSortable({ id, transition: { duration: DRAG_MS, easing: DRAG_EASE } });
  const style: CSSProperties = {
    transform: tile.transform ? `translate3d(${Math.round(tile.transform.x)}px, ${Math.round(tile.transform.y)}px, 0)` : undefined,
    transition: tile.transition,
  };
  return <div ref={tile.setNodeRef} className={className} style={style} data-dragging={tile.isDragging ? "1" : undefined} {...attrs} {...tile.listeners}>{children}</div>;
}

export function SortableRow<T extends { id: string }>({ id, live, tile, body, tail, className = "pd-wrow", liftClass = "pd-wtile", onMove }: {
  id: string; live: T[]; tile: (entry: T) => ReactNode; body: (entry: T) => ReactNode;
  tail?: ReactNode; className?: string; liftClass?: string; // the lifted copy must match the in-place tile's class or its CSS (spacing) differs
  onMove: (active: string, over: string) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: DRAG_DISTANCE } }),
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_DELAY, tolerance: 5 } }),
  );
  const [active, setActive] = useState<string | null>(null);
  const held = live.find((entry) => entry.id === active);
  return (
    <DndContext id={id} sensors={sensors} onDragStart={(ev) => setActive(String(ev.active.id))} onDragCancel={() => setActive(null)}
      onDragEnd={(ev) => { setActive(null); if (ev.over && ev.over.id !== ev.active.id) onMove(String(ev.active.id), String(ev.over.id)); }}>
      <SortableContext items={live.map((entry) => entry.id)} strategy={rectSortingStrategy}>
        <div className={className}>{live.map(tile)}{tail}</div>
      </SortableContext>
      <DragOverlay dropAnimation={{ duration: DRAG_MS, easing: DRAG_EASE }}>
        {held ? <div className={`${liftClass} pd-lift`} aria-hidden="true">{body(held)}</div> : null}
      </DragOverlay>
    </DndContext>
  );
}
