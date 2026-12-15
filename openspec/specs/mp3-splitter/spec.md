# mp3-splitter Specification

## Purpose

The MP3 splitter divides one MP3 file into segments without re-encoding. The user places split
markers by hand, from detected silence, or by interval, and gets tagged output files written
safely to a folder of their choice.

## Requirements

### Requirement: Open an MP3 file

The splitter SHALL open one MP3 file chosen in a file dialog or dropped onto the window. If
several files are dropped at once, it SHALL open none of them and say that one file at a time is
supported.

#### Scenario: Open by file dialog

- **WHEN** the user chooses an MP3 file in the open dialog
- **THEN** the splitter loads that file and shows its waveform and details

#### Scenario: Open by dropping a file

- **WHEN** the user drops one MP3 file onto the window
- **THEN** the splitter loads that file and shows its waveform and details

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

The splitter SHALL reject a file that does not exist or is not an MP3, with a message naming the
problem, and SHALL leave any currently open file unchanged.

#### Scenario: File is not an MP3

- **WHEN** the user opens a file that is not MP3 audio, even if its name ends in ".mp3"
- **THEN** the splitter shows that the file is not an MP3
- **AND** the previously open file, if any, stays open

#### Scenario: File no longer exists

- **WHEN** the user opens a file that has been deleted or moved
- **THEN** the splitter shows that the file was not found

### Requirement: Show file details

For an open file the splitter SHALL show its duration, sample rate, bitrate, channel layout,
title, artist, album, and whether it has embedded cover art.

#### Scenario: Details of a tagged file

- **WHEN** the user opens an MP3 with title, artist, album and cover art
- **THEN** the splitter shows its duration, sample rate, bitrate, channels, title, artist and album
- **AND** it shows that the file has cover art

### Requirement: Exact duration

The duration the splitter shows and uses SHALL be measured from the file's audio frames, so it is
exact for constant and variable bitrate files, including variable bitrate files without a
duration header.

#### Scenario: Variable bitrate file without a duration header

- **WHEN** the user opens a variable bitrate MP3 that has no duration header
- **THEN** the duration shown equals the duration of its audio frames

### Requirement: Waveform display

The splitter SHALL show the waveform of the whole file and let the user zoom and scroll. A file
several hours long SHALL load and scroll without freezing the window.

#### Scenario: Zoom into the waveform

- **WHEN** the user zooms in
- **THEN** the waveform shows a shorter span of time in more detail and can be scrolled

#### Scenario: Long file

- **WHEN** the user opens a two-hour MP3
- **THEN** the waveform appears and the window stays responsive while it loads

### Requirement: Playback preview

The splitter SHALL play the open file, pause it, seek when the user clicks the waveform, and play
a single segment on its own.

#### Scenario: Seek by clicking

- **WHEN** the user clicks a point on the waveform
- **THEN** playback position moves to that time

#### Scenario: Play one segment

- **WHEN** the user plays a single segment
- **THEN** playback starts at the segment's start and stops at its end

### Requirement: Place markers by hand

The user SHALL be able to add a marker at the playback position, drag a marker, move a marker by
one MP3 frame with the keyboard, and delete a marker.

#### Scenario: Add a marker at the playback position

- **WHEN** the user adds a marker while the playback position is 1:00
- **THEN** a marker appears at the frame boundary nearest 1:00

#### Scenario: Nudge a marker by one frame

- **WHEN** a marker is selected and the user presses the right arrow key
- **THEN** the marker moves to the next frame boundary

#### Scenario: Delete a marker

- **WHEN** the user deletes a selected marker
- **THEN** the marker is removed and its two segments become one

### Requirement: Marker placement limits

Markers SHALL lie strictly inside the file, SHALL each sit on a different frame boundary, and
SHALL NOT be placed at the file's first or last frame boundary, so every segment holds audio.

#### Scenario: Marker dragged past the end

- **WHEN** the user drags a marker beyond the end of the file
- **THEN** the marker stops at the last frame boundary before the end

#### Scenario: Two markers on the same frame

- **WHEN** the user moves a marker onto the frame boundary of another marker
- **THEN** the move is refused and the marker returns to its previous position

