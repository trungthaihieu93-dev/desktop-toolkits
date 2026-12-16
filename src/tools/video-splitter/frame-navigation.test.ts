import type { FrameTable } from "@/lib/ipc";
import { markerStep, shortcutFor, stepFrom } from "./frame-navigation";

const table: FrameTable = {
  times: Float64Array.from({ length: 50 }, (_, i) => i / 25),
  keyframes: Uint32Array.from([0, 12, 30]),
};

function key(key: string, target: HTMLElement = document.body, mods: Partial<KeyboardEvent> = {}) {
  return {
    key,
    target,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...mods,
  };
}

function element(tag: string, attributes: Record<string, string> = {}) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

describe("frame steps", () => {
  it("steps one frame and stays inside the video", () => {
    expect(stepFrom(table, 10, "nextFrame")).toBe(11);
    expect(stepFrom(table, 49, "nextFrame")).toBe(49);
    expect(stepFrom(table, 0, "previousFrame")).toBe(0);
  });

  it("steps to the previous and next keyframe", () => {
    expect(stepFrom(table, 13, "nextKeyframe")).toBe(30);
    expect(stepFrom(table, 12, "nextKeyframe")).toBe(30);
    expect(stepFrom(table, 30, "nextKeyframe")).toBe(30);
    expect(stepFrom(table, 30, "previousKeyframe")).toBe(12);
    expect(stepFrom(table, 13, "previousKeyframe")).toBe(12);
    expect(stepFrom(table, 5, "previousKeyframe")).toBe(0);
  });

  it("keeps markers strictly inside the video", () => {
    expect(markerStep(table, 1, "previousFrame")).toBe(1);
    expect(markerStep(table, 5, "previousKeyframe")).toBe(1);
    expect(markerStep(table, 48, "nextFrame")).toBe(49);
    expect(markerStep(table, 13, "nextKeyframe")).toBe(30);
  });
});

describe("keyboard map", () => {
  it("steps frames with the arrows and keyframes with Shift, on the page and the playhead", () => {
    const playhead = element("div", { role: "slider" });
    expect(shortcutFor(key("ArrowRight"))).toEqual({ kind: "step", step: "nextFrame" });
    expect(shortcutFor(key("ArrowLeft", playhead))).toEqual({
      kind: "step",
      step: "previousFrame",
    });
    expect(shortcutFor(key("ArrowRight", document.body, { shiftKey: true }))).toEqual({
      kind: "step",
      step: "nextKeyframe",
    });
    expect(shortcutFor(key("ArrowLeft", element("button"), { shiftKey: true }))).toEqual({
      kind: "step",
      step: "previousKeyframe",
    });
  });

  it("leaves arrows to tabs, radio groups and marker handles, and moves a marker on a part row", () => {
    expect(shortcutFor(key("ArrowRight", element("button", { role: "tab" })))).toBeNull();
    expect(shortcutFor(key("ArrowLeft", element("button", { role: "radio" })))).toBeNull();
    const handle = element("span", { role: "slider", "data-marker-handle": "m1" });
    expect(shortcutFor(key("ArrowLeft", handle))).toBeNull();
    expect(shortcutFor(key("ArrowRight", element("tr"), { shiftKey: true }))).toEqual({
      kind: "nudgeMarker",
      step: "nextKeyframe",
    });
  });

  it("never fires in text or number fields", () => {
    for (const k of ["m", " ", "ArrowLeft", "Delete", "Escape"]) {
      expect(shortcutFor(key(k, element("input")))).toBeNull();
    }
    expect(shortcutFor(key("o", element("input"), { ctrlKey: true }))).toBeNull();
  });

  it("maps play, markers, open, zoom and escape", () => {
    expect(shortcutFor(key(" "))).toEqual({ kind: "playPause" });
    expect(shortcutFor(key(" ", element("button")))).toBeNull();
    expect(shortcutFor(key("m"))).toEqual({ kind: "addMarker" });
    expect(shortcutFor(key("M", element("button")))).toEqual({ kind: "addMarker" });
    expect(shortcutFor(key("Backspace"))).toEqual({ kind: "deleteMarker" });
    expect(shortcutFor(key("o", document.body, { ctrlKey: true }))).toEqual({ kind: "open" });
    expect(shortcutFor(key("O", document.body, { metaKey: true }))).toEqual({ kind: "open" });
    expect(shortcutFor(key("=", document.body, { ctrlKey: true }))).toEqual({ kind: "zoomIn" });
    expect(shortcutFor(key("-", document.body, { ctrlKey: true }))).toEqual({ kind: "zoomOut" });
    expect(shortcutFor(key("0", document.body, { ctrlKey: true }))).toEqual({ kind: "zoomFit" });
    expect(shortcutFor(key("Escape"))).toEqual({ kind: "escape" });
    expect(shortcutFor(key("m", document.body, { altKey: true }))).toBeNull();
  });
});
