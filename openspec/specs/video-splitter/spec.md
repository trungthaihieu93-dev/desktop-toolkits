# video-splitter Specification

## Purpose

The video splitter divides one video file into parts. The user places markers on a timeline by
hand, by interval or from silence in the audio, and gets parts cut losslessly on keyframes or
re-encoded to start on the exact frame, written safely to a folder of their choice.

## Requirements

### Requirement: Open a video file

The splitter SHALL open one video file chosen in a file dialog or dropped onto the window. It
SHALL accept MP4, MOV, MKV, WebM, AVI and MPEG transport stream files, including broadcast
recordings with MPEG-2 video and MP2 audio. If several files are dropped at once, it SHALL open
none of them and say that one file at a time is supported.

#### Scenario: Open by file dialog

- **WHEN** the user chooses a video file in the open dialog
- **THEN** the splitter loads that file and shows its preview, timeline and details

#### Scenario: Open by dropping a file

- **WHEN** the user drops one video file onto the window
- **THEN** the splitter loads that file and shows its preview, timeline and details

#### Scenario: Broadcast recording

- **WHEN** the user opens a transport stream with MPEG-2 video and MP2 audio
- **THEN** the splitter loads it like any other supported video

#### Scenario: Several files dropped

- **WHEN** the user drops two or more files onto the window
- **THEN** no file is opened and the splitter says it opens one file at a time

### Requirement: Replace the open file

When a file is open and has markers, opening another file SHALL ask for confirmation before the
markers are discarded.

#### Scenario: Confirm replacing a file with markers

- **WHEN** a file with markers is open and the user opens another file
- **THEN** the splitter asks whether to discard the current markers
- **AND** the current file stays open if the user declines

### Requirement: Reject unusable input

The splitter SHALL reject a file that does not exist, cannot be read as media, or has no video
stream, with a message naming the problem, and SHALL leave any currently open file unchanged.

#### Scenario: File has no video

- **WHEN** the user opens an audio-only file
- **THEN** the splitter says the file has no video stream
- **AND** the previously open file, if any, stays open

#### Scenario: File no longer exists

- **WHEN** the user opens a file that has been deleted or moved
- **THEN** the splitter shows that the file was not found

#### Scenario: Not a media file

- **WHEN** the user opens a file that is not a media file, whatever its name ends in
- **THEN** the splitter says the file cannot be read as video

### Requirement: Show file details

The splitter SHALL show the file name, container, duration, resolution, frame rate, and the video
and audio codecs.

#### Scenario: Details of an MP4

- **WHEN** the user opens a 1080p, 30 fps H.264 MP4 with AAC audio
- **THEN** the splitter shows "MP4", the duration, "1920 × 1080", "30 fps", "H.264" and "AAC"

### Requirement: Video preview

The splitter SHALL play the video, pause it, and seek when the user clicks the timeline, whenever
the system can decode the file. It SHALL decide this from the preview's own playback, within
10 seconds.

#### Scenario: Playable file

- **WHEN** the user opens a VP9 WebM file
- **THEN** the preview shows the video and plays it

#### Scenario: Seek by clicking

- **WHEN** the user clicks a point on the timeline
- **THEN** the preview moves to that time

### Requirement: Preview fallback

When the system cannot decode the video, the splitter SHALL say so and still let the user place
markers:

- it shows a still frame from the media engine at the playhead: a nearby keyframe while dragging,
  and the exact frame when the user stops;
- it plays the audio alone when the system can decode it;
- it offers to create a small preview copy for smooth playback.

#### Scenario: Unplayable video

- **WHEN** the user opens a file whose video the system cannot decode
- **THEN** the splitter says the video cannot be previewed here
- **AND** it shows a still frame at the playhead and offers a preview copy

#### Scenario: Still frame follows the playhead

- **WHEN** the preview is in fallback and the user moves the playhead and stops
- **THEN** the still frame shows the exact frame at the playhead

### Requirement: Preview copy

On request, the splitter SHALL create a 360p preview copy with progress and cancel, play the copy
in place of the original, and keep cutting from the original. The copy SHALL be deleted when the
file is closed or the app exits. No other running instance of the app SHALL delete it.

#### Scenario: Create a preview copy

