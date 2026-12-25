// Editor state: clips, the temporary range, effects, undo history and zoom.
// Plain JavaScript so it can be tested without a browser.

export const MIN_LENGTH = 10; // ms
export const MAX_ZOOM = 1; // pixels per ms, so 1000 px per second
export const FREQ_MAX = 20000;
export const DEFAULT_FX = { speed: 1, reverse: false, lowCut: 0, highCut: FREQ_MAX };
export const isFxActive = (fx) => Object.keys(DEFAULT_FX).some((key) => fx[key] !== DEFAULT_FX[key]);
const HISTORY_LIMIT = 100;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isValid = (r, duration) =>
    r && Number.isFinite(r.in) && Number.isFinite(r.out) && r.in >= 0 && r.out <= duration && r.out - r.in >= MIN_LENGTH;

export class Store {
    constructor({ duration, slug, saved, onSave }) {
        this.duration = duration;
        this.slug = slug;
        this.onSave = onSave;
        this.listeners = new Set();
        this.version = 0;
        this.past = [];
        this.future = [];
        this.gesture = null; // key that merges one drag into one undo step
        this.edge = null; // "in" | "out": the edge that , and . nudge
        this.view = { start: 0, zoom: 0, width: 0 };
        this.previousView = null;
        this.doc = { clips: [], range: null, selected: null, fx: DEFAULT_FX, next: 1 };
        if (saved) {
            const clips = (saved.clips || []).filter((c) => isValid(c, duration));
            this.doc = {
                clips,
                range: isValid(saved.range, duration) ? saved.range : null,
                selected: clips.some((c) => c.id === saved.selected) ? saved.selected : null,
                fx: { ...DEFAULT_FX, ...saved.fx },
                next: Math.max(saved.next || 1, ...clips.map((c) => c.id + 1)),
            };
        }
    }

    subscribe = (fn) => {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    };
    getVersion = () => this.version;
    notify() {
        this.version++;
        this.listeners.forEach((fn) => fn());
    }

    // ----- history -----

    // Changes sharing a gesture key become a single undo step.
    commit(changes, gesture = null) {
        if (!gesture || gesture !== this.gesture) {
            this.past = [...this.past.slice(1 - HISTORY_LIMIT), this.doc];
            this.future = [];
        }
        this.gesture = gesture;
        this.apply({ ...this.doc, ...changes });
    }
    apply(doc) {
        this.doc = doc;
        this.onSave?.(doc);
        this.notify();
    }
    endGesture() {
        this.gesture = null;
    }
    cancelGesture(gesture) {
        if (gesture && this.gesture === gesture) this.apply(this.past.pop());
        this.gesture = null;
    }
    undo() {
        if (!this.past.length) return;
        this.gesture = null;
        this.future.push(this.doc);
        this.apply(this.past.pop());
    }
    redo() {
        if (!this.future.length) return;
        this.gesture = null;
        this.past.push(this.doc);
        this.apply(this.future.pop());
    }

    // ----- what is being edited -----

    clip(id) {
        return this.doc.clips.find((c) => c.id === id) || null;
    }
    // The selected clip, otherwise the range.
    active() {
        return this.clip(this.doc.selected) || this.doc.range;
    }
    // Selecting is not an undo step.
    select(id) {
        this.edge = null;
        this.apply({ ...this.doc, selected: id, range: id === null ? this.doc.range : null });
    }
    deselect() {
        this.edge = null;
        if (this.doc.range) this.commit({ range: null, selected: null });
        else this.apply({ ...this.doc, selected: null });
    }
    setEdge(edge) {
        this.edge = edge;
        this.notify();
    }

    setRange(a, b, gesture) {
        let start = clamp(Math.round(Math.min(a, b)), 0, this.duration - MIN_LENGTH);
        let end = clamp(Math.round(Math.max(a, b)), start + MIN_LENGTH, this.duration);
        this.commit({ range: { in: start, out: end }, selected: null }, gesture);
    }
    updateActive(times, gesture) {
        const { clips, selected, range } = this.doc;
        if (this.clip(selected)) {
            this.commit({ clips: clips.map((c) => (c.id === selected ? { ...c, ...times } : c)) }, gesture);
        } else if (range) {
            this.commit({ range: { ...range, ...times } }, gesture);
        }
    }
    // Moves one edge, stopping before it crosses the other.
    trim(edge, time, gesture) {
        const a = this.active();
        if (!a) return;
        const t = Math.round(time);
        const next =
            edge === "in" ? clamp(t, 0, a.out - MIN_LENGTH) : clamp(t, a.in + MIN_LENGTH, this.duration);
        if (next !== a[edge]) this.updateActive({ [edge]: next }, gesture);
    }
    move(start, gesture) {
        const a = this.active();
        if (!a) return;
        const length = a.out - a.in;
        const next = clamp(Math.round(start), 0, this.duration - length);
        if (next !== a.in) this.updateActive({ in: next, out: next + length }, gesture);
    }
    nudge(delta) {
        const a = this.active();
        if (!a) return;
        if (this.edge) this.trim(this.edge, a[this.edge] + delta);
        else this.move(a.in + delta);
    }
    // I and O always work on the range, never on a saved clip.
    mark(edge, time) {
        const t = Math.round(time);
        const range = this.doc.range;
        if (edge === "in") this.setRange(t, range && range.out > t ? range.out : this.duration);
        else this.setRange(range && range.in < t ? range.in : 0, t);
        this.setEdge(edge);
    }