### Requirement: Suggest markers from silence

The splitter SHALL detect silent spans using a threshold in decibels and a minimum duration,
which the user can change, with defaults of -50 dB and 1.5 seconds, and SHALL suggest one marker
at the middle of each silent span that does not touch the start or end of the file.

#### Scenario: Three tracks separated by silence

- **WHEN** the user runs silence detection on a recording of three tracks separated by two silent gaps
- **THEN** two markers are suggested, one inside each gap

#### Scenario: Silence at the start and end

- **WHEN** the file starts and ends with silence
- **THEN** no marker is suggested for those two spans

### Requirement: Review suggested markers

Suggested markers SHALL look different from placed markers until the user accepts them. The user
SHALL be able to accept all, discard all, or adjust individual suggestions before accepting.
Silence detection SHALL be cancellable.

#### Scenario: Accept suggestions

- **WHEN** the user accepts the suggested markers
- **THEN** they become ordinary markers that can be edited like any other

#### Scenario: Cancel detection

- **WHEN** the user cancels silence detection while it runs
- **THEN** detection stops and no markers are suggested

### Requirement: Markers by interval or equal parts

The splitter SHALL generate markers every given number of minutes and seconds, or so the file is
divided into a given number of equal parts. Generated markers SHALL be editable.

#### Scenario: Fixed interval

- **WHEN** the user generates markers every 10 minutes on a 25-minute file
- **THEN** markers appear at the frame boundaries nearest 10:00 and 20:00
- **AND** the last segment is 5 minutes long

#### Scenario: Equal parts

- **WHEN** the user divides a 30-minute file into 3 equal parts
- **THEN** markers appear at the frame boundaries nearest 10:00 and 20:00

### Requirement: Confirm before replacing markers

Running silence detection or generating markers SHALL ask for confirmation before it replaces
existing markers.

#### Scenario: Regenerate with existing markers

- **WHEN** markers exist and the user generates markers by interval
- **THEN** the splitter asks before replacing the existing markers

### Requirement: Cuts on frame boundaries

Every marker SHALL be moved to the nearest MP3 frame boundary, and all times shown for markers
and segments SHALL be those boundary times. The splitter SHALL tell the user that cuts are
accurate to about 26 ms and that a segment may begin with a faint click.

#### Scenario: Marker between frames

- **WHEN** the user places a marker between two frame boundaries
- **THEN** the marker and the segment list show the nearest frame boundary time

#### Scenario: Precision notice

- **WHEN** the user views the splitter
- **THEN** a notice explains that cuts land on MP3 frames, about 26 ms apart, and that a segment may begin with a faint click

### Requirement: Lossless output

Output segments SHALL contain the source's audio frames unchanged, without re-encoding, so that
the segments' audio frames in order are identical to the source's audio frames.

#### Scenario: Segments reproduce the source

- **WHEN** a file is split into segments
- **THEN** the audio frames of the segments, taken in order, are byte-for-byte the audio frames of the source

### Requirement: Output names from a template

Output file names SHALL come from a naming template with the tokens `{name}`, `{title}`,
`{artist}`, `{album}`, `{index}`, `{count}` and `{start}`, where `{index:02}` pads with zeros. The
splitter SHALL show a live preview of the names and reject a template with an unknown token.

#### Scenario: Template preview

- **WHEN** the template is `{name} - {index:02}` for source "concert.mp3" with 3 segments
- **THEN** the preview shows "concert - 01.mp3", "concert - 02.mp3" and "concert - 03.mp3"

#### Scenario: Unknown token

- **WHEN** the template contains `{genre}`
- **THEN** the splitter marks the template as invalid and does not allow a split

### Requirement: Safe output names

Every output name SHALL be a single valid file name on Windows, macOS and Linux. Characters that
are invalid or would change folders, such as path separators and "..", SHALL be replaced, so no
output can be written outside the chosen folder, even when tags contain them.

#### Scenario: Tag with a path separator

- **WHEN** the title tag is `../../evil` and the template is `{title} {index}`
- **THEN** every output file is written inside the chosen output folder