- **WHEN** the user asks for a preview copy of an unplayable file
- **THEN** the splitter shows progress, then plays the copy
- **AND** parts written afterwards are cut from the original file

#### Scenario: Copy removed on close

- **WHEN** the user closes a file that has a preview copy
- **THEN** the copy is deleted

#### Scenario: Second app instance

- **WHEN** a second instance of the app starts while the first is playing a preview copy
- **THEN** the first instance's copy is not deleted

### Requirement: Timeline

The splitter SHALL show a timeline of the whole file with the audio waveform, a mark at every
keyframe, a strip of thumbnails for the visible span, the markers and the playhead. The user SHALL
be able to zoom and scroll it. A file several hours long SHALL load and scroll without freezing
the window. A file without audio SHALL show a flat waveform.

#### Scenario: Keyframes shown

- **WHEN** the user opens a video
- **THEN** the timeline marks every keyframe, or shows their density where marks would overlap

#### Scenario: Thumbnails for the visible span

- **WHEN** the user scrolls or zooms the timeline
- **THEN** thumbnails appear for the span in view

#### Scenario: Long file

- **WHEN** the user opens a two-hour video
- **THEN** the details appear first, then the timeline, and the window stays responsive while it loads

### Requirement: Frame and keyframe stepping

The splitter SHALL step the playhead one frame back or forward, and to the previous or next
keyframe, by buttons and by keyboard, and SHALL show the current frame's time.

#### Scenario: Step one frame

- **WHEN** the user steps forward one frame
- **THEN** the playhead moves to the next frame and the shown time changes by one frame's duration

#### Scenario: Step to the next keyframe

- **WHEN** the user steps to the next keyframe
- **THEN** the playhead moves to the first keyframe after the current frame

### Requirement: Place markers by hand

The user SHALL be able to add a marker at the playhead, move a marker by dragging or from the
marker list, and remove a marker. Markers SHALL lie on frames, strictly inside the file, each on a
different frame.

#### Scenario: Add a marker

- **WHEN** the user adds a marker at the playhead
- **THEN** a marker appears on the current frame and the segment list gains one part

#### Scenario: Two markers on the same frame

- **WHEN** the user moves a marker onto another marker's frame
- **THEN** the move is refused and the marker returns to its previous position

### Requirement: Markers by interval, equal parts or silence

The splitter SHALL generate markers every given number of minutes and seconds, or so the file is
divided into a given number of equal parts. When the file has audio, it SHALL also suggest markers
from silent spans, using a threshold and a minimum duration with defaults of -50 dB and 1.5 s.
Suggestions SHALL be reviewed before they are accepted. Generating SHALL ask before it replaces
existing markers.

#### Scenario: Equal parts

- **WHEN** the user divides a 30-minute video into 3 equal parts
- **THEN** markers appear on the frames nearest 10:00 and 20:00

#### Scenario: Silence in the audio track

- **WHEN** the user runs silence detection on a video whose audio has a 3-second silent gap
- **THEN** one marker is suggested inside the gap, at the matching video time

#### Scenario: No audio

- **WHEN** the open video has no audio stream
- **THEN** silence detection is not offered

### Requirement: Lossless cut on keyframes

In lossless mode, which is the default, the splitter SHALL copy the streams without re-encoding,
and each part SHALL start on the keyframe at or before its marker. Before splitting, the timeline
and the segment list SHALL show where each cut will land and how far it moved from the marker.
Each part SHALL keep the source's container.

#### Scenario: Cut lands on a keyframe

- **WHEN** a marker is 1.27 s after the previous keyframe and the mode is lossless
- **THEN** the splitter shows that the part starts 1.27 s earlier, at the keyframe
- **AND** the written part's first frame is that keyframe, unchanged

#### Scenario: Audio starts before video

- **WHEN** the source's audio starts half a second before its video and the user splits losslessly
- **THEN** every part starts on the keyframe the timeline showed

#### Scenario: Container kept

- **WHEN** the user splits an MKV losslessly
- **THEN** every part is an MKV with the source's video and audio codecs

### Requirement: Precise cut

In precise mode the splitter SHALL re-encode each part so it starts within one frame of its marker.
The encoder SHALL match the source's video codec when this computer has a working encoder for it
that suits the source. Otherwise the splitter SHALL explain why and let the user choose WebM (VP9
with Opus audio) or a lossless cut before splitting. The splitter SHALL say that precise cuts take
longer and slightly reduce quality.

