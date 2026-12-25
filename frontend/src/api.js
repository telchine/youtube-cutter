// Talks to local_app.py, which also serves this page.
async function request(url, body) {
    let response;
    try {
        response = await fetch(
            url,
            body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        );
    } catch {
        throw new Error("Can't reach the local server. Start it again with: bash local_deploy.sh");
    }
    if (response.ok) return response;
    const { error } = await response.json().catch(() => ({}));
    throw new Error(error || `The local server had a problem (${response.status})`);
}

export function parseVideoId(text) {
    const link = text.trim();
    const match =
        link.match(/^([\w-]{11})$/) ||
        link.match(/(?:youtube(?:-nocookie)?\.com|youtu\.be)\/(?:.*[?&]v=|shorts\/|live\/|embed\/|v\/)?([\w-]{11})(?![\w-])/);
    return match ? match[1] : null;
}

// Loads a video, reporting { stage, percent } while it downloads.
export async function loadVideo(id, onProgress) {
    const timer = setInterval(async () => {
        const progress = await request(`/api/progress/${id}`).then((r) => r.json(), () => null);
        if (progress?.stage) onProgress(progress);
    }, 400);
    try {
        return await (await request("/api/load", { id })).json();
    } finally {
        clearInterval(timer);
    }
}

export const cancelLoad = (id) => request("/api/cancel", { id }).catch(() => {});
export const sourceUrl = (id) => `/api/source/${id}.wav`;
export const fetchPeaks = async (id) =>
    new Int16Array(await (await request(`/api/source/${id}.peaks`)).arrayBuffer());

// Cuts the clips and downloads the result: one file, or a zip for several.
export async function exportClips(options) {
    const { url, name } = await (await request("/api/export", options)).json();
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
}
