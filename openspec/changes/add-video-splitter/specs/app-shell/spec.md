## MODIFIED Requirements

### Requirement: Tool catalogue grouped by category

The app SHALL show a catalogue of every available tool, grouped by category, with each tool's
name and a one-line description. Multimedia SHALL be the first category and SHALL contain the
MP3 Splitter, the Video Splitter and the Media Converter.

#### Scenario: Catalogue on launch

- **WHEN** the user launches the app
- **THEN** the catalogue is shown
- **AND** it lists the category "Multimedia" containing "MP3 Splitter", "Video Splitter" and "Media Converter", each with its description

### Requirement: About dialog with third-party notices

The app SHALL provide an About dialog that shows the product name, its version, and a credit for
each bundled media engine and the libraries it contains, with their licences. Each media engine
SHALL link to the exact source code used for its build.

#### Scenario: Open the About dialog

- **WHEN** the user opens the About dialog
- **THEN** it shows "Desktop Toolkits" and the app version
- **AND** it credits FFmpeg, shows the LGPL licence text, and links to the source of the audio engine and of the video engine
- **AND** it credits each library bundled in the video engine with its licence

### Requirement: Media engine availability

At startup the app SHALL check each bundled media engine separately. A tool SHALL be disabled only
when the engine it needs cannot run. The message SHALL explain why:

- when an engine is missing or broken, the message suggests reinstalling;
- when a system library the engine needs is missing, the message names that library.

A slow or failing check of one engine SHALL NOT delay or disable tools that use another engine.
The app SHALL NOT use a media engine installed elsewhere on the system.

#### Scenario: Engine available

- **WHEN** both bundled media engines run at startup
- **THEN** all tools in the catalogue are enabled

#### Scenario: Engine missing

- **WHEN** the audio media engine is missing or cannot run at startup
- **THEN** the app shows that the media engine is unavailable and suggests reinstalling
- **AND** the MP3 Splitter cannot be opened
- **AND** no other media engine on the system is used

#### Scenario: Video engine needs a system library

- **WHEN** the video media engine cannot start because a system library it needs is missing
- **THEN** the Video Splitter and the Media Converter are disabled with a message naming the missing library
- **AND** the MP3 Splitter can still be opened and used

#### Scenario: Video engine slow to start

- **WHEN** the video media engine's check is still running or never finishes
- **THEN** the MP3 Splitter is enabled as soon as the audio engine's check succeeds
