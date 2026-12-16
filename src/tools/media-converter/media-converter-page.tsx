import { PageHeader } from "@/app/page-header";

// The screen is built from the approved design in .design/screens/media-converter.md; until then
// the tool is listed, gated on the video engine, and says it is not ready.
export function MediaConverterPage() {
  return (
    <>
      <PageHeader title="Media Converter" description="Convert video and audio between formats." />
      <p className="p-6 text-muted-foreground">This tool is not ready yet.</p>
    </>
  );
}
