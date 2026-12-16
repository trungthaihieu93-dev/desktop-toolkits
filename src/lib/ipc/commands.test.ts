import { mockTauri } from "@/test/tauri";
import {
  buildSplitPlan,
  buildVideoSplitPlan,
  cancelJob,
  computePeaks,
  createPreviewCopy,
  decodeFrameTable,
  detectSilence,
  discardPreviewCopy,
  encoderSupport,
  engineStatus,
  executeConversion,
  executeSplit,
  executeVideoSplit,
  frameJpeg,
  frameTable,
  generateMarkers,
  newJobId,
  pickOutputFolder,
  planConversion,
  probeMedia,
  toAppError,
} from "./commands";
import type {
  ConversionPlanRequest,
  ConversionRequest,
  VideoPlanRequest,
  VideoSplitRequest,
} from "./types";

/** The frame table's bytes as Rust writes them. */
function frameTableBytes(times: number[], keyframes: number[]): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + 8 * times.length + 4 * keyframes.length);
  const view = new DataView(buffer);
  view.setUint32(0, times.length, true);
  view.setUint32(4, keyframes.length, true);
  times.forEach((t, i) => view.setFloat64(8 + 8 * i, t, true));
  keyframes.forEach((k, i) => view.setUint32(8 + 8 * times.length + 4 * i, k, true));
  return buffer;
}

