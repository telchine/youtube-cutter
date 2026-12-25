import { useEffect, useRef } from "react";
import { formatTime } from "./time";

const RULER = 26;
const LANE_ROW = 28;
const MAX_ROWS = 4;
const EDGE = 6; // px on each side of an edge
const SNAP = 8; // px
const DRAG_START = 3; // px before a press becomes a drag
const AUTOSCROLL = 14; // px from the sides
const RED = "#dc2626";
const FONT = "17px VT323, monospace";
const STEPS = [
    1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000,
    1800000, 3600000,
];

// Overlapping clips stack in rows.
function layoutClips(clips) {
    const ends = [];
    const rows = new Map();
    for (const c of clips) {
        let row = ends.findIndex((end) => end <= c.in);
        if (row < 0) row = ends.length;
        row = Math.min(row, MAX_ROWS - 1);
        ends[row] = Math.max(ends[row] || 0, c.out);
        rows.set(c.id, row);
    }
    return { rows, count: Math.max(1, ends.length) };
}

function fitCanvas(canvas) {
    const { clientWidth: width, clientHeight: height } = canvas;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
}

export default function Timeline({ store, player, peaks, snapRef, onTime }) {
    const mainRef = useRef(null);
    const overviewRef = useRef(null);

    useEffect(() => {
        const main = mainRef.current;
        const overview = overviewRef.current;
        let pointer = null; // last hover position
        let drag = null;
        let dragCount = 0;
        let lastDrawn = "";
        let frame;

        const toX = (ms) => (ms - store.view.start) * store.view.zoom;
        const toTime = (x) => Math.min(store.duration, Math.max(0, store.view.start + x / store.view.zoom));
        const position = (e) => {
            const box = main.getBoundingClientRect();
            return { x: e.clientX - box.left, y: e.clientY - box.top, alt: e.altKey };
        };
        const geometry = () => {
            const lanes = layoutClips(store.sorted());
            const laneTop = main.clientHeight - lanes.count * LANE_ROW - 4;
            return { ...lanes, laneTop };
        };

        // ----- finding what is under the pointer -----

        function edgeNear(item, x) {
            const a = toX(item.in);
            const b = toX(item.out);
            const inner = Math.min(EDGE, (b - a) / 4); // leaves short clips a middle to grab
            const hits = [];
            if (x >= a - EDGE && x <= a + inner) hits.push(["in", Math.abs(x - a)]);
            if (x >= b - inner && x <= b + EDGE) hits.push(["out", Math.abs(x - b)]);
            hits.sort((p, q) => p[1] - q[1]);
            return hits[0]?.[0] || null;
        }
        function hitTest({ x, y }) {
            const { rows, laneTop } = geometry();
            if (y < RULER) return { zone: "ruler" };
            const active = store.active();
            if (y < laneTop) {
                const edge = active && edgeNear(active, x);
                return edge ? { zone: "edge", edge } : { zone: "wave" };
            }
            const row = Math.floor((y - laneTop) / LANE_ROW);
            const inRow = store.sorted().filter((c) => rows.get(c.id) === row);
            inRow.sort((a, b) => (b.id === store.doc.selected) - (a.id === store.doc.selected));
            for (const c of inRow) {
                const edge = edgeNear(c, x);
                if (edge) return { zone: "edge", edge, id: c.id };
            }
            const clip = inRow.find((c) => x >= toX(c.in) && x <= toX(c.out));
            return clip ? { zone: "clip", id: clip.id } : { zone: "lane" };
        }

        // ----- dragging -----

        function snap(time, alt, options) {
            if (!snapRef.current || alt) return time;
            return store.snap(time, SNAP / store.view.zoom, options);
        }
        function updateDrag() {
            const { hit, key, alt } = drag;
            const time = toTime(drag.x);
            const playhead = player.time;
            if (hit.zone === "ruler") {
                player.seek(snap(time, alt));
            } else if (hit.zone === "wave") {
                store.setRange(drag.anchor, snap(time, alt, { playhead, exclude: ["range"] }), key);
            } else if (hit.zone === "edge") {
                const exclude = [store.doc.selected ?? "range"];
                store.trim(hit.edge, snap(time + drag.offset, alt, { playhead, exclude }), key);
            } else if (hit.zone === "clip") {
                const options = { playhead, exclude: [hit.id] };
                const start = time + drag.offset;
                const end = start + drag.length;
                const byStart = snap(start, alt, options) - start;
                const byEnd = snap(end, alt, options) - end;
                const shift = byStart && (!byEnd || Math.abs(byStart) <= Math.abs(byEnd)) ? byStart : byEnd;
                store.move(start + shift, key);
            }
        }

        function onDown(e) {
            if (e.button !== 0) return;
            document.activeElement?.blur(); // commits a time or name being typed
            main.setPointerCapture(e.pointerId);
            const p = position(e);
            const hit = hitTest(p);
            const time = toTime(p.x);
            drag = { ...p, hit, startX: p.x, moved: false, key: `drag${++dragCount}`, offset: 0 };
            if (hit.zone === "ruler") {
                drag.moved = true;
                updateDrag();
            } else if (hit.zone === "edge") {
                if (hit.id !== undefined && hit.id !== store.doc.selected) store.select(hit.id);
                drag.offset = store.active()[hit.edge] - time;
                store.setEdge(hit.edge);
            } else if (hit.zone === "clip") {
                store.select(hit.id);
                const clip = store.clip(hit.id);
                drag.offset = clip.in - time;
                drag.length = clip.out - clip.in;
            } else if (hit.zone === "wave") {
                drag.anchor = snap(time, p.alt, { playhead: player.time, exclude: ["range"] });
            }
        }
        function onMove(e) {
            pointer = position(e);
            if (!drag) {
                const { zone } = hitTest(pointer);
                main.style.cursor =
                    { edge: "ew-resize", clip: "grab", wave: "crosshair", ruler: "pointer" }[zone] || "default";
                return;
            }
            Object.assign(drag, pointer);
            if (!drag.moved && Math.abs(drag.x - drag.startX) > DRAG_START) drag.moved = true;
            if (drag.moved) updateDrag();
        }
        function onUp() {
            if (!drag) return;
            const { hit, moved, startX } = drag;
            if (!moved && hit.zone === "wave") player.seek(toTime(startX));
            if (!moved && hit.zone === "lane") {
                if (store.doc.selected !== null) store.deselect();
                player.seek(toTime(startX));
            }
            drag = null;
            store.endGesture();
        }
        function cancelDrag() {
            if (!drag) return false;
            store.cancelGesture(drag.key);
            drag = null;
            return true;
        }
        function onDouble(e) {
            const p = position(e);
            const hit = hitTest(p);
            const { range } = store.doc;
            const time = toTime(p.x);
            if (hit.zone === "clip") player.playBounds(() => store.clip(hit.id));
            else if (hit.zone === "wave" && range && time >= range.in && time <= range.out)
                player.playBounds(() => store.doc.range);
        }
        function onKey(e) {
            // Runs before the editor's own Escape handling.
            if (e.key === "Escape" && cancelDrag()) e.stopImmediatePropagation();
        }

        // ----- scroll and zoom -----

        function onWheel(e) {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault(); // a trackpad pinch arrives as ctrl + wheel
                const amount = Math.min(50, Math.max(-50, e.deltaY));
                store.zoomAt(e.clientX - main.getBoundingClientRect().left, Math.exp(-amount * 0.01));
                return;
            }
            const horizontal = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
            if (Math.abs(horizontal) <= Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
            e.preventDefault(); // also stops the browser's swipe-back
            player.follow = false;
            store.pan(horizontal / store.view.zoom);
        }

        // ----- overview -----

        let grab = null;
        const overviewTime = (e) => {
            const box = overview.getBoundingClientRect();
            return ((e.clientX - box.left) / box.width) * store.duration;
        };
        function overviewDown(e) {
            if (e.button !== 0) return;
            overview.setPointerCapture(e.pointerId);
            const time = overviewTime(e);
            const { start } = store.view;
            const inside = time >= start && time <= start + store.span();
            grab = inside ? time - start : store.span() / 2;
            overviewMove(e);
        }
        function overviewMove(e) {
            if (grab === null) return;
            player.follow = false;
            store.setView(overviewTime(e) - grab, store.view.zoom);
        }
        const overviewUp = () => (grab = null);

        // ----- drawing -----

        function drawRuler(ctx, width) {
            const { start, zoom } = store.view;
            const step = STEPS.find((s) => s * zoom >= 95) || STEPS.at(-1);
            const minor = step / 5;
            const decimals = step >= 1000 ? 0 : step >= 100 ? 1 : step >= 10 ? 2 : 3;
            ctx.fillStyle = "#000";
            for (let i = Math.floor(start / minor); i * minor <= start + width / zoom; i++) {
                const x = Math.round(toX(i * minor));
                const major = i % 5 === 0;
                ctx.fillRect(x, major ? RULER - 12 : RULER - 5, 1, major ? 12 : 5);
                if (major) ctx.fillText(formatTime(i * minor, decimals), x + 4, 13);
            }
            ctx.fillRect(0, RULER - 1, width, 1);
        }
        function drawMain() {
            const { ctx, width, height } = fitCanvas(main);
            const { rows, laneTop } = geometry();
            const { doc, view } = store;
            const active = store.active();
            const waveHeight = laneTop - RULER;
            ctx.font = FONT;
            ctx.textBaseline = "alphabetic";

            for (const c of doc.clips) {
                if (c === active) continue;
                ctx.fillStyle = "rgba(0,0,0,0.05)";
                ctx.fillRect(toX(c.in), RULER, toX(c.out) - toX(c.in), waveHeight);
            }
            if (active) {
                ctx.fillStyle = "rgba(220,38,38,0.16)";
                ctx.fillRect(toX(active.in), RULER, toX(active.out) - toX(active.in), waveHeight);
            }
            ctx.fillStyle = "#000";
            peaks.draw(ctx, { ...view, width, middle: RULER + waveHeight / 2, height: waveHeight - 16 });
            drawRuler(ctx, width);

            if (active) {
                for (const edge of ["in", "out"]) {
                    const x = toX(active[edge]);
                    const picked = store.edge === edge;
                    ctx.fillStyle = RED;
                    ctx.fillRect(x - (picked ? 1.5 : 0.5), RULER, picked ? 3 : 1, waveHeight);
                    ctx.fillRect(edge === "in" ? x : x - 6, RULER + waveHeight / 2 - 16, 6, 32);
                }
            }

            ctx.fillStyle = "#000";
            ctx.fillRect(0, laneTop - 1, width, 1);
            store.sorted().forEach((c, i) => {
                const x = toX(c.in);
                const w = Math.max(2, toX(c.out) - x);
                if (x > width || x + w < 0) return;
                const y = laneTop + rows.get(c.id) * LANE_ROW + 3;
                const selected = c.id === doc.selected;
                ctx.fillStyle = selected ? RED : "#fff";
                ctx.fillRect(x, y, w, LANE_ROW - 6);
                ctx.strokeStyle = selected ? RED : "#000";
                ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), LANE_ROW - 7);
                if (w < 22) return;
                ctx.save();
                ctx.beginPath();
                ctx.rect(x, y, w - 4, LANE_ROW);
                ctx.clip();
                ctx.fillStyle = selected ? "#fff" : "#000";
                ctx.fillText(`${i + 1} ${c.name}`, Math.max(x, 0) + 7, y + 16);
                ctx.restore();
            });

            if (pointer && !drag) {
                ctx.fillStyle = "rgba(0,0,0,0.35)";
                ctx.fillRect(Math.round(pointer.x), RULER, 1, waveHeight);
            }
            const x = toX(player.time);
            ctx.fillStyle = RED;
            ctx.fillRect(x - 1, 0, 2, height);
            ctx.beginPath();
            ctx.moveTo(x - 6, 0);
            ctx.lineTo(x + 6, 0);
            ctx.lineTo(x, 9);
            ctx.fill();

            // Live time label at the pointer, or at the edge being dragged
            if (pointer) {
                let time = toTime(pointer.x);
                if (drag?.moved && active && drag.hit.zone === "edge") time = active[drag.hit.edge];
                else if (drag?.hit.zone === "ruler") time = player.time;
                const label = formatTime(time);
                const w = ctx.measureText(label).width + 12;
                const left = Math.min(width - w, Math.max(0, toX(time) + 8));
                ctx.fillStyle = "#000";
                ctx.fillRect(left, RULER + 5, w, 20);
                ctx.fillStyle = "#fff";
                ctx.fillText(label, left + 6, RULER + 20);
            }
        }
        function drawOverview() {
            const { ctx, width, height } = fitCanvas(overview);
            const scale = width / store.duration;
            const active = store.active();
            ctx.fillStyle = "#737373";
            peaks.draw(ctx, { start: 0, zoom: scale, width, middle: height / 2, height: height - 14 });
            for (const c of store.doc.clips) {
                ctx.fillStyle = c === active ? RED : "#000";
                ctx.fillRect(c.in * scale, height - 4, Math.max(2, (c.out - c.in) * scale), 4);
            }
            if (active) {
                ctx.fillStyle = "rgba(220,38,38,0.25)";
                ctx.fillRect(active.in * scale, 0, Math.max(2, (active.out - active.in) * scale), height);
            }
            const boxWidth = Math.max(8, store.span() * scale);
            const boxLeft = Math.min(width - boxWidth, store.view.start * scale);
            ctx.fillStyle = "rgba(255,255,255,0.65)";
            ctx.fillRect(0, 0, boxLeft, height);
            ctx.fillRect(boxLeft + boxWidth, 0, width, height);
            ctx.strokeStyle = "#000";
            ctx.lineWidth = 2;
            ctx.strokeRect(boxLeft + 1, 1, boxWidth - 2, height - 2);
            ctx.fillStyle = RED;
            ctx.fillRect(player.time * scale - 1, 0, 2, height);
        }

        function loop() {
            frame = requestAnimationFrame(loop);
            if (!store.view.zoom) return;
            const { x } = drag || {};
            if (drag?.moved && (x < AUTOSCROLL || x > store.view.width - AUTOSCROLL)) {
                const over = x < AUTOSCROLL ? x - AUTOSCROLL : x - store.view.width + AUTOSCROLL;
                const before = store.view.start;
                player.follow = false;
                store.pan(Math.min(30, Math.max(-30, over)) / store.view.zoom);
                if (store.view.start !== before) updateDrag();
            }
            const time = player.time;
            if (player.direction && player.follow && !drag) {
                const { start } = store.view;
                const span = store.span();
                if (time > start + span) store.setView(time - span * 0.05, store.view.zoom);
                else if (time < start) store.setView(time - span * 0.95, store.view.zoom);
            }
            const state = `${store.version}|${time}|${pointer?.x},${pointer?.y}|${!!drag}|${main.clientHeight}|${window.devicePixelRatio}`;
            if (state === lastDrawn) return;
            lastDrawn = state;
            drawMain();
            drawOverview();
            onTime(time);
        }

        const onLeave = () => {
            if (!drag) pointer = null;
        };
        const observer = new ResizeObserver(() => store.resize(main.clientWidth));
        observer.observe(main);
        document.fonts.load(FONT).then(() => (lastDrawn = ""));
        main.addEventListener("pointerdown", onDown);
        main.addEventListener("pointermove", onMove);
        main.addEventListener("pointerup", onUp);
        main.addEventListener("pointercancel", cancelDrag);
        main.addEventListener("pointerleave", onLeave);
        main.addEventListener("dblclick", onDouble);
        main.addEventListener("wheel", onWheel, { passive: false });
        overview.addEventListener("pointerdown", overviewDown);
        overview.addEventListener("pointermove", overviewMove);
        overview.addEventListener("pointerup", overviewUp);
        overview.addEventListener("pointercancel", overviewUp);
        window.addEventListener("keydown", onKey, true);
        loop();
        return () => {
            cancelAnimationFrame(frame);
            observer.disconnect();
            window.removeEventListener("keydown", onKey, true);
            for (const [type, fn] of Object.entries({
                pointerdown: onDown, pointermove: onMove, pointerup: onUp, pointercancel: cancelDrag,
                pointerleave: onLeave, dblclick: onDouble, wheel: onWheel,
            })) main.removeEventListener(type, fn);
            for (const [type, fn] of Object.entries({
                pointerdown: overviewDown, pointermove: overviewMove, pointerup: overviewUp, pointercancel: overviewUp,
            })) overview.removeEventListener(type, fn);
        };
    }, [store, player, peaks, snapRef, onTime]);

    return (
        <div className="flex min-h-[300px] flex-1 flex-col border-y border-black">
            <canvas
                ref={overviewRef}
                className="h-12 w-full shrink-0 cursor-pointer touch-none border-b border-black"
                aria-label="Overview of the whole file"
            />
            <canvas
                ref={mainRef}
                className="min-h-0 w-full flex-1 touch-none select-none"
                aria-label="Waveform. Drag to select a range. Every action also has a keyboard shortcut."
            />
        </div>
    );
}
