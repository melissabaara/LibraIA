"use client";

import { Command } from "cmdk";
import { BookOpen, CornerDownLeft, FileText, ListTodo, Loader2, Search, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CommandGroup, CommandItem } from "@/components/ui/command";
import { ALL_NAV_ITEMS } from "@/config/navigation";
import { apiJson } from "@/lib/api-fetch";
import { parseSnippet } from "@/lib/highlight";
import { cn } from "@/lib/utils";

type Hit = { key: string; group: string; icon: LucideIcon; title: string; subtitle?: string; snippet?: string; href: string };
type Page<T> = { results: T[] };

/**
 * One search box for the whole app, in the top bar. Results appear INLINE under the
 * bar (no dialog), refresh as you type (debounced, the previous request is cancelled)
 * and are grouped by source. `Ctrl/Cmd + K` (or `/` outside a field) focuses it.
 *
 * Adding a source = adding one entry to `SOURCES`: a URL, and how to turn a row into a hit.
 * Each source is searched by ITS OWN API, so every permission rule of Django applies.
 */
const SOURCES: {
  group: string;
  url: (q: string) => string;
  toHits: (rows: Record<string, unknown>[]) => Hit[];
}[] = [
  {
    group: "Documents",
    url: (q) => `/api/documents?q=${encodeURIComponent(q)}`,
    toHits: (rows) =>
      rows.slice(0, 5).map((d) => ({
        key: `document-${d.id}`,
        group: "Documents",
        icon: FileText,
        title: String(d.title),
        subtitle: String(d.filename),
        snippet: String(d.snippet ?? ""),
        href: "/documents",
      })),
  },
  {
    group: "Books",
    url: (q) => `/api/library/books?q=${encodeURIComponent(q)}&page_size=5`,
    toHits: (rows) =>
      rows.map((b) => ({
        key: `book-${b.id}`,
        group: "Books",
        icon: BookOpen,
        title: String(b.title),
        subtitle: `${b.author} · ${b.available}/${b.copies} available`,
        href: "/library",
      })),
  },
  {
    group: "Tasks",
    url: (q) => `/api/tasks/items?q=${encodeURIComponent(q)}&page_size=5`,
    toHits: (rows) =>
      rows.map((t) => ({
        key: `task-${t.id}`,
        group: "Tasks",
        icon: ListTodo,
        title: String(t.title),
        subtitle: `${t.project_name} · ${t.status}`,
        href: "/tasks",
      })),
  },
];

const PAGE_HITS: Hit[] = ALL_NAV_ITEMS.map((item) => ({
  key: `page-${item.href}`,
  group: "Pages",
  icon: item.icon,
  title: item.label,
  href: item.href,
}));

export function GlobalSearch({ placeholder = "Search the whole app…" }: { placeholder?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState("");
  const [rows, setRows] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setSelection("");
    setRows([]);
  }, []);

  // Pages are filtered locally and instantly; the other sources are asked to the server.
  const pages = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? PAGE_HITS.filter((hit) => hit.title.toLowerCase().includes(term)) : PAGE_HITS;
  }, [query]);

  useEffect(() => {
    const term = query.trim();
    if (!open || !term) return;
    const timer = setTimeout(async () => {
      controller.current?.abort();
      const abort = new AbortController();
      controller.current = abort;
      setLoading(true);
      const answers = await Promise.all(
        SOURCES.map(async (source) => {
          try {
            const result = await apiJson<Page<Record<string, unknown>>>(source.url(term), { signal: abort.signal });
            return result.ok ? source.toHits(result.data.results) : [];
          } catch {
            return []; // aborted: a newer request replaces this one
          }
        }),
      );
      if (controller.current !== abort) return;
      setRows(answers.flat());
      setLoading(false);
    }, 180);
    return () => clearTimeout(timer);
  }, [open, query]);

  // Ctrl/Cmd + K, or "/" outside a text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if ((event.key === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !typing)) {
        event.preventDefault();
        setOpen(true);
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Close on an outside click (the panel is not a dialog).
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, close]);

  const hits = useMemo(() => [...(query.trim() ? rows : []), ...pages], [rows, pages, query]);
  const groups = useMemo(() => {
    const byGroup = new Map<string, Hit[]>();
    for (const hit of hits) byGroup.set(hit.group, [...(byGroup.get(hit.group) ?? []), hit]);
    return [...byGroup.entries()];
  }, [hits]);

  const effective = hits.some((hit) => hit.key === selection) ? selection : (hits[0]?.key ?? "");
  const go = useCallback(
    (hit: Hit) => {
      close();
      (document.activeElement as HTMLElement | null)?.blur();
      router.push(hit.href);
    },
    [close, router],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") return close();
    if (!hits.length) return;
    const index = hits.findIndex((hit) => hit.key === effective);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelection(hits[(index + 1) % hits.length].key);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelection(hits[(index - 1 + hits.length) % hits.length].key);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (hits[index]) go(hits[index]);
    }
  };

  const empty = !loading && query.trim() !== "" && rows.length === 0 && pages.length === 0;

  return (
    <Command shouldFilter={false} value={effective} onValueChange={setSelection} ref={root} className="relative w-full">
      <div className="relative flex h-10 w-full items-center rounded-full border border-slate-200 bg-white/70 shadow-sm transition-all focus-within:border-indigo-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-indigo-500/10 dark:border-slate-700 dark:bg-slate-900/70 dark:focus-within:border-indigo-500/60 dark:focus-within:bg-slate-900">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={input}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          role="combobox"
          aria-expanded={open}
          aria-controls="global-search-list"
          aria-autocomplete="list"
          className="h-full w-full bg-transparent pl-10 pr-16 text-sm outline-none placeholder:text-muted-foreground"
        />
        <kbd className="pointer-events-none absolute right-3 hidden rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:block">
          ⌘K
        </kbd>
      </div>

      {open && (
        <div
          id="global-search-list"
          className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[26rem] overflow-y-auto rounded-2xl border border-slate-200 bg-popover p-1.5 text-popover-foreground shadow-xl shadow-slate-900/10 dark:border-slate-700"
        >
          {loading && (
            <div className="flex items-center justify-center gap-2 pb-2 pt-1 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> Searching…
            </div>
          )}
          {empty ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">No result for “{query}”</p>
          ) : (
            groups.map(([group, items]) => (
              <CommandGroup key={group} heading={group}>
                {items.map((hit) => {
                  const Icon = hit.icon;
                  return (
                    <CommandItem key={hit.key} value={hit.key} onSelect={() => go(hit)} className="items-start gap-2.5 py-2">
                      <Icon className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground")} />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <span className="text-sm font-medium">{hit.title}</span>
                          {hit.subtitle && <span className="truncate text-xs text-muted-foreground">{hit.subtitle}</span>}
                        </span>
                        {hit.snippet && (
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {parseSnippet(hit.snippet).map((part, i) =>
                              part.match ? (
                                <mark key={i} className="rounded bg-primary/20 px-0.5 font-semibold text-foreground">
                                  {part.text}
                                </mark>
                              ) : (
                                <span key={i}>{part.text}</span>
                              ),
                            )}
                          </span>
                        )}
                      </span>
                      {hit.key === effective && <CornerDownLeft className="mt-1 size-3 shrink-0 text-muted-foreground" />}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))
          )}
        </div>
      )}
    </Command>
  );
}
