// All editor times are whole milliseconds in the original audio.

export function formatTime(ms, decimals = 3) {
    const unit = 10 ** (3 - decimals);
    const total = Math.round(ms / unit) * unit;
    const h = Math.floor(total / 3600000);
    const m = Math.floor(total / 60000) % 60;
    const s = Math.floor(total / 1000) % 60;
    const pad = (n, len = 2) => String(n).padStart(len, "0");
    const head = h ? `${h}:${pad(m)}` : `${m}`;
    const tail = decimals ? `.${pad(total % 1000, 3).slice(0, decimals)}` : "";
    return `${head}:${pad(s)}${tail}`;
}

// Accepts "83.5", "1:23.5" and "1:02:03.250". Returns null when invalid.
export function parseTime(text) {
    const match = text
        .trim()
        .replace(",", ".")
        .match(/^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d*)?|\.\d+)$/);
    if (!match) return null;
    const [, h, m, s] = match;
    if (m !== undefined && Number(s) >= 60) return null;
    if (h !== undefined && Number(m) >= 60) return null;
    return Math.round((Number(h || 0) * 3600 + Number(m || 0) * 60 + Number(s)) * 1000);
}
