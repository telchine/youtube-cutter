import { DEFAULT_FX, FREQ_MAX, isFxActive } from "./store";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
// Slider positions 0..100 map to 20 Hz..20 kHz, evenly by ear.
const toHz = (v) => Math.round(20 * 1000 ** (v / 100));
const toSlider = (hz) => (hz <= 20 ? 0 : (100 * Math.log(hz / 20)) / Math.log(1000));
const showHz = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${hz} Hz`);

function Cutoff({ label, value, off, onChange, onDone }) {
    return (
        <label className="flex items-center gap-3">
            <span className="w-20">{label}</span>
            <input
                type="range"
                min="0"
                max="100"
                step="0.5"
                value={toSlider(value)}
                onChange={(e) => onChange(toHz(Number(e.target.value)))}
                onPointerUp={(e) => {
                    e.target.blur();
                    onDone();
                }}
                className="min-w-0 flex-1 accent-black"
            />
            <span className="w-20 text-right">{off ? "off" : showHz(value)}</span>
        </label>
    );
}

export default function Effects({ store }) {
    const { fx } = store.doc;
    const done = () => store.endGesture();
    return (
        <div className="space-y-3 p-3">
            <div className="flex items-center gap-3">
                <span className="w-20">Speed</span>
                <div className="flex flex-1 border border-black">
                    {SPEEDS.map((speed) => (
                        <button
                            key={speed}
                            aria-pressed={fx.speed === speed}
                            onClick={() => store.setFx({ speed })}
                            className={`flex-1 ${fx.speed === speed ? "bg-black text-white" : "hover:bg-neutral-200"}`}
                        >
                            {speed}x
                        </button>
                    ))}
                </div>
            </div>
            <Cutoff
                label="Low cut"
                value={fx.lowCut}
                off={fx.lowCut === 0}
                onChange={(hz) => store.setFx({ lowCut: hz <= 20 ? 0 : Math.min(hz, fx.highCut) }, "lowCut")}
                onDone={done}
            />
            <Cutoff
                label="High cut"
                value={fx.highCut}
                off={fx.highCut === FREQ_MAX}
                onChange={(hz) => store.setFx({ highCut: Math.max(hz, fx.lowCut, 20) }, "highCut")}
                onDone={done}
            />
            <label className="flex items-center gap-3">
                <span className="w-20">Reverse</span>
                <input
                    type="checkbox"
                    checked={fx.reverse}
                    onChange={(e) => store.setFx({ reverse: e.target.checked })}
                    className="h-4 w-4 accent-black"
                />
                <span className="text-neutral-600">heard in the exported file only</span>
            </label>
            <div className="flex justify-between text-neutral-600">
                <span>Applies to every export</span>
                {isFxActive(fx) && (
                    <button className="text-black underline" onClick={() => store.setFx(DEFAULT_FX)}>
                        Reset
                    </button>
                )}
            </div>
        </div>
    );
}
