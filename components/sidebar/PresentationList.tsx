"use client";

import { useMemo, useState } from "react";

export type Presentation = {
  id: string;
  title: string;
  updatedAt: string;
  themeLabel?: string;
  themeColor?: string;
};

export default function PresentationList({
  items,
  onSelect,
  onNew,
  newPending,
  error,
  onRename,
  onDelete,
  onDuplicate,
}: {
  items: Presentation[];
  onSelect: (id: string) => void;
  onNew: () => void;
  newPending: boolean;
  error: string | null;
  onRename: (id: string, nextTitle: string) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("tr-TR");
    if (!q) return items;
    return items.filter((p) => (p.title ?? "").toLocaleLowerCase("tr-TR").includes(q));
  }, [items, query]);

  function startRename(p: Presentation) {
    setEditingId(p.id);
    setDraftTitle(p.title ?? "");
  }

  function cancelRename() {
    setEditingId(null);
    setDraftTitle("");
  }

  function commitRename(id: string) {
    const next = draftTitle.trim();
    if (!next) return cancelRename();
    onRename(id, next);
    cancelRename();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Sunumlarda ara"
          placeholder="Ara: sunum başlığı…"
          className="ui-input max-w-sm"
        />
        <button
          type="button"
          onClick={onNew}
          disabled={newPending}
          aria-busy={newPending}
          className="ui-btn-primary ui-lg ml-auto"
        >
          {newPending ? "Açılıyor…" : "+ Yeni sunum"}
        </button>
      </div>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

      {filtered.length === 0 ? (
        <div className="ui-card p-10 text-center text-sm text-muted">
          {items.length === 0 ? "Henüz sunum yok. “Yeni sunum” ile ilk sunumunuzu oluşturun." : "Eşleşen sunum yok."}
        </div>
      ) : null}

      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {filtered.map((p) => (
          <li key={p.id} className="ui-card flex flex-col">
            {editingId === p.id ? (
              <input
                autoFocus
                value={draftTitle}
                aria-label="Yeni başlık"
                onChange={(e) => setDraftTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename(p.id);
                  if (e.key === "Escape") cancelRename();
                }}
                className="ui-input m-3 w-auto"
              />
            ) : (
              <button type="button" onClick={() => onSelect(p.id)} className="flex-1 rounded-t-xl px-4 pb-2 pt-4 text-left hover:bg-subtle">
                <span className="block truncate text-sm font-semibold text-ink">{p.title}</span>
                <span className="mt-1 block text-xs text-muted" suppressHydrationWarning>
                  Güncellendi: {new Date(p.updatedAt).toLocaleDateString("tr-TR")}
                </span>
              </button>
            )}

            <div className="flex flex-wrap gap-2 border-t border-line px-3 py-2">
              {editingId === p.id ? (
                <>
                  <button type="button" className="ui-btn" onClick={() => commitRename(p.id)}>Kaydet</button>
                  <button type="button" className="ui-btn" onClick={cancelRename}>İptal</button>
                </>
              ) : (
                <>
                  <button type="button" className="ui-btn" onClick={() => onSelect(p.id)}>Aç</button>
                  <button type="button" className="ui-btn" onClick={() => startRename(p)}>Yeniden adlandır</button>
                  <button type="button" className="ui-btn" onClick={() => onDuplicate(p.id)}>Çoğalt</button>
                  <button
                    type="button"
                    className="ui-btn-danger ml-auto"
                    onClick={() => onDelete(p.id)}
                  >
                    Sil
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
