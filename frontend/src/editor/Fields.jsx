import { useEffect, useRef, useState } from "react";
import { formatTime, parseTime } from "./time";

// Enter or blur commits, Escape reverts, invalid input changes nothing.
function useDraft(value, commit) {
    const [draft, setDraft] = useState(null);
    const skipBlur = useRef(false);
    return {
        draft,
        setDraft,
        props: {
            value: draft ?? value,
            onFocus: (e) => {
                skipBlur.current = false;
                e.target.select();
            },
            onChange: (e) => setDraft(e.target.value),
            onBlur: () => {
                if (!skipBlur.current && draft !== null) commit(draft);
                setDraft(null);
            },
            onKeyDown: (e) => {
                if (e.key === "Enter") e.target.blur();
                if (e.key === "Escape") {
                    skipBlur.current = true;
                    e.target.blur();
                }
            },
        },
    };
}

export function TimeField({ label, value, onCommit, className = "" }) {
    const { draft, props } = useDraft(value === null ? "" : formatTime(value), (text) => {
        const ms = parseTime(text);
        if (ms !== null) onCommit(ms);
    });
    const invalid = draft !== null && parseTime(draft) === null;
    return (
        <input
            {...props}
            type="text"
            aria-label={label}
            aria-invalid={invalid}
            disabled={value === null}
            placeholder="-:--.---"
            className={`border bg-white px-2 text-center tabular-nums outline-none focus:ring-1 focus:ring-black disabled:text-neutral-400 ${
                invalid ? "border-red-600 text-red-600" : "border-black"
            } ${className}`}
        />
    );
}

export function NameField({ value, onCommit, startEditing }) {
    const { props } = useDraft(value, onCommit);
    const ref = useRef(null);
    useEffect(() => {
        if (startEditing) ref.current.focus();
    }, [startEditing]);
    return (
        <input
            {...props}
            ref={ref}
            type="text"
            aria-label="Clip name"
            spellCheck={false}
            className="w-full min-w-0 truncate border border-transparent bg-transparent px-1 outline-none hover:border-neutral-400 focus:border-black focus:bg-white focus:text-black"
        />
    );
}
