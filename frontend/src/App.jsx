import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDownload } from "@fortawesome/free-solid-svg-icons";
import { cancelLoad, exportClips, fetchPeaks, loadVideo, parseVideoId } from "./api";
import ninja from "./assets/wavninja-nobg.png";
import DisclaimerDialog from "./components/DisclaimerDialog";
import Editor from "./editor/Editor";
import { Peaks } from "./editor/waveform";

// The open video lives in the address (#id), so reload and Back work.
const idFromHash = () => parseVideoId(window.location.hash.slice(1));

export default function App() {
    const [videoId, setVideoId] = useState(idFromHash);
    const [link, setLink] = useState("");
    const [loaded, setLoaded] = useState(null); // { video, peaks }
    const [progress, setProgress] = useState(null);
    const [error, setError] = useState("");
    const [showDisclaimer, setShowDisclaimer] = useState(false);
    const downloading = useRef(null);
    const pastedId = parseVideoId(link);

    useEffect(() => {
        const onHash = () => setVideoId(idFromHash());
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);

    useEffect(() => {
        setLoaded(null);
        if (!videoId) return;
        let current = true;
        setError("");
        setProgress({ stage: "Finding video" });
        (async () => {
            try {
                const video = await loadVideo(videoId, (p) => current && setProgress(p));
                const peaks = new Peaks(await fetchPeaks(videoId), video.peaksPerMs);
                if (current) setLoaded({ video, peaks });
            } catch (e) {
                if (!current) return;
                setLink((text) => text || `https://youtu.be/${videoId}`);
                setError(e.message);
                window.location.hash = "";
            } finally {
                if (current) setProgress(null);
            }
        })();
        return () => {
            current = false;
        };
    }, [videoId]);

    function openEditor() {
        if (!pastedId) return setError("That doesn't look like a YouTube link");
        setError("");
        window.location.hash = pastedId;
    }

    async function downloadWhole(format) {
        if (!pastedId) return setError("That doesn't look like a YouTube link");
        const job = { id: pastedId };
        downloading.current = job;
        const isCurrent = () => downloading.current === job;
        setError("");
        setProgress({ stage: "Finding video" });
        try {
            const video = await loadVideo(pastedId, (p) => isCurrent() && setProgress(p));
            if (!isCurrent()) return;
            setProgress({ stage: `Making ${format.toUpperCase()}` });
            const clips = [{ name: video.slug, in: 0, out: video.durationMs }];
            await exportClips({ id: video.id, format, clips });
        } catch (e) {
            if (isCurrent()) setError(e.message);
        } finally {
            if (isCurrent()) {
                downloading.current = null;
                setProgress(null);
            }
        }
    }

    function cancel() {
        cancelLoad(downloading.current?.id || videoId);
        downloading.current = null;
        setProgress(null);
        window.location.hash = "";
    }

    if (loaded && loaded.video.id === videoId) {
        return <Editor key={videoId} {...loaded} onExit={() => (window.location.hash = "")} />;
    }

    return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-white px-6 text-black">
            <h1 className="mb-6 text-8xl">
                wav.ninja
                <img src={ninja} alt="" className="inline h-28 w-28" />
            </h1>
            {progress ? (
                <div className="flex w-full max-w-2xl flex-col items-center gap-5 text-2xl" role="status">
                    <p>
                        {progress.stage}...{progress.percent != null && ` ${progress.percent}%`}
                    </p>
                    <div className="h-4 w-full border border-black p-0.5">
                        <div
                            className={`h-full bg-black ${progress.percent == null ? "w-1/4 animate-pulse" : ""}`}
                            style={progress.percent == null ? undefined : { width: `${progress.percent}%` }}
                        />
                    </div>
                    <button className="border border-black px-5 py-2 hover:bg-neutral-200" onClick={cancel}>
                        Cancel
                    </button>
                </div>
            ) : (
                <form
                    className="flex w-full max-w-2xl flex-col items-center"
                    onSubmit={(e) => {
                        e.preventDefault();
                        openEditor();
                    }}
                >
                    <input
                        type="text"
                        autoFocus
                        value={link}
                        onChange={(e) => {
                            setLink(e.target.value);
                            setError("");
                        }}
                        placeholder="Paste YouTube link here"
                        aria-label="YouTube link"
                        className="h-16 w-full border border-black px-6 text-xl outline-none focus:ring-1 focus:ring-black"
                    />
                    {error && <p role="alert" className="mt-4 max-w-full break-words text-xl text-red-600">{error}</p>}
                    {pastedId && <img src={`https://i.ytimg.com/vi/${pastedId}/mqdefault.jpg`} alt="" className="mt-5 h-36" />}
                    <div className="mt-10 flex items-center gap-6 text-2xl">
                        <button type="submit" className="h-12 bg-black px-6 text-white hover:bg-neutral-700">
                            Open in editor
                        </button>
                        <span>or whole file</span>
                        <div className="flex">
                            {["wav", "mp3"].map((format) => (
                                <button
                                    key={format}
                                    type="button"
                                    className="-ml-px h-12 border border-black px-4 hover:bg-neutral-200"
                                    onClick={() => downloadWhole(format)}
                                >
                                    <FontAwesomeIcon icon={faDownload} size="xs" className="mr-2" />
                                    {format.toUpperCase()}
                                </button>
                            ))}
                        </div>
                    </div>
                </form>
            )}
            <button className="fixed bottom-0 left-0 p-2" onClick={() => setShowDisclaimer(true)}>
                disclaimer
            </button>
            {showDisclaimer && <DisclaimerDialog setShowDisclaimerDialog={setShowDisclaimer} />}
        </main>
    );
}
