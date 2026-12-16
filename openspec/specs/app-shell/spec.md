# app-shell Specification

## Purpose

The app shell is the frame around every tool: it lists the tools by category, moves the user
between them, follows the system theme, credits third-party software, and reports whether the
bundled media engine can run.

## Requirements

### Requirement: Tool catalogue grouped by category

The app SHALL show a catalogue of every available tool, grouped by category, with each tool's
name and a one-line description. Multimedia SHALL be the first category and SHALL contain the
MP3 Splitter, the Video Splitter and the Media Converter.

#### Scenario: Catalogue on launch

- **WHEN** the user launches the app
- **THEN** the catalogue is shown
- **AND** it lists the category "Multimedia" containing "MP3 Splitter", "Video Splitter" and "Media Converter", each with its description

### Requirement: Navigate between catalogue and tools

The app SHALL let the user open any tool from the catalogue or from a sidebar that lists the
categories and their tools, SHALL indicate which tool is open, and SHALL let the user return to
the catalogue.

#### Scenario: Open a tool from the catalogue

- **WHEN** the user selects "MP3 Splitter" in the catalogue
- **THEN** the MP3 Splitter opens
- **AND** the sidebar marks "MP3 Splitter" as the current tool

#### Scenario: Open a tool from the sidebar

- **WHEN** the user selects "MP3 Splitter" in the sidebar while the catalogue is shown
- **THEN** the MP3 Splitter opens

#### Scenario: Return to the catalogue

- **WHEN** a tool is open and the user chooses to go back to the catalogue
- **THEN** the catalogue is shown

### Requirement: Keyboard navigation

Every navigation action in the shell SHALL be reachable with the keyboard alone, with a visible
focus indicator on the focused element.

#### Scenario: Open a tool with the keyboard

- **WHEN** the user moves focus to "MP3 Splitter" with the Tab key and presses Enter
- **THEN** the MP3 Splitter opens
- **AND** the focused element was visibly marked before Enter was pressed

### Requirement: Theme follows the operating system

The app SHALL use a light theme when the operating system is set to light appearance and a dark
theme when it is set to dark, and SHALL switch while running when the setting changes. The app
SHALL NOT offer its own theme switch.

#### Scenario: Dark system appearance

- **WHEN** the operating system appearance is dark and the user launches the app
- **THEN** the app is shown in the dark theme

#### Scenario: Appearance changes while running

- **WHEN** the app is running in the light theme and the user switches the operating system to dark
- **THEN** the app changes to the dark theme without a restart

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

### Requirement: Offline operation

The app SHALL work without a network connection and SHALL NOT load fonts, scripts, styles or
other content from the network.

#### Scenario: No network connection

- **WHEN** the computer has no network connection and the user launches the app
- **THEN** the catalogue, the tools and the About dialog work and look as they do online
