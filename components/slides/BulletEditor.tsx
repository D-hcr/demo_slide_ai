"use client";

import { KeyboardEvent, useMemo } from "react";

interface Props {
  bullets: unknown;
  onChange: (bullets: string[]) => void;
}

export default function BulletEditor({ bullets, onChange }: Props) {
  const safeBullets = useMemo<string[]>(() => {
    if (Array.isArray(bullets)) return bullets.map((x) => String(x ?? ""));
    // ✅ null/undefined gelirse en az 1 input göster
    return [""];
  }, [bullets]);

  function updateBullet(index: number, value: string) {
    const next = [...safeBullets];
    next[index] = value;
    onChange(next);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>, index: number) {
    // ENTER → yeni bullet
    if (e.key === "Enter") {
      e.preventDefault();
      const next = [...safeBullets];
      next.splice(index + 1, 0, "");
      onChange(next);

      setTimeout(() => {
        document.getElementById(`bullet-${index + 1}`)?.focus();
      });
    }

    // BACKSPACE → boşsa sil
    if (e.key === "Backspace" && safeBullets[index] === "" && safeBullets.length > 1) {
      e.preventDefault();
      const next = safeBullets.filter((_, i) => i !== index);
      onChange(next);

      setTimeout(() => {
        document.getElementById(`bullet-${Math.max(index - 1, 0)}`)?.focus();
      });
    }
  }

  function moveBullet(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= safeBullets.length) return;
    const next = [...safeBullets];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  }

  function removeBullet(index: number) {
    const next = safeBullets.filter((_, itemIndex) => itemIndex !== index);
    onChange(next.length ? next : [""]);
  }

  return (
    <div className="space-y-3">
      {safeBullets.map((bullet, i) => (
        <div key={i} className="flex gap-2">
          <input
            id={`bullet-${i}`}
            value={bullet}
            onChange={(e) => updateBullet(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(e, i)}
            className="min-w-0 flex-1 rounded border border-line bg-surface px-3 py-2 text-sm text-ink"
            placeholder="• Madde"
          />
          <button type="button" aria-label="Maddeyi yukarı taşı" disabled={i === 0} onClick={() => moveBullet(i, -1)} className="rounded border border-line bg-surface px-2 text-ink-2 hover:bg-subtle disabled:opacity-30">↑</button>
          <button type="button" aria-label="Maddeyi aşağı taşı" disabled={i === safeBullets.length - 1} onClick={() => moveBullet(i, 1)} className="rounded border border-line bg-surface px-2 text-ink-2 hover:bg-subtle disabled:opacity-30">↓</button>
          <button type="button" aria-label="Maddeyi sil" onClick={() => removeBullet(i)} className="rounded border border-danger/30 bg-danger-soft px-2 text-danger hover:bg-danger-soft">×</button>
        </div>
      ))}
    </div>
  );
}
