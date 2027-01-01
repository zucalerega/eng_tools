import {
    Fragment,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ClipboardEvent,
    type KeyboardEvent,
} from "react";
import { nameTrouble, type Book, type CellData, type SheetData } from "./calc/book";
import { cellAt, columnName, place } from "./calc/formula";
import { Editing, Equation, ReadOnly } from "./fields";

// A sheet: cells of numbers with units, words, and formulas, which can have names, for other sheets, loads, and
// requirements to use; and beside it, the hand calculation it makes: every named formula written out, with the numbers in.

const ROWS = 40; // at least, and always some past the last one used
const COLUMNS = 12;

export function SheetView({
    sheet,
    book,
    onChange,
}: {
    sheet: SheetData;
    book: Book;
    onChange: (sheet: SheetData) => void;
}) {
    const reading = useContext(ReadOnly);
    const [at, setAt] = useState("A1");
    const [typing, setTyping] = useState<string | null>(null); // the cell's text, while it's being typed
    const [problem, setProblem] = useState<string | null>(null);
    const [written, setWritten] = useState(true);
    const grid = useRef<HTMLDivElement>(null);
    const editor = useRef<HTMLInputElement>(null);
    const used = Object.keys(sheet.cells).map(place);
    const rows = Math.max(ROWS, ...used.map((one) => one.row + 11));
    const columns = Math.max(COLUMNS, ...used.map((one) => one.column + 3));
    const data = sheet.cells[at];
    const found = useMemo(() => tryCell(book, sheet, at), [book, sheet, at]);

    const set = (cell: string, change: Partial<CellData>) => {
        const next: CellData = { text: "", ...sheet.cells[cell], ...change };
        for (const key of ["name", "unit", "note", "style"] as const) if (!next[key]) delete next[key];
        const { [cell]: _, ...others } = sheet.cells;
        onChange({ ...sheet, cells: next.text || next.name || next.note ? { ...others, [cell]: next } : others });
    };
    const go = (columnBy: number, rowBy: number) => {
        const from = place(at);
        const [column, row] = [from.column + columnBy, from.row + rowBy];
        setAt(cellAt(Math.min(Math.max(column, 0), columns - 1), Math.min(Math.max(row, 0), rows - 1)));
        setProblem(null);
    };
    const commit = () => {
        if (typing !== null && typing !== (data?.text ?? "")) set(at, { text: typing });
        setTyping(null);
    };
    useEffect(() => {
        grid.current
            ?.querySelector<HTMLElement>(`[data-cell="${at}"]`)
            ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }, [at]);

    const onKey = (event: KeyboardEvent) => {
        if (typing !== null) return;
        const moves: Record<string, [number, number]> = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
            Tab: [event.shiftKey ? -1 : 1, 0],
        };
        if (moves[event.key] && !(event.key === "Tab" && place(at).column === 0 && event.shiftKey)) {
            event.preventDefault();
            go(...moves[event.key]!);
        } else if (reading) {
            return;
        } else if (event.key === "Enter" || event.key === "F2") {
            event.preventDefault();
            setTyping(data?.text ?? "");
        } else if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            set(at, { text: "" });
        } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
            setTyping(event.key);
        }
    };
    const onTyping = (event: KeyboardEvent<HTMLInputElement>) => {
        event.stopPropagation();
        if (event.key === "Escape") {
            setTyping(null);
            grid.current?.focus();
        } else if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            commit();
            if (event.key === "Enter") go(0, event.shiftKey ? -1 : 1);
            else go(event.shiftKey ? -1 : 1, 0);
            grid.current?.focus();
        }
    };
    const onCopy = (event: ClipboardEvent) => {
        if (typing !== null) return;
        event.preventDefault();
        event.clipboardData.setData("text/plain", data?.text ?? "");
    };
    const onPaste = (event: ClipboardEvent) => {
        if (typing !== null || reading) return;
        event.preventDefault();
        // As other spreadsheets copy: a line a row, tabs between cells.
        const lines = event.clipboardData
            .getData("text/plain")
            .replace(/\r?\n$/, "")
            .split(/\r?\n/);
        const from = place(at);
        const cells = { ...sheet.cells };
        lines.forEach((line, row) =>
            line.split("\t").forEach((text, column) => {
                const cell = cellAt(from.column + column, from.row + row);
                if (text.trim()) cells[cell] = { ...cells[cell], text: text.trim() };
            }),
        );
        onChange({ ...sheet, cells });
    };
    const point = (cell: string) => {
        const box = editor.current;
        if (typing?.startsWith("=") && box && cell !== at) {
            // While a formula's typed, a click on a cell puts it in.
            const [start, end] = [box.selectionStart ?? typing.length, box.selectionEnd ?? typing.length];
            setTyping(typing.slice(0, start) + cell + typing.slice(end));
            requestAnimationFrame(() => {
                box.focus();
                box.setSelectionRange(start + cell.length, start + cell.length);
            });
            return;
        }
        commit();
        setProblem(null);
        setAt(cell);
        grid.current?.focus();
    };

    return (
        <div className="yy-sheet">
            <div className="yy-sheet-bar">
                <Editing>
                    <Named
                        key={`${at}:${data?.name}`}
                        label="Name"
                        value={data?.name ?? ""}
                        placeholder={at}
                        onCommit={(name) => {
                            const wrong = name ? nameTrouble(name, book.sheets, { sheet: sheet.id, cell: at }) : null;
                            setProblem(wrong);
                            if (!wrong) set(at, { name });
                        }}
                    />
                    <input
                        ref={editor}
                        className="yy-formula"
                        aria-label={`${at}'s text`}
                        value={typing ?? data?.text ?? ""}
                        placeholder="A number (5 kN), words, or a formula (=F/A)"
                        onChange={(event) => setTyping(event.target.value)}
                        onKeyDown={onTyping}
                        onBlur={commit}
                    />
                    <Named
                        key={`${at}:unit:${data?.unit}`}
                        label="Shown in"
                        value={data?.unit ?? ""}
                        placeholder={found.unit?.symbol || "Unit"}
                        onCommit={(unit) => set(at, { unit })}
                    />
                    <Named
                        key={`${at}:note:${data?.note}`}
                        label="Note"
                        value={data?.note ?? ""}
                        placeholder="Where it's from, or what it is"
                        onCommit={(note) => set(at, { note })}
                    />
                    <select
                        aria-label="Style"
                        value={data?.style ?? ""}
                        onChange={(event) => set(at, { style: (event.target.value || undefined) as CellData["style"] })}
                    >
                        <option value="">Plain</option>
                        <option value="bold">Bold</option>
                        <option value="title">Heading</option>
                    </select>
                </Editing>
                <button
                    type="button"
                    className="button-small"
                    aria-pressed={written}
                    onClick={() => setWritten(!written)}
                >
                    Written out
                </button>
            </div>
            {(problem ?? found.error) && (
                <p className="yy-sheet-problem yy-bad" role="alert">
                    {problem ?? `${at}: ${found.error}`}
                </p>
            )}
            <div className="yy-sheet-body">
                <div
                    className="yy-grid"
                    ref={grid}
                    role="grid"
                    aria-label={sheet.name}
                    tabIndex={0}
                    onKeyDown={onKey}
                    onCopy={onCopy}
                    onPaste={onPaste}
                >
                    <table>
                        <thead>
                            <tr>
                                <th />
                                {Array.from({ length: columns }, (_, column) => (
                                    <Column
                                        key={column}
                                        name={columnName(column)}
                                        width={sheet.widths?.[columnName(column)] ?? 104}
                                        onWidth={(width) =>
                                            !reading &&
                                            onChange({
                                                ...sheet,
                                                widths: { ...sheet.widths, [columnName(column)]: width },
                                            })
                                        }
                                    />
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {Array.from({ length: rows }, (_, row) => (
                                <tr key={row}>
                                    <th>{row + 1}</th>
                                    {Array.from({ length: columns }, (_, column) => {
                                        const cell = cellAt(column, row);
                                        const its = sheet.cells[cell];
                                        const result = its && tryCell(book, sheet, cell);
                                        const words = typeof result?.value === "string";
                                        const editing = cell === at && typing !== null;
                                        return (
                                            <td
                                                key={column}
                                                role="gridcell"
                                                data-cell={cell}
                                                aria-label={cell}
                                                aria-selected={cell === at}
                                                title={
                                                    result?.error ??
                                                    (its?.name
                                                        ? `${its.name}${its.note ? `: ${its.note}` : ""}`
                                                        : its?.note)
                                                }
                                                className={[
                                                    cell === at && "yy-at",
                                                    words ? "yy-words" : "yy-number",
                                                    its?.name && "yy-named",
                                                    result?.error && "yy-wrong",
                                                    its?.style && `yy-${its.style}`,
                                                ]
                                                    .filter(Boolean)
                                                    .join(" ")}
                                                onMouseDown={(event) => {
                                                    event.preventDefault();
                                                    point(cell);
                                                }}
                                                onDoubleClick={() => {
                                                    if (reading) return;
                                                    setTyping(its?.text ?? "");
                                                    editor.current?.focus();
                                                }}
                                            >
                                                {editing ? (
                                                    <input
                                                        autoFocus={document.activeElement !== editor.current}
                                                        aria-label={cell}
                                                        value={typing}
                                                        onMouseDown={(event) => event.stopPropagation()}
                                                        onChange={(event) => setTyping(event.target.value)}
                                                        onKeyDown={onTyping}
                                                    />
                                                ) : (
                                                    <span>{result?.shown}</span>
                                                )}
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {written && (
                    <aside className="yy-written" aria-label="Written out">
                        <HandCalc sheet={sheet} book={book} onGo={setAt} />
                    </aside>
                )}
            </div>
        </div>
    );
}

/** A cell, or why it can't be worked out: a circle comes back as its error, not as a crash. */
export function tryCell(book: Book, sheet: SheetData, cell: string): ReturnType<Book["cell"]> {
    try {
        return book.cell(sheet, cell);
    } catch (error) {
        return { shown: "!", error: error instanceof Error ? error.message : String(error) };
    }
}

function Named({
    label,
    value,
    placeholder,
    onCommit,
}: {
    label: string;
    value: string;
    placeholder: string;
    onCommit: (typed: string) => void;
}) {
    const [typed, setTyped] = useState(value);
    return (
        <input
            className={`yy-sheet-${label.split(" ")[0]!.toLowerCase()}`}
            aria-label={label}
            value={typed}
            placeholder={placeholder}
            title={label}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={() => typed.trim() !== value && onCommit(typed.trim())}
            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
    );
}

function Column({ name, width, onWidth }: { name: string; width: number; onWidth: (width: number) => void }) {
    const [now, setNow] = useState<number | null>(null);
    return (
        <th style={{ width: now ?? width, minWidth: now ?? width }}>
            {name}
            <span
                className="yy-widen"
                aria-hidden="true"
                onPointerDown={(event) => {
                    event.preventDefault();
                    const from = event.clientX;
                    const to = (x: number) => Math.min(Math.max(width + x - from, 40), 600);
                    const move = (moved: PointerEvent) => setNow(to(moved.clientX));
                    const up = (ended: PointerEvent) => {
                        window.removeEventListener("pointermove", move);
                        window.removeEventListener("pointerup", up);
                        setNow(null);
                        onWidth(to(ended.clientX));
                    };
                    window.addEventListener("pointermove", move);
                    window.addEventListener("pointerup", up);
                }}
            />
        </th>
    );
}

/** A sheet as a hand calculation, down the page as the sheet goes: its headings, what it's given, and each formula with
 * a name, written out with the numbers in. */
export function HandCalc({ sheet, book, onGo }: { sheet: SheetData; book: Book; onGo?: (cell: string) => void }) {
    const cells = Object.keys(sheet.cells)
        .filter((cell) => sheet.cells[cell]!.name || sheet.cells[cell]!.style === "title")
        .sort((a, b) => {
            const [p, q] = [place(a), place(b)];
            return p.row - q.row || p.column - q.column;
        });
    if (!cells.length) {
        return (
            <p className="muted">
                Name a cell, and it&apos;s written out here as a hand calculation: its formula, then with the numbers
                in.
            </p>
        );
    }
    return (
        <div className="yy-handcalc">
            {cells.map((cell) => {
                const data = sheet.cells[cell]!;
                if (data.style === "title" && !data.name) return <h4 key={cell}>{data.text}</h4>;
                const lines = book.line(sheet, cell);
                const error = tryCell(book, sheet, cell).error;
                return (
                    <div key={cell} className="yy-line" onClick={onGo && (() => onGo(cell))}>
                        <div className="yy-equation">
                            {error ? (
                                <span className="yy-bad">
                                    {data.name}: {error}
                                </span>
                            ) : (
                                lines.map((piece, i) => (
                                    <Fragment key={i}>
                                        <Equation piece={piece} />
                                    </Fragment>
                                ))
                            )}
                        </div>
                        {data.note && <p className="yy-line-note">{data.note}</p>}
                    </div>
                );
            })}
        </div>
    );
}
