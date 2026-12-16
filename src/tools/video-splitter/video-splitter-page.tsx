import { PageHeader } from "@/app/page-header";

// The screen is built from the approved design in .design/screens/video-splitter.md; until then
// the tool is listed, gated on the video engine, and says it is not ready.
export function VideoSplitterPage() {
  return (
    <>
      <PageHeader
        title="Video Splitter"
        description="Cut a video into parts, losslessly on keyframes or frame-exact."
      />
      <p className="p-6 text-muted-foreground">This tool is not ready yet.</p>
    </>
  );
}
