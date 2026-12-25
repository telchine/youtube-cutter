import assert from "node:assert/strict";
import test from "node:test";
import { Store } from "./store.js";
import { formatTime, parseTime } from "./time.js";

const make = (saved) => {
    const store = new Store({ duration: 900000, slug: "song", saved });
    store.resize(1000);
    return store;
};
const times = (store) => store.sorted().map((c) => [c.in, c.out]);

test("time parsing and formatting", () => {
    assert.equal(parseTime("83.5"), 83500);
    assert.equal(parseTime("1:23.5"), 83500);
    assert.equal(parseTime("1:23,5"), 83500);
    assert.equal(parseTime("1:02:03.250"), 3723250);
    for (const bad of ["", "abc", "1:75", "1:70:00", "-1", "1::2"]) assert.equal(parseTime(bad), null, bad);
    assert.equal(formatTime(390412), "6:30.412");
    assert.equal(formatTime(3723250), "1:02:03.250");
    assert.equal(formatTime(59999, 1), "1:00.0");
});

test("three splits give four clips without gaps, three undos remove them", () => {
    const s = make();
    for (const t of [600000, 300000, 700000]) assert.equal(s.split(t), true);
    assert.deepEqual(times(s), [[0, 300000], [300000, 600000], [600000, 700000], [700000, 900000]]);
    for (let i = 0; i < 3; i++) s.undo();
    assert.deepEqual(times(s), []);
    for (let i = 0; i < 3; i++) s.redo();
    assert.equal(s.doc.clips.length, 4);
    assert.equal(new Set(s.doc.clips.map((c) => c.name)).size, 4);
});

test("splitting on an edge or outside every clip does nothing", () => {
    const s = make();
    s.setRange(1000, 5000);
    s.addClip();
    const before = s.doc;
    assert.equal(s.split(1005), false);
    assert.equal(s.split(8000), false);
    assert.equal(s.doc, before);
});

test("a drag is one undo step and can be cancelled", () => {
    const s = make();
    s.setRange(1000, 5000);
    for (const t of [1100, 1200, 1300]) s.trim("in", t, "drag1");
    s.endGesture();
    assert.equal(s.doc.range.in, 1300);
    s.undo();
    assert.equal(s.doc.range.in, 1000);
    s.trim("out", 9000, "drag2");
    s.cancelGesture("drag2");
    assert.equal(s.doc.range.out, 5000);
});

test("edges cannot cross and moves stay inside the file", () => {
    const s = make();
    s.setRange(1000, 5000);
    s.trim("in", 9999);
    assert.deepEqual(s.doc.range, { in: 4990, out: 5000 });
    s.move(-50);
    assert.deepEqual(s.doc.range, { in: 0, out: 10 });
    s.move(1e9);
    assert.deepEqual(s.doc.range, { in: 899990, out: 900000 });
});

test("I and O start a new range instead of changing the selected clip", () => {
    const s = make();
    s.setRange(1000, 5000);
    s.addClip();
    s.mark("in", 2000);
    s.mark("out", 3000);
    assert.deepEqual(s.doc.range, { in: 2000, out: 3000 });
    assert.deepEqual(times(s), [[1000, 5000]]);
    assert.equal(s.doc.selected, null);
});

test("zooming keeps the time under the pointer still", () => {
    const s = make();
    s.zoomAt(400, 50);
    const at = () => s.view.start + 700 / s.view.zoom;
    const before = at();
    for (let i = 0; i < 40; i++) s.zoomAt(700, 1.1);
    assert.ok(Math.abs(at() - before) * s.view.zoom < 1);
    assert.equal(s.view.zoom, 1);
});

test("saved work is restored and broken entries are dropped", () => {
    const s = make({ clips: [{ id: 4, name: "a", in: 5, out: 500 }, { id: 5, name: "b", in: 5, out: 1e9 }], next: 1 });
    assert.equal(s.doc.clips.length, 1);
    assert.equal(s.doc.next, 5);
});
