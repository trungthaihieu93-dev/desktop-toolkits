# media-converter Specification

## Purpose

The media converter turns one video or audio file into another container, codec, resolution or
quality, or copies its streams into another container unchanged, using only encoders this computer
can run, and writes the result safely to a folder of the user's choice.

## Requirements

### Requirement: Open a media file

The converter SHALL open one video or audio file chosen in a file dialog or dropped onto the
window, and SHALL show its container, duration, streams with their codecs, and the video
resolution. It SHALL reject a file that does not exist or cannot be read as media, naming the
problem. If several files are dropped at once, it SHALL open none of them.

#### Scenario: Open a video

- **WHEN** the user opens a 1080p MKV with H.264 video and AAC audio
- **THEN** the converter shows "MKV", the duration, "H.264, 1920 × 1080" and "AAC"

#### Scenario: Not a media file

- **WHEN** the user opens a file that cannot be read as media
- **THEN** the converter says the file cannot be read and nothing else changes

### Requirement: Output kinds

For a file with video, the converter SHALL offer video output and audio-only output. For an
audio-only file, it SHALL offer audio output only.

#### Scenario: Audio-only source

- **WHEN** the user opens a FLAC file
- **THEN** only audio formats are offered

### Requirement: Video formats

Video output SHALL offer:

- MP4 with H.264 or HEVC video and AAC audio;
- WebM with VP9 or AV1 video and Opus audio;
- MKV with any of those video and audio codecs.

The user SHALL be able to choose the resolution (same as source, 2160p, 1080p, 720p or 480p) and
the quality (high, balanced or small). Resolutions above the source's SHALL be disabled, and the
picture's aspect ratio SHALL be kept.

#### Scenario: Convert to WebM

- **WHEN** the user converts a video to WebM with VP9 at 720p, balanced quality
- **THEN** the output is a WebM with VP9 video at 720 lines and Opus audio, with the source's duration

#### Scenario: Never upscale

- **WHEN** the source is 720p
- **THEN** 1080p and 2160p are disabled with the reason that video is never upscaled

### Requirement: Audio formats

Audio output SHALL offer MP3, AAC in M4A, WAV, FLAC and Opus. The source's tags SHALL be kept.
Cover art SHALL be kept in MP3, M4A and FLAC when the source has it.

#### Scenario: Extract the soundtrack

- **WHEN** the user converts a video to Opus
- **THEN** the output is an Opus file with the video's audio and the source's duration

#### Scenario: FLAC to MP3 with cover art

- **WHEN** the user converts a tagged FLAC with cover art to MP3
- **THEN** the MP3 has the source's tags and cover art

### Requirement: Remux without re-encoding

The converter SHALL offer a remux, marked lossless, when the first video stream and every audio
stream fit the target container. Remux SHALL copy those streams unchanged. It SHALL be offered but
not selected by default, and SHALL list any stream it leaves out. When the streams do not fit, no
remux SHALL be offered for that container.

#### Scenario: MKV to MP4 remux

- **WHEN** the source is an MKV with H.264 video and AAC audio and the target is MP4
- **THEN** a lossless remux is offered
- **AND** choosing it writes an MP4 whose video and audio are copied unchanged

#### Scenario: Codecs that do not fit

- **WHEN** the source is an MKV with VP9 video and the target is MP4 with H.264
- **THEN** no remux is offered for that target

### Requirement: Encoder availability

The converter SHALL check which encoders work on this computer and SHALL show every encoder, with
any that cannot be used disabled and the reason shown. These are:

- operating-system encoders that are missing or fail their check;
- encoders that do not suit the source, such as an 8-bit-only encoder for a 10-bit source.

An inconclusive check, because the encoder was busy or timed out, SHALL be shown with a way to
check again. When no MP4 encoder works, the converter SHALL point to WebM.

#### Scenario: No H.264 encoder

- **WHEN** this computer has no working H.264 encoder
- **THEN** H.264 is shown disabled with a reason naming the missing system encoder
- **AND** the converter points to WebM

#### Scenario: Encoder busy

- **WHEN** the H.264 check was inconclusive because the encoder was busy
- **THEN** H.264 shows that reason and a "Check again" action that runs the check again

### Requirement: Output folder and name

Output SHALL go to the source's folder unless the user chooses another, with a name defaulting to
the source's name and the new extension. When that would be the source file itself, the default
name SHALL get " (converted)". The folder SHALL exist and be writable, or the converter SHALL say
so and write nothing.

#### Scenario: Same format in the same folder

- **WHEN** the user converts "clip.mkv" to MKV in its own folder
- **THEN** the default output name is "clip (converted).mkv"

### Requirement: The source file is never overwritten

The converter SHALL refuse any output that is the source file itself, including names that differ
only in letter case, before writing and again when the file is placed, even if the user confirmed
replacing an existing file.

#### Scenario: Source chosen as the output

- **WHEN** the user names the output exactly like the source, in the source's folder, and confirms replacement
- **THEN** the converter says the conversion would overwrite the source and the source is unchanged

### Requirement: Existing files are replaced only after confirmation

When the output name already exists, the converter SHALL ask whether to replace it or go back. A
file that appears at the output name after that confirmation SHALL NOT be replaced.

#### Scenario: Confirm replacement

- **WHEN** the output name exists and the user starts the conversion
- **THEN** the converter asks whether to replace it or go back
- **AND** going back writes nothing

### Requirement: No partial files

A cancelled or failed conversion SHALL leave no partially written file, and the converter SHALL
say what happened. Temporary files left by an earlier crash of the app SHALL be removed the next
time it writes to that folder, once nothing has written to them for 10 minutes.

#### Scenario: Cancel a conversion

- **WHEN** the user cancels a conversion halfway
- **THEN** no output file and no temporary file remain

#### Scenario: Disk becomes full

- **WHEN** writing fails because the disk is full
- **THEN** no partial file remains and the converter says the disk is full

### Requirement: Progress, cancel and result

While converting, the converter SHALL show the percentage and offer cancel. Afterwards it SHALL show
the output's size and duration and offer to open its folder.

#### Scenario: Conversion finished

- **WHEN** a conversion finishes
- **THEN** the converter shows the output file's size and duration and offers to open its folder

### Requirement: Specific error messages

The converter SHALL show a specific, actionable message for each failure: file not found, not
readable as media, video engine unavailable (with its reason), engine failure, encoder failed on
this file, folder not writable, disk full, output would overwrite the source, and name conflict.

#### Scenario: Encoder fails on this file

- **WHEN** an operating-system encoder that passed its check fails during the conversion
- **THEN** the converter says the encoder failed on this file and suggests WebM

### Requirement: Keyboard operation

Every converter action SHALL be reachable with the keyboard alone, and a disabled option's reason
SHALL be available to assistive technology.

#### Scenario: Convert with the keyboard only

- **WHEN** a user operating only the keyboard opens a file, chooses WebM and starts the conversion
- **THEN** the conversion runs and writes the file
