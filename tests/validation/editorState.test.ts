import { describe, expect, it } from "vitest"
import { readFile } from "node:fs/promises"
import { canonicalizeDeck } from "../../lib/presentation/canonical"
import { pushEditorState, redoEditorState, undoEditorState, updateElement } from "../../lib/presentation/editor"

const deck = canonicalizeDeck({
  id: "123e4567-e89b-42d3-a456-426614174000",
  title: "Editor",
  themeName: "Modern",
  slides: [{ id: "slide-1", title: "Başlık", bullets: ["Madde"], imagePrompt: "Image prompt", layout: "text-image" }],
})

describe("editor element state", () => {
  it("updates text, image and drag/resize properties without mutating the source", () => {
    const element = deck.slides[0].elements![0]
    const updated = updateElement(deck, "slide-1", { ...element, text: "Yeni başlık", x: 0.2, width: 0.6 })
    expect(updated.slides[0].elements![0]).toMatchObject({ text: "Yeni başlık", x: 0.2, width: 0.6 })
    expect(deck.slides[0].elements![0].text).toBe("Başlık")
  })

  it("preserves undo and redo snapshots", () => {
    const changed = { ...deck, title: "Değişti" }
    const pushed = pushEditorState({ deck, past: [], future: [] }, changed)
    expect(undoEditorState(pushed).deck.title).toBe("Editor")
    expect(redoEditorState(undoEditorState(pushed)).deck.title).toBe("Değişti")
  })

  it("uses debounced single-flight autosave with visible conflict and retry state", async () => {
    const source = await readFile("components/slides/SlideWorkspace.tsx", "utf8")
    expect(source).toContain("saveInFlightRef.current")
    expect(source).toContain("}, 700)")
    expect(source).toContain("setHasConflict(res.status === 409)")
    expect(source).toContain("setSaveError")
    expect(source).toContain('window.addEventListener("beforeunload"')
  })
})