#### Scenario: Frame-exact part

- **WHEN** the user splits a VP9 video precisely at a marker between keyframes
- **THEN** the part's first frame is the marked frame, within one frame

#### Scenario: No matching encoder

- **WHEN** the source is H.264 and this computer has no working H.264 encoder
- **THEN** the splitter explains that no H.264 encoder is available here
- **AND** asks the user to choose WebM or a lossless cut before the split can start

### Requirement: Output names from a template

Output file names SHALL come from a naming template with the tokens `{name}`, `{title}`,
`{index}`, `{count}` and `{start}`, where `{index:02}` pads with zeros, and the source's
extension. The splitter SHALL show a live preview of the names and reject a template with an
unknown token. Names SHALL be single valid file names on every system and distinct without
regard to letter case.

#### Scenario: Template preview

- **WHEN** the template is `{name} - {index:02}` for "talk.mkv" with 3 parts in lossless mode
- **THEN** the preview shows "talk - 01.mkv", "talk - 02.mkv" and "talk - 03.mkv"

#### Scenario: Tag with a path separator

- **WHEN** the title tag is `../../evil` and the template is `{title} {index}`
- **THEN** every output file is written inside the chosen output folder

### Requirement: Output folder

Output SHALL go to the source file's folder unless the user chooses another. The folder SHALL
exist and be writable, or the splitter SHALL say so and write nothing.

#### Scenario: Folder not writable

- **WHEN** the chosen folder cannot be written to
- **THEN** the splitter says the folder is not writable and no file is written

### Requirement: The source file is never overwritten

The splitter SHALL refuse any output that would be the source file itself, including names that
differ only in letter case, before writing anything and again at the moment each file is placed.
This holds even if the user confirmed replacing existing files.

#### Scenario: Output named like the source

- **WHEN** an output name equals the source's name in the source's folder
- **THEN** the splitter says the split would overwrite the source file and writes nothing

### Requirement: Existing files are replaced only after confirmation

Before splitting, the splitter SHALL list outputs whose names already exist and ask whether to
replace them or go back. A file that appears at an output name after that confirmation SHALL NOT
be replaced; the run SHALL stop with a name-conflict message.

#### Scenario: Confirm replacement

- **WHEN** two output names already exist in the folder and the user starts a split
- **THEN** the splitter lists the two files and asks whether to replace them or go back
- **AND** going back writes nothing

### Requirement: No partial files

A cancelled or failed split SHALL leave no partially written file. Parts completed before the stop
SHALL remain, and the splitter SHALL list them. Temporary files left by an earlier crash of the
app SHALL be removed the next time it writes to that folder, once nothing has written to them for
10 minutes.

#### Scenario: Cancel during a split

- **WHEN** the user cancels a split after two of five parts are written
- **THEN** the two completed parts remain, no partial third file exists, and the splitter lists the two written files

#### Scenario: Disk becomes full

- **WHEN** writing a part fails because the disk is full
- **THEN** no partial file of that part remains and the splitter says the disk is full and lists the files written

### Requirement: Progress, cancel and summary

While splitting, the splitter SHALL show which part is being written and the overall percentage,
with a cancel action. After a successful split it SHALL list the written files and offer to open
the output folder.

#### Scenario: Split finished

- **WHEN** a split of three parts finishes
- **THEN** the splitter lists the three files and offers to open the output folder

### Requirement: Specific error messages

The splitter SHALL show a specific, actionable message for each failure: file not found, not
readable as video, no video stream, video engine unavailable (with its reason), engine failure,
no suitable encoder, folder not writable, disk full, output would overwrite the source, and name
conflict.

#### Scenario: Engine failure

- **WHEN** the media engine fails while writing a part
- **THEN** the splitter shows that the split failed in the media engine, with the files written so far

### Requirement: Keyboard operation

Every splitter action SHALL be reachable with the keyboard alone: play and pause, frame and
keyframe steps, adding markers, the cut mode and the split. Markers SHALL be listed and editable in
a list that does not require the timeline.

#### Scenario: Split with the keyboard only

- **WHEN** a user operating only the keyboard opens a file, steps to two frames, adds a marker at each and starts a lossless split
- **THEN** the split runs and produces three parts