    // ----- clips -----

    makeClip(id, start, end) {
        return { id, name: `${this.slug}_${String(id).padStart(2, "0")}`, in: start, out: end };
    }
    sorted() {
        return [...this.doc.clips].sort((a, b) => a.in - b.in || a.out - b.out || a.id - b.id);
    }
    addClip() {
        const { range, clips, next } = this.doc;
        if (!range) return false;
        const clip = this.makeClip(next, range.in, range.out);
        this.edge = null;
        this.commit({ clips: [...clips, clip], next: next + 1, range: null, selected: clip.id });
        return true;
    }
    rename(id, name) {
        const trimmed = name.trim();
        if (!trimmed || this.clip(id)?.name === trimmed) return;
        this.commit({ clips: this.doc.clips.map((c) => (c.id === id ? { ...c, name: trimmed } : c)) });
    }
    setClipTime(id, edge, time) {
        if (this.doc.selected !== id) this.select(id);
        this.trim(edge, time);
    }
    remove(id) {
        const { clips, selected } = this.doc;
        this.edge = null;
        this.commit({ clips: clips.filter((c) => c.id !== id), selected: selected === id ? null : selected });
    }
    clipAt(time) {
        const inside = (c) => c && time > c.in && time < c.out;
        const selected = this.clip(this.doc.selected);
        return inside(selected) ? selected : this.sorted().filter(inside).pop() || null;
    }
    // Returns false when there is nothing to split at this time.
    split(time) {
        const t = Math.round(time);
        const { clips, next } = this.doc;
        const fits = (r) => t - r.in >= MIN_LENGTH && r.out - t >= MIN_LENGTH;
        this.edge = null;
        if (!clips.length) {
            if (!fits({ in: 0, out: this.duration })) return false;
            const halves = [this.makeClip(next, 0, t), this.makeClip(next + 1, t, this.duration)];
            this.commit({ clips: halves, next: next + 2, range: null, selected: next + 1 });
            return true;
        }
        const target = this.clipAt(t);
        if (!target || !fits(target)) return false;
        this.commit({
            clips: [
                ...clips.map((c) => (c.id === target.id ? { ...c, out: t } : c)),
                this.makeClip(next, t, target.out),
            ],
            next: next + 1,
            range: null,
            selected: next,
        });
        return true;
    }
    setFx(changes, gesture) {
        this.commit({ fx: { ...this.doc.fx, ...changes } }, gesture);
    }

    // ----- snapping -----

    // Closest snap point within `reach` ms, or the time unchanged.
    snap(time, reach, { playhead = null, exclude = [] } = {}) {
        const { clips, range } = this.doc;
        const points = [0, this.duration];
        if (playhead !== null) points.push(playhead);
        if (range && !exclude.includes("range")) points.push(range.in, range.out);
        for (const c of clips) if (!exclude.includes(c.id)) points.push(c.in, c.out);
        let best = time;
        let distance = reach;
        for (const p of points) {
            if (Math.abs(p - time) <= distance) {
                best = p;
                distance = Math.abs(p - time);
            }
        }
        return best;
    }

    // ----- zoom and scroll -----

    minZoom() {
        return Math.min(MAX_ZOOM, this.view.width / this.duration);
    }
    span() {
        return this.view.width / this.view.zoom;
    }
    setView(start, zoom) {
        const z = clamp(zoom, this.minZoom(), MAX_ZOOM);
        const span = this.view.width / z;
        this.view = { ...this.view, zoom: z, start: clamp(start, 0, Math.max(0, this.duration - span)) };
        this.notify();
    }
    resize(width) {
        const wasFit = !this.view.zoom || this.view.zoom <= this.minZoom() * 1.0001;
        this.view = { ...this.view, width };
        this.setView(this.view.start, wasFit ? 0 : this.view.zoom);
    }
    // Keeps the time under pixel x in place.
    zoomAt(x, factor) {
        const { start, zoom } = this.view;
        const next = clamp(zoom * factor, this.minZoom(), MAX_ZOOM);
        this.setView(start + x / zoom - x / next, next);
    }
    // Keeps the playhead in place if it is visible, otherwise the centre.
    zoomBy(factor, playhead) {
        const x = (playhead - this.view.start) * this.view.zoom;
        this.zoomAt(x >= 0 && x <= this.view.width ? x : this.view.width / 2, factor);
    }
    pan(ms) {
        this.setView(this.view.start + ms, this.view.zoom);
    }
    toggleFit() {
        const isFit = this.view.zoom <= this.minZoom() * 1.0001;
        if (isFit && this.previousView) {
            this.setView(this.previousView.start, this.previousView.zoom);
        } else if (!isFit) {
            this.previousView = this.view;
            this.setView(0, 0);
        }
    }
    zoomTo({ in: start, out: end }) {
        const zoom = Math.min(MAX_ZOOM, (this.view.width * 0.8) / (end - start));
        this.setView((start + end) / 2 - this.view.width / zoom / 2, zoom);
    }
    reveal(time) {
        const { start } = this.view;
        if (time < start || time > start + this.span()) this.setView(time - this.span() / 2, this.view.zoom);
    }
}
