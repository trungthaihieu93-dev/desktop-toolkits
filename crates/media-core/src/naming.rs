//! Output file names: the naming template, and making names safe and unique on Windows, macOS
//! and Linux.

use std::collections::HashSet;

use unicode_normalization::UnicodeNormalization;

use crate::error::{MediaError, Result};

/// Tokens the template understands, in the order the UI lists them.
pub const TOKENS: [&str; 7] = [
    "name", "title", "artist", "album", "index", "count", "start",
];

/// Longest file name stem in bytes, leaving room for a de-duplication suffix and an extension
/// within the common 255-byte file name limit.
const MAX_STEM_BYTES: usize = 200;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Part {
    Text(String),
    Name,
    Title,
    Artist,
    Album,
    Index { width: usize },
    Count,
    Start,
}

/// A parsed naming template such as `{name} - {index:02}`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Template {
    parts: Vec<Part>,
}

/// Values for one segment's name.
#[derive(Debug, Clone, Default)]
pub struct NameContext<'a> {
    /// Source file name without extension.
    pub name: &'a str,
    pub title: Option<&'a str>,
    pub artist: Option<&'a str>,
    pub album: Option<&'a str>,
    /// 1-based segment number.
    pub index: usize,
    pub count: usize,
    pub start_secs: f64,
}

impl Template {
    pub fn parse(text: &str) -> Result<Self> {
        let mut parts = Vec::new();
        let mut literal = String::new();
        let mut rest = text;
        while let Some(open) = rest.find(['{', '}']) {
            if rest[open..].starts_with('}') {
                return Err(MediaError::InvalidTemplate(
                    "a closing brace has no opening brace".into(),
                ));
            }
            literal.push_str(&rest[..open]);
            let after = &rest[open + 1..];
            let close = after.find('}').ok_or_else(|| {
                MediaError::InvalidTemplate("an opening brace has no closing brace".into())
            })?;
            if !literal.is_empty() {
                parts.push(Part::Text(std::mem::take(&mut literal)));
            }
            parts.push(parse_token(&after[..close])?);
            rest = &after[close + 1..];
        }
        literal.push_str(rest);
        if !literal.is_empty() {
            parts.push(Part::Text(literal));
        }
        if parts.is_empty() {
            return Err(MediaError::InvalidTemplate("the template is empty".into()));
        }
        Ok(Self { parts })
    }

    /// Renders the raw stem. Use [`unique_file_names`] to get safe, unique file names.
    pub fn render(&self, ctx: &NameContext<'_>) -> String {
        let mut out = String::new();
        for part in &self.parts {
            match part {
                Part::Text(text) => out.push_str(text),
                Part::Name => out.push_str(ctx.name),
                Part::Title => out.push_str(ctx.title.unwrap_or_default()),
                Part::Artist => out.push_str(ctx.artist.unwrap_or_default()),
                Part::Album => out.push_str(ctx.album.unwrap_or_default()),
                Part::Index { width } => out.push_str(&format!("{:0width$}", ctx.index)),
                Part::Count => out.push_str(&ctx.count.to_string()),
                Part::Start => out.push_str(&clock_for_file_name(ctx.start_secs)),
            }
        }
        out
    }
}

fn parse_token(token: &str) -> Result<Part> {
    let (key, format) = match token.split_once(':') {
        Some((key, format)) => (key, Some(format)),
        None => (token, None),
    };
    let part = match key {
        "name" => Part::Name,
        "title" => Part::Title,
        "artist" => Part::Artist,
        "album" => Part::Album,
        "count" => Part::Count,
        "start" => Part::Start,
        "index" => {
            let width = match format {
                None => 1,
                Some(f)
                    if !f.is_empty() && f.len() <= 2 && f.bytes().all(|b| b.is_ascii_digit()) =>
                {
                    f.parse().unwrap_or(1)
                }
                Some(f) => {
                    return Err(MediaError::InvalidTemplate(format!(
                        "{{index:{f}}} needs a padding width such as {{index:02}}"
                    )));
                }
            };
            return Ok(Part::Index { width });
        }
        other => {
            return Err(MediaError::InvalidTemplate(format!(
                "unknown token {{{other}}}; use one of: {}",
                TOKENS.map(|t| format!("{{{t}}}")).join(" ")
            )));
        }
    };
    if let Some(f) = format {
        return Err(MediaError::InvalidTemplate(format!(
            "{{{key}:{f}}} does not take a format"
        )));
    }
    Ok(part)
}

/// `HH-MM-SS`, safe in file names on every system.
fn clock_for_file_name(secs: f64) -> String {
    let total = secs.max(0.0).floor() as u64;
    format!(
        "{:02}-{:02}-{:02}",
        total / 3600,
        (total / 60) % 60,
        total % 60
    )
}

/// Makes `stem` a single valid file name stem on Windows, macOS and Linux.
pub fn sanitize_stem(stem: &str) -> String {
    let mut out: String = stem
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    // Windows drops trailing dots and spaces, which would change the name.
    let trimmed_len = out.trim_end_matches(['.', ' ']).len();
    out.truncate(trimmed_len);
    let trimmed_start = out.len() - out.trim_start_matches(' ').len();
    out.drain(..trimmed_start);
    if out.is_empty() || out.chars().all(|c| c == '.') {
        out = "segment".into();
    }
    if is_windows_reserved(&out) {
        // Windows reserves the base name with any extension, so mark the base itself.
        let base_end = out.find('.').unwrap_or(out.len());
        out.insert(base_end, '_');
    }
    truncate_bytes(&mut out, MAX_STEM_BYTES);
    out
}

