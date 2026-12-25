// Min/max peaks with pre-reduced levels, so drawing is fast at any zoom.
const STEP = 8;

export class Peaks {
    constructor(data, perMs) {
        this.levels = [{ data, perMs }];
        let last = this.levels[0];
        while (last.data.length > 4096) {
            const count = Math.ceil(last.data.length / 2 / STEP);
            const next = new Int16Array(count * 2);
            for (let i = 0; i < count; i++) {
                const [min, max] = range(last.data, i * STEP, (i + 1) * STEP);
                next[i * 2] = min;
                next[i * 2 + 1] = max;
            }
            last = { data: next, perMs: last.perMs / STEP };
            this.levels.push(last);
        }
        const [min, max] = range(last.data, 0, last.data.length / 2);
        this.loudest = Math.max(1, -min, max); // quiet files still fill the height
    }

    // Draws `width` pixels starting at `start` ms, centred on `middle`.
    draw(ctx, { start, zoom, x = 0, width, middle, height }) {
        const level = this.levels.findLast((l) => l.perMs / zoom >= 1) || this.levels[0];
        const { data, perMs } = level;
        const perPixel = perMs / zoom;
        const count = data.length / 2;
        const first = Math.round(start * zoom); // whole pixels, so panning doesn't shimmer
        const scale = height / 2 / this.loudest;
        ctx.beginPath();
        for (let px = 0; px < width; px++) {
            const from = Math.floor((first + px) * perPixel);
            if (from >= count) break;
            const [min, max] = range(data, from, Math.max(from + 1, Math.floor((first + px + 1) * perPixel)));
            const top = middle - max * scale;
            ctx.rect(x + px, top, 1, Math.max(1, (max - min) * scale));
        }
        ctx.fill();
    }
}

function range(data, from, to) {
    let min = 32767;
    let max = -32768;
    const end = Math.min(to * 2, data.length);
    for (let i = from * 2; i < end; i += 2) {
        if (data[i] < min) min = data[i];
        if (data[i + 1] > max) max = data[i + 1];
    }
    return [min, max];
}
