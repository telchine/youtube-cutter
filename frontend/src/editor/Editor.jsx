import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
    faBackwardStep, faDownload, faMinus, faPause, faPlay, faPlus, faRepeat, faRotateLeft, faRotateRight, faScissors, faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { exportClips, sourceUrl } from "../api";
import Effects from "./Effects";
import { NameField, TimeField } from "./Fields";
import { Player } from "./player";
import { SHORTCUTS } from "./shortcuts";
import { isFxActive, MAX_ZOOM, Store } from "./store";
import Timeline from "./Timeline";
import { formatTime } from "./time";

const read = (key) => {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch {
        return null;
    }
};
const write = (key, value) => {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Storage full or blocked: editing still works, it just isn't remembered.
    }
};

function Button({ icon, label, children, active, className = "", ...props }) {
    return (
        <button
            title={label}
            aria-label={children ? undefined : label}
            aria-pressed={active}
            className={`flex h-9 items-center justify-center gap-2 whitespace-nowrap border border-black px-3 disabled:opacity-40 ${
                active ? "bg-black text-white" : "bg-white enabled:hover:bg-neutral-200"
            } ${className}`}
            {...props}
        >
            {icon && <FontAwesomeIcon icon={icon} className="h-3.5" />}
            {children}
        </button>
    );
}