#### Scenario: Reserved Windows name

- **WHEN** the template produces the name "CON"
- **THEN** the output name is changed so it is a valid file name on Windows

### Requirement: Unique output names

No two outputs of one split SHALL share a name when compared without regard to letter case.

#### Scenario: Names differing only in case

- **WHEN** the template would produce "Intro.mp3" and "intro.mp3"
- **THEN** the names are made distinct before anything is written

### Requirement: Tags, track numbers and cover art

Every segment SHALL carry the source's tags and cover art, a track number of the form n/total,
and a title equal to its output file name without the extension. Cover art is supported as JPEG
or PNG, the picture formats ID3v2 recommends.

#### Scenario: Tagged segments

- **WHEN** a tagged MP3 with cover art is split into 3 segments
- **THEN** each segment has the source's artist and album and its cover art
- **AND** the second segment has track number "2/3" and a title equal to its file name without ".mp3"

### Requirement: Output folder

Output SHALL go to the source file's folder unless the user chooses another. The folder SHALL
exist and be writable, or the splitter SHALL say so and write nothing.

#### Scenario: Default folder

- **WHEN** the user splits without choosing a folder
- **THEN** the segments are written to the folder that contains the source file

#### Scenario: Folder not writable

- **WHEN** the chosen folder cannot be written to
- **THEN** the splitter says the folder is not writable and no file is written

### Requirement: The source file is never overwritten

The splitter SHALL refuse a split in which any output would be the source file itself, including
names that differ only in letter case on systems that ignore case, before writing anything.

#### Scenario: Output named like the source

- **WHEN** the output folder is the source's folder and an output name equals the source's name
- **THEN** the splitter says the split would overwrite the source file and writes nothing

### Requirement: Existing files are replaced only after confirmation

Before splitting, the splitter SHALL list outputs whose names already exist and ask whether to
replace them or go back. A file that appears at an output name after that confirmation SHALL NOT
be replaced; the run SHALL stop with a name-conflict message.

#### Scenario: Confirm replacement

- **WHEN** two output names already exist in the folder and the user starts a split
- **THEN** the splitter lists the two files and asks whether to replace them or go back
- **AND** going back writes nothing

#### Scenario: File appears during the run

- **WHEN** the user did not allow replacement and a file is created at an output name while the split runs
- **THEN** that file is left unchanged and the run stops with a name-conflict message

### Requirement: No partial files

A cancelled or failed split SHALL leave no partially written file. Segments completed before the
stop SHALL remain, and the splitter SHALL list them.

#### Scenario: Cancel during a split

- **WHEN** the user cancels a split after two of five segments are written
- **THEN** the two completed segments remain, no partial third file exists, and the splitter lists the two written files

#### Scenario: Disk becomes full

- **WHEN** writing a segment fails because the disk is full
- **THEN** no partial file of that segment remains and the splitter reports the failure and the files written

### Requirement: Progress and cancel

While splitting, the splitter SHALL show which segment is being written and the overall percentage,
and SHALL offer a cancel action that stops the run.

#### Scenario: Progress shown

- **WHEN** a split of five segments is running
- **THEN** the splitter shows the current segment number and the overall percentage

### Requirement: Completion summary

After a successful split the splitter SHALL list the written files and offer to open the output
folder in the system file manager.

#### Scenario: Split finished

- **WHEN** a split finishes
- **THEN** the splitter lists every written file and offers to open the output folder

### Requirement: Specific error messages

The splitter SHALL show a specific, actionable message for each failure: file not found, not an
MP3, media engine unavailable, media engine failure, folder not writable, output would overwrite
the source, and name conflict.

#### Scenario: Media engine failure

- **WHEN** the media engine fails while writing a segment
- **THEN** the splitter shows that the split failed in the media engine, with the files written so far

### Requirement: Keyboard operation

Every splitter action SHALL be reachable with the keyboard alone, and markers SHALL be listed and
editable in a list that does not require the waveform.

#### Scenario: Split with the keyboard only

- **WHEN** a user operating only the keyboard opens a file, adds two markers and starts a split
- **THEN** the split runs and produces three segments