describe("IPC wrappers", () => {
  it("call each command with the argument names Rust expects", async () => {
    const calls = mockTauri({
      cancel_job: () => null,
      compute_peaks: () => ({ peaks: [0.5], secondsPerPeak: 1, startSecs: 0 }),
      detect_silence: () => ({ spans: [], markers: [] }),
      generate_markers: () => [10, 20],
      build_split_plan: () => ({ segments: [], conflicts: [] }),
    });
    await cancelJob("split-1");
    await computePeaks("peaks-1", "/a.mp3", 2_000);
    await detectSilence("silence-1", "/a.mp3", { thresholdDb: -50, minDurationSecs: 1.5 });
    expect(await generateMarkers(30, { kind: "equalParts", parts: 3 })).toEqual([10, 20]);
    const request = { path: "/a.mp3", markers: [10], template: "{index}", outputDir: "/out" };
    await buildSplitPlan(request);

    expect(calls.map((c) => [c.cmd, c.args])).toEqual([
      ["cancel_job", { jobId: "split-1" }],
      ["compute_peaks", { jobId: "peaks-1", path: "/a.mp3", peakCount: 2_000 }],
      [
        "detect_silence",
        { jobId: "silence-1", path: "/a.mp3", options: { thresholdDb: -50, minDurationSecs: 1.5 } },
      ],
      ["generate_markers", { durationSecs: 30, request: { kind: "equalParts", parts: 3 } }],
      ["build_split_plan", { request }],
    ]);
  });

  it("passes a progress channel with a split", async () => {
    const calls = mockTauri({
      execute_split: () => ({
        status: "completed",
        written: ["/out/1.mp3"],
        conflicts: [],
        error: null,
      }),
    });
    const request = {
      path: "/a.mp3",
      markers: [10],
      template: "{index}",
      outputDir: "/out",
      confirmedOverwrites: [],
    };
    const result = await executeSplit("split-2", request, () => {});
    expect(result.status).toBe("completed");
    const args = calls[0].args;
    expect(args.jobId).toBe("split-2");
    expect(args.request).toEqual(request);
    expect(args.onProgress).toBeDefined();
  });

  it("creates unique job ids of the allowed shape", () => {
    const a = newJobId("split");
    expect(a).toMatch(/^split-[0-9a-f-]{36}$/);
    expect(newJobId("split")).not.toBe(a);
  });

  it("turns any rejection into an AppError", () => {
    const appError = { code: "notMp3", message: "m", detail: null };
    expect(toAppError(appError)).toBe(appError);
    expect(toAppError("boom")).toEqual({ code: "internal", message: "boom", detail: null });
  });

  it("asks for one engine's status by kind", async () => {
    const calls = mockTauri({
      engine_status: () => ({ available: true, version: "v", detail: null, missingLibrary: null }),
    });
    await engineStatus("video");
    expect(calls[0]).toEqual({ cmd: "engine_status", args: { kind: "video" } });
  });

  it("calls the shared media commands with the argument names Rust expects", async () => {
    const calls = mockTauri({
      probe_media: () => ({}),
      compute_peaks: () => ({ peaks: [], secondsPerPeak: 1, startSecs: 0.5 }),
      detect_silence: () => ({ spans: [], markers: [] }),
      encoder_support: () => ({}),
      plan_conversion: () => ({}),
      build_video_split_plan: () => ({}),
      discard_preview_copy: () => null,
      pick_output_folder: () => "/out",
    });
    await probeMedia("/v.mkv");
    await computePeaks("peaks-2", "/v.mkv", 1_000, 1);
    await detectSilence("silence-2", "/v.mkv", { thresholdDb: -40, minDurationSecs: 2 }, 0);
    await encoderSupport();
    await encoderSupport(true);
    const conversion: ConversionPlanRequest = {
      path: "/v.mkv",
      target: { kind: "audio", format: "flac", quality: "balanced" },
      outputDir: "/out",
      fileStem: "",
    };
    await planConversion(conversion);
    const videoPlan: VideoPlanRequest = {
      path: "/v.mkv",
      markers: [120],
      mode: "lossless",
      fallback: "ask",
      template: "{name} part {index}",
      outputDir: "/out",
    };
    await buildVideoSplitPlan(videoPlan);
    await discardPreviewCopy("preview-1");
    expect(await pickOutputFolder("/music")).toBe("/out");
    await pickOutputFolder();

    expect(calls.map((c) => [c.cmd, c.args])).toEqual([
      ["probe_media", { path: "/v.mkv" }],
      ["compute_peaks", { jobId: "peaks-2", path: "/v.mkv", peakCount: 1_000, audioStream: 1 }],
      [
        "detect_silence",
        {
          jobId: "silence-2",
          path: "/v.mkv",
          options: { thresholdDb: -40, minDurationSecs: 2 },
          audioStream: 0,
        },
      ],
      ["encoder_support", { recheck: false }],
      ["encoder_support", { recheck: true }],
      ["plan_conversion", { request: conversion }],
      ["build_video_split_plan", { request: videoPlan }],
      ["discard_preview_copy", { id: "preview-1" }],
      ["pick_output_folder", { defaultPath: "/music" }],
      ["pick_output_folder", { defaultPath: null }],
    ]);
  });

  it("decodes the frame table from bytes", async () => {
    const calls = mockTauri({
      frame_table: () => frameTableBytes([0, 0.04, 0.08, 0.12], [0, 2]),
    });
    const table = await frameTable("frames-1", "/v.mkv", () => {});
    expect(Array.from(table.times)).toEqual([0, 0.04, 0.08, 0.12]);
    expect(Array.from(table.keyframes)).toEqual([0, 2]);
    expect(calls[0].args).toMatchObject({ jobId: "frames-1", path: "/v.mkv" });
    expect(calls[0].args.onProgress).toBeDefined();
  });

  it("decodes a frame table and refuses a truncated one", () => {
    const bytes = frameTableBytes([1.5], [0]);
    const table = decodeFrameTable(bytes);
    expect(Array.from(table.times)).toEqual([1.5]);
    expect(() => decodeFrameTable(bytes.slice(0, bytes.byteLength - 1))).toThrow();
    expect(() => decodeFrameTable(new ArrayBuffer(4))).toThrow();
  });

  it("accepts a frame table sent as an array of numbers", async () => {
    mockTauri({
      frame_table: () => Array.from(new Uint8Array(frameTableBytes([0, 1], [0]))),
    });
    const table = await frameTable("frames-2", "/v.mkv", () => {});
    expect(Array.from(table.times)).toEqual([0, 1]);
  });

  it("returns still frames as JPEG blobs", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const calls = mockTauri({ frame_jpeg: () => jpeg.buffer });
    const blob = await frameJpeg("still-1", "/v.mkv", 12.5, 320, true);
    expect(blob.type).toBe("image/jpeg");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(jpeg);
    expect(calls[0].args).toEqual({
      jobId: "still-1",
      path: "/v.mkv",
      timeSecs: 12.5,
      width: 320,
      exact: true,
    });
  });

  it("passes a progress channel with every job that reports progress", async () => {
    const calls = mockTauri({
      execute_video_split: () => ({ status: "completed", written: [], conflicts: [], error: null }),
      create_preview_copy: () => ({ id: "preview-1", path: "/cache/a preview.webm" }),
      execute_conversion: () => ({
        status: "completed",
        output: "/out/a.flac",
        sizeBytes: 10,
        durationSecs: 2,
        conflict: null,
        error: null,
      }),
    });
    const split: VideoSplitRequest = {
      path: "/v.mkv",
      markers: [120],
      mode: "precise",
      fallback: "webm",
      template: "{index}",
      outputDir: "/out",
      confirmedOverwrites: ["1.webm"],
    };
    await executeVideoSplit("split-3", split, () => {});
    expect(await createPreviewCopy("preview-2", "/v.mkv", () => {})).toEqual({
      id: "preview-1",
      path: "/cache/a preview.webm",
    });
    const conversion: ConversionRequest = {
      path: "/v.mkv",
      target: {
        kind: "video",
        format: "webm",
        codec: "vp9",
        resolution: "p720",
        quality: "small",
        audio: null,
      },
      outputDir: "/out",
      fileStem: "clip",
      confirmedOverwrite: null,
    };
    expect((await executeConversion("convert-1", conversion, () => {})).status).toBe("completed");

    expect(calls.map((c) => c.cmd)).toEqual([
      "execute_video_split",
      "create_preview_copy",
      "execute_conversion",
    ]);
    expect(calls[0].args).toMatchObject({ jobId: "split-3", request: split });
    expect(calls[1].args).toMatchObject({ jobId: "preview-2", path: "/v.mkv" });
    expect(calls[2].args).toMatchObject({ jobId: "convert-1", request: conversion });
    for (const call of calls) expect(call.args.onProgress).toBeDefined();
  });
});