fn is_windows_reserved(stem: &str) -> bool {
    let base = stem
        .split('.')
        .next()
        .unwrap_or(stem)
        .trim_end()
        .to_ascii_uppercase();
    matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((base.starts_with("COM") || base.starts_with("LPT"))
            && base.len() == 4
            && base.as_bytes()[3].is_ascii_digit()
            && base.as_bytes()[3] != b'0')
}

fn truncate_bytes(s: &mut String, max: usize) {
    if s.len() <= max {
        return;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s.truncate(end);
    let trimmed = s.trim_end_matches(['.', ' ']).len();
    s.truncate(trimmed);
}

/// The key two names collide on: case-insensitive and Unicode-normalised, as on Windows and
/// default macOS volumes.
pub(crate) fn collision_key(file_name: &str) -> String {
    file_name.nfc().collect::<String>().to_lowercase()
}

/// Sanitises raw stems and makes them unique (ignoring case), returning `stem.<extension>` file
/// names.
pub fn unique_file_names(raw_stems: &[String], extension: &str) -> Vec<String> {
    let mut taken = HashSet::new();
    raw_stems
        .iter()
        .map(|raw| {
            let stem = sanitize_stem(raw);
            let mut candidate = format!("{stem}.{extension}");
            let mut n = 2;
            while !taken.insert(collision_key(&candidate)) {
                candidate = format!("{stem} ({n}).{extension}");
                n += 1;
            }
            candidate
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(index: usize) -> NameContext<'static> {
        NameContext {
            name: "concert",
            title: Some("Harbour Session"),
            artist: Some("Night Owls"),
            album: None,
            index,
            count: 12,
            start_secs: 3_725.4,
        }
    }

    #[test]
    fn renders_every_token() {
        let t =
            Template::parse("{name}|{title}|{artist}|{album}|{index}|{index:03}|{count}|{start}")
                .unwrap();
        assert_eq!(
            t.render(&ctx(7)),
            "concert|Harbour Session|Night Owls||7|007|12|01-02-05"
        );
    }

    #[test]
    fn previews_the_spec_example() {
        let t = Template::parse("{name} - {index:02}").unwrap();
        let stems: Vec<String> = (1..=3)
            .map(|i| t.render(&NameContext { count: 3, ..ctx(i) }))
            .collect();
        assert_eq!(
            unique_file_names(&stems, "mp3"),
            vec!["concert - 01.mp3", "concert - 02.mp3", "concert - 03.mp3"]
        );
    }

    #[test]
    fn rejects_bad_templates() {
        for bad in [
            "{genre}",
            "{name",
            "name}",
            "",
            "{index:x}",
            "{index:123}",
            "{name:02}",
        ] {
            assert!(
                matches!(Template::parse(bad), Err(MediaError::InvalidTemplate(_))),
                "{bad} should be rejected"
            );
        }
        let Err(MediaError::InvalidTemplate(message)) = Template::parse("{name} {genre}") else {
            panic!("expected an invalid template error");
        };
        assert!(message.contains("{genre}") && message.contains("{start}"));
    }

    #[test]
    fn sanitises_separators_and_parent_references() {
        assert_eq!(sanitize_stem("../../evil"), ".._.._evil");
        assert_eq!(sanitize_stem("a/b\\c"), "a_b_c");
        assert_eq!(sanitize_stem(".."), "segment");
        assert_eq!(sanitize_stem("  "), "segment");
        assert_eq!(
            sanitize_stem("what? <now>: \"yes\" | no*"),
            "what_ _now__ _yes_ _ no_"
        );
        assert_eq!(sanitize_stem("tab\there"), "tab_here");
        assert_eq!(sanitize_stem("ends with dots..."), "ends with dots");
    }

    #[test]
    fn avoids_windows_reserved_names() {
        for (raw, safe) in [
            ("CON", "CON_"),
            ("con", "con_"),
            ("Com1", "Com1_"),
            ("LPT9.x", "LPT9_.x"),
            ("COM0", "COM0"),
            ("CONCERT", "CONCERT"),
        ] {
            assert_eq!(sanitize_stem(raw), safe, "{raw}");
        }
    }

    #[test]
    fn limits_long_names_at_a_character_boundary() {
        let long = "é".repeat(150);
        let stem = sanitize_stem(&long);
        assert!(stem.len() <= MAX_STEM_BYTES);
        assert!(stem.chars().all(|c| c == 'é'));
    }

    #[test]
    fn makes_names_unique_ignoring_case_and_normalisation() {
        let names = unique_file_names(
            &[
                "Intro".into(),
                "intro".into(),
                "INTRO".into(),
                "Cafe\u{301}".into(),
                "Caf\u{e9}".into(),
            ],
            "mp3",
        );
        assert_eq!(
            names,
            vec![
                "Intro.mp3",
                "intro (2).mp3",
                "INTRO (3).mp3",
                "Cafe\u{301}.mp3",
                "Caf\u{e9} (2).mp3"
            ]
        );
    }
}
