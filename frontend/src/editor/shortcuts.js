// Shown in the shortcut sheet. The keys are handled in Editor.jsx.
export const SHORTCUTS = [
    ["Playback", [
        ["Space", "Play / pause"],
        ["Enter or /", "Play selection from its start"],
        ["J  K  L", "Rewind, stop, forward (again: 2x, 4x)"],
        ["R", "Loop selection"],
        ["← →", "Move playhead 10 ms (Shift: 1 s)"],
        ["↑ ↓", "Previous / next clip edge"],
        ["Fn ← →", "Start / end of file"],
    ]],
    ["Select and cut", [
        ["I  O", "Set In / Out at playhead"],
        ["Shift I  O", "Go to In / Out"],
        ["X", "Select the clip under the playhead"],
        ["E", "Save selection as a clip"],
        ["B or ⌘B", "Split at playhead"],
        [",  .", "Nudge edge or clip 10 ms (Shift: 100 ms)"],
        ["Delete", "Delete clip or clear selection"],
        ["Esc", "Cancel drag, deselect"],
        ["⌘Z  ⇧⌘Z", "Undo / redo"],
    ]],
    ["View and export", [
        ["⌘+  ⌘−", "Zoom in / out"],
        ["Pinch or ⌘ scroll", "Zoom at pointer"],
        ["Shift Z", "Fit whole file, and back"],
        ["Z", "Zoom to selection"],
        ["N", "Snapping (hold ⌥ to pause it)"],
        ["⌘E", "Export selection"],
        ["⇧⌘E", "Export all clips"],
        ["?", "This list"],
    ]],
];