function ShortcutSheet({ onClose }) {
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={onClose}>
            <div
                role="dialog"
                aria-label="Keyboard shortcuts"
                className="max-h-full overflow-auto border border-black bg-white p-6"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="mb-4 flex items-center justify-between">
                    <h2 className="text-3xl">Shortcuts</h2>
                    <Button icon={faXmark} label="Close" onClick={onClose} />
                </div>
                <div className="grid gap-x-10 gap-y-6 lg:grid-cols-3">
                    {SHORTCUTS.map(([title, rows]) => (
                        <div key={title}>
                            <h3 className="mb-1 border-b border-black text-xl">{title}</h3>
                            {rows.map(([keys, action]) => (
                                <div key={keys} className="flex justify-between gap-5 py-0.5">
                                    <span className="whitespace-nowrap">{keys}</span>
                                    <span className="text-right text-neutral-600">{action}</span>
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}

export default function Editor({ video, peaks, onExit }) {
    const { id, title, slug, durationMs } = video;
    const store = useMemo(
        () =>
            new Store({
                duration: durationMs,
                slug,
                saved: read(`clips:${id}`),
                onSave: (doc) => write(`clips:${id}`, doc),
            }),
        [id, slug, durationMs]
    );
    useSyncExternalStore(store.subscribe, store.getVersion);
    const [player, setPlayer] = useState(null);
    const [, refresh] = useState(0);
    const [loop, setLoop] = useState(false);
    const [snap, setSnap] = useState(true);
    const [format, setFormat] = useState(() => (read("format") === "mp3" ? "mp3" : "wav"));
    const [showFx, setShowFx] = useState(false);
    const [showHelp, setShowHelp] = useState(false);
    const [renaming, setRenaming] = useState(null);
    const [hint, setHint] = useState("");
    const [error, setError] = useState(null); // { message, retry }
    const [exporting, setExporting] = useState(null); // "all" | "range" | clip id
    const [exported, setExported] = useState({}); // clip id -> what was exported
    const snapRef = useRef(snap);
    const timeRef = useRef(null);
    const actionsRef = useRef(null);
    snapRef.current = snap;

    useEffect(() => {
        const p = new Player(sourceUrl(id), durationMs);
        p.onChange = () => refresh((n) => n + 1);
        p.onError = (message) => setError({ message });
        setPlayer(p);
        return () => p.destroy();
    }, [id, durationMs]);

    const { doc, view } = store;
    const clips = store.sorted();
    const active = store.active();
    const selectedClip = store.clip(doc.selected);

    useEffect(() => player?.setFx(doc.fx), [player, doc.fx]);
    useEffect(() => {
        if (player) player.loop = loop;
    }, [player, loop]);
    useEffect(() => {
        if (!hint) return;
        const timer = setTimeout(() => setHint(""), 2500);
        return () => clearTimeout(timer);
    }, [hint]);

    const onTime = useCallback((ms) => {
        if (timeRef.current) timeRef.current.textContent = formatTime(ms);
    }, []);

    const signature = (c) => JSON.stringify([c.name, c.in, c.out, doc.fx, format]);

    async function runExport(key, items) {
        if (exporting !== null) return;
        setExporting(key);
        setError(null);
        const done = Object.fromEntries(items.filter((c) => c.id).map((c) => [c.id, signature(c)]));
        try {
            await exportClips({
                id,
                format,
                fx: doc.fx,
                zipName: `${slug}_clips`,
                clips: items.map((c) => ({ name: c.name, in: c.in, out: c.out })),
            });
            setExported((previous) => ({ ...previous, ...done }));
        } catch (e) {
            setError({ message: e.message, retry: () => actionsRef.current.retryExport(key) });
        } finally {
            setExporting(null);
        }
    }

    const actions = {
        toggle: () => player.toggle(),
        // Plays the clip or range, following edits made while it plays.
        playActive: () => {
            const clipId = store.doc.selected;
            if (!store.active()) player.play();
            else player.playBounds(() => (clipId === null ? store.doc.range : store.clip(clipId)));
        },
        playClip: (clipId) => {
            store.select(clipId);
            store.reveal(store.clip(clipId).in);
            player.playBounds(() => store.clip(clipId));
        },
        seek: (ms) => {
            player.seek(ms);
            store.reveal(player.time);
        },
        jumpEdge: (direction) => {
            const now = Math.round(player.time);
            const edges = [0, durationMs, ...[...store.doc.clips, store.doc.range].filter(Boolean).flatMap((c) => [c.in, c.out])];
            const next = edges.filter((t) => (direction > 0 ? t > now : t < now)).sort((a, b) => (a - b) * direction)[0];
            if (next !== undefined) actions.seek(next);
        },
        goTo: (edge) => store.active() && actions.seek(store.active()[edge]),
        add: () => store.addClip() || setHint(selectedClip ? "This clip is already saved" : "Select a range first"),
        split: () => store.split(player.time) || setHint("No clip under playhead"),
        pickClip: () => {
            const clip = store.clipAt(player.time);
            if (clip) store.select(clip.id);
            else setHint("No clip under playhead");
        },
        remove: () => (selectedClip ? store.remove(selectedClip.id) : store.deselect()),
        zoom: (factor) => store.zoomBy(factor, player.time),
        zoomToActive: () => (store.active() ? store.zoomTo(store.active()) : setHint("Nothing selected")),
        exportRange: () => runExport("range", [{ ...store.doc.range, name: slug }]),
        exportClip: (clipId) => runExport(clipId, [store.clip(clipId)]),
        exportActive: () => {
            if (selectedClip) actions.exportClip(selectedClip.id);
            else if (store.doc.range) actions.exportRange();
            else setHint("Nothing selected");
        },
        exportAll: () => {
            if (clips.length) runExport("all", clips);
            else if (store.doc.range) actions.exportRange();
            else setHint("Nothing to export yet");
        },
        retryExport: (key) => {
            if (key === "all" || key === "range") actions.exportAll();
            else if (store.clip(key)) actions.exportClip(key);
        },
    };
    actionsRef.current = actions;

    function onKey(e) {
        const { target } = e;
        if (target.matches("input:not([type=range]):not([type=checkbox]), textarea")) return;
        const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const mod = e.metaKey || e.ctrlKey;
        if (showHelp) {
            if (key === "Escape" || key === "?") setShowHelp(false);
            return;
        }
        // A control reached with Tab keeps its own keys.
        if (target.matches("button:focus-visible, input:focus-visible") && ["Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;

        let action;
        if (mod) {
            action = {
                z: () => (e.shiftKey ? store.redo() : store.undo()),
                b: actions.split,
                e: () => (e.shiftKey ? actions.exportAll() : actions.exportActive()),
                "+": () => actions.zoom(1.5),
                "=": () => actions.zoom(1.5),
                "-": () => actions.zoom(1 / 1.5),
                _: () => actions.zoom(1 / 1.5),
            }[key];
        } else if (e.altKey) {
            return;
        } else if (e.code === "Comma" || e.code === "Period") {
            action = () => store.nudge((e.code === "Comma" ? -1 : 1) * (e.shiftKey ? 100 : 10));
        } else {
            const step = e.shiftKey ? 1000 : 10;
            action = {
                " ": actions.toggle,
                Enter: actions.playActive,
                "/": actions.playActive,
                j: () => player.shuttleTo(-1),
                k: () => player.stop(),
                l: () => player.shuttleTo(1),
                r: () => setLoop(!loop),
                i: () => (e.shiftKey ? actions.goTo("in") : store.mark("in", player.time)),
                o: () => (e.shiftKey ? actions.goTo("out") : store.mark("out", player.time)),
                x: actions.pickClip,
                e: actions.add,
                b: actions.split,
                ArrowLeft: () => actions.seek(player.time - step),
                ArrowRight: () => actions.seek(player.time + step),
                ArrowUp: () => actions.jumpEdge(-1),
                ArrowDown: () => actions.jumpEdge(1),
                Home: () => actions.seek(0),
                End: () => actions.seek(durationMs),
                z: () => (e.shiftKey ? store.toggleFit() : actions.zoomToActive()),
                n: () => setSnap(!snap),
                Delete: actions.remove,
                Backspace: actions.remove,
                Escape: () => store.deselect(),
                "?": () => setShowHelp(true),
            }[key];
        }
        if (!action) return;
        e.preventDefault();
        const repeats = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "+", "=", "-", "_", ",", ".", ";", ":", "<", ">", "z"];
        if (!e.repeat || repeats.includes(key)) action();
    }
    const onKeyRef = useRef(onKey);
    onKeyRef.current = onKey;
    useEffect(() => {
        if (!player) return;
        const handler = (e) => onKeyRef.current(e);
        // After a mouse click, give the keyboard back to the editor.
        const release = (e) => e.detail > 0 && e.target.closest("button, input[type=checkbox]")?.blur();
        window.addEventListener("keydown", handler);
        window.addEventListener("click", release);
        return () => {
            window.removeEventListener("keydown", handler);
            window.removeEventListener("click", release);
        };
    }, [player]);

    if (!player) return null;

    const minZoom = store.minZoom() || 1e-6;
    const zoomRange = Math.log(MAX_ZOOM / minZoom) || 1;
    const playing = player.direction !== 0;
    const setActiveTime = (edge) => (ms) => store.trim(edge, ms);

    return (
        <div className="flex h-screen min-h-[640px] flex-col bg-white text-lg leading-none text-black">
            <header className="flex h-14 shrink-0 items-center gap-4 px-4">
                <button onClick={onExit} className="text-3xl" title="Back to the start page">
                    wav.ninja
                </button>
                <h1 className="min-w-0 flex-1 truncate text-xl" title={title}>
                    {title}
                </h1>
                <span className="text-neutral-600">{formatTime(durationMs)}</span>
                <Button onClick={onExit}>New link</Button>
                <Button onClick={() => setShowHelp(true)} label="Keyboard shortcuts (?)">Shortcuts ?</Button>
            </header>

            {error && (
                <div role="alert" className="flex shrink-0 items-center gap-4 border-t border-red-600 bg-red-50 px-4 py-2 text-red-700">
                    <span className="min-w-0 flex-1 break-words leading-tight">{error.message}</span>
                    {error.retry && <Button onClick={error.retry}>Retry</Button>}
                    <Button icon={faXmark} label="Dismiss" onClick={() => setError(null)} />
                </div>
            )}

            <Timeline store={store} player={player} peaks={peaks} snapRef={snapRef} onTime={onTime} />

            <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
                <div className="flex items-center gap-2">
                    <Button icon={faBackwardStep} label="Go to start (Home)" onClick={() => actions.seek(0)} />
                    <Button icon={playing ? faPause : faPlay} label="Play / pause (Space)" className="w-14" active={playing} onClick={actions.toggle} />
                    <Button label="Play selection from its start (Enter)" disabled={!active} onClick={actions.playActive}>
                        Play selection
                    </Button>
                    <Button icon={faRepeat} label="Loop selection (R)" active={loop} onClick={() => setLoop(!loop)} />
                </div>
                <div className="flex items-baseline gap-2">
                    <span ref={timeRef} className="min-w-[8.5rem] text-4xl tabular-nums" aria-label="Playhead">
                        {formatTime(player.time)}
                    </span>
                    {player.shuttle > 1 && <span className="text-red-600">{player.shuttle}x</span>}
                </div>
                <div className="flex items-center gap-2">
                    <Button icon={faRotateLeft} label="Undo (⌘Z)" disabled={!store.past.length} onClick={() => store.undo()} />
                    <Button icon={faRotateRight} label="Redo (⇧⌘Z)" disabled={!store.future.length} onClick={() => store.redo()} />
                </div>
                <div className="ml-auto flex items-center gap-2">
                    <Button icon={faMinus} label="Zoom out (⌘−)" onClick={() => actions.zoom(1 / 1.5)} />
                    <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.001"
                        aria-label="Zoom"
                        value={Math.log((view.zoom || minZoom) / minZoom) / zoomRange}
                        onChange={(e) => actions.zoom((minZoom * Math.exp(e.target.value * zoomRange)) / view.zoom)}
                        onPointerUp={(e) => e.target.blur()}
                        className="w-36 accent-black"
                    />
                    <Button icon={faPlus} label="Zoom in (⌘+)" onClick={() => actions.zoom(1.5)} />
                    <Button label="Fit whole file (Shift Z)" onClick={() => store.toggleFit()}>Fit</Button>
                    <Button label="Snap to edges and playhead (N)" active={snap} onClick={() => setSnap(!snap)}>Snap</Button>
                </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-black px-4 py-3">
                <span className="w-24 truncate text-neutral-600">{selectedClip ? `Clip ${clips.indexOf(selectedClip) + 1}` : "Selection"}</span>
                <label className="flex items-center gap-2">
                    In <TimeField label="In" value={active?.in ?? null} onCommit={setActiveTime("in")} className="h-9 w-32" />
                </label>
                <label className="flex items-center gap-2">
                    Out <TimeField label="Out" value={active?.out ?? null} onCommit={setActiveTime("out")} className="h-9 w-32" />
                </label>
                <span className="w-36 tabular-nums">Length {active ? formatTime(active.out - active.in) : "-"}</span>
                <Button icon={faPlus} label="Save the selection as a clip (E)" disabled={!doc.range} onClick={actions.add}>
                    Add clip
                </Button>
                <Button icon={faScissors} label="Split at the playhead (B)" onClick={actions.split}>Split</Button>
                <span role="status" className="text-red-600">{hint}</span>
            </div>

            <div className="flex h-[32%] min-h-[190px] shrink-0 border-t border-black">
                <section className="flex min-w-0 flex-1 flex-col" aria-label="Clips">
                    <div className="min-h-0 flex-1 overflow-y-auto">
                        {!clips.length && (
                            <p className="px-4 py-6 leading-snug text-neutral-600">
                                No clips yet. Drag on the waveform, or press I and O, then press E to save a clip.
                                <br />
                                Or press B to split the audio at the playhead.
                            </p>
                        )}
                        {clips.map((c, i) => (
                            <div
                                key={c.id}
                                onClick={(e) => {
                                    if (e.target.closest("button, input") || c.id === doc.selected) return;
                                    store.select(c.id);
                                    store.reveal(c.in);
                                }}
                                className={`flex items-center gap-2 border-b border-neutral-300 px-4 py-1.5 ${
                                    c.id === doc.selected ? "bg-red-600 text-white" : "hover:bg-neutral-100"
                                }`}
                            >
                                <span className="w-6 tabular-nums">{i + 1}</span>
                                <Button icon={faPlay} label={`Play ${c.name}`} className="!h-7 text-black" onClick={() => actions.playClip(c.id)} />
                                <div className="min-w-[8rem] flex-1" onDoubleClick={() => setRenaming(c.id)}>
                                    <NameField value={c.name} startEditing={renaming === c.id} onCommit={(name) => { setRenaming(null); store.rename(c.id, name); }} />
                                </div>
                                {exported[c.id] === signature(c) && <span className="text-base">Exported</span>}
                                <TimeField label={`In of ${c.name}`} value={c.in} onCommit={(ms) => store.setClipTime(c.id, "in", ms)} className="h-7 w-28 text-black" />
                                <TimeField label={`Out of ${c.name}`} value={c.out} onCommit={(ms) => store.setClipTime(c.id, "out", ms)} className="h-7 w-28 text-black" />
                                <span className="w-20 text-right tabular-nums">{formatTime(c.out - c.in)}</span>
                                <Button icon={faDownload} label={`Export ${c.name}`} className="!h-7 text-black" disabled={exporting !== null} onClick={() => actions.exportClip(c.id)}>
                                    {exporting === c.id ? "..." : null}
                                </Button>
                                <Button icon={faXmark} label={`Delete ${c.name}`} className="!h-7 text-black" onClick={() => store.remove(c.id)} />
                            </div>
                        ))}
                    </div>
                    <div className="flex items-center gap-3 border-t border-black px-4 py-3">
                        <div className="flex">
                            {["wav", "mp3"].map((f) => (
                                <Button key={f} active={format === f} onClick={() => { setFormat(f); write("format", f); }}>
                                    {f.toUpperCase()}
                                </Button>
                            ))}
                        </div>
                        {isFxActive(doc.fx) && <span className="text-red-600">Effects on</span>}
                        <Button
                            icon={faDownload}
                            label={clips.length ? "Export all clips (⇧⌘E)" : "Export the selection (⌘E)"}
                            className="ml-auto !bg-black !px-6 text-white enabled:hover:!bg-neutral-700"
                            disabled={exporting !== null || (!clips.length && !doc.range)}
                            onClick={actions.exportAll}
                        >
                            {exporting !== null ? "Exporting..." : clips.length ? `Export all (${clips.length})` : "Export selection"}
                        </Button>
                    </div>
                </section>
                <aside className={`flex shrink-0 flex-col overflow-y-auto border-l border-black ${showFx ? "w-[26rem]" : "w-36"}`}>
                    <button className="flex shrink-0 justify-between border-b border-black px-3 py-3 hover:bg-neutral-100" aria-expanded={showFx} onClick={() => setShowFx(!showFx)}>
                        <span className={isFxActive(doc.fx) ? "text-red-600" : ""}>Effects</span>
                        <span>{showFx ? "Hide" : "Show"}</span>
                    </button>
                    {showFx && <Effects store={store} />}
                </aside>
            </div>
            {showHelp && <ShortcutSheet onClose={() => setShowHelp(false)} />}
        </div>
    );
}
