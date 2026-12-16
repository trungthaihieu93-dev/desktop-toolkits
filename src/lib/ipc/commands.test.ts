import { mockTauri } from "@/test/tauri";
import {
  buildSplitPlan,
  cancelJob,
  computePeaks,
  detectSilence,
  executeSplit,
  generateMarkers,
  newJobId,
  toAppError,
} from "./commands";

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
});
