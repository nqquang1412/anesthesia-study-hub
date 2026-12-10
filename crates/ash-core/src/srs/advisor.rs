use serde::{Deserialize, Serialize};

use crate::srs::fsrs5::SrsRating;

/// Hard ceiling (5 minutes) on tracked active focus per question to prevent AFK spikes.
pub const MAX_ACTIVE_FOCUS_MS: i64 = 300_000;

/// Minimum active focus duration (1.5 seconds) required before recommending `Easy`.
pub const MIN_EASY_FOCUS_MS: i64 = 1_500;

const BASE_EASY_MAX_FOCUS_MS: i64 = 12_000;
const EASY_MS_PER_STEM_CHAR: i64 = 40;
const BASE_SLOW_RECALL_MS: i64 = 45_000;
const SLOW_MS_PER_STEM_CHAR: i64 = 60;
const MAX_STEM_LEN_FOR_BUDGET: usize = 4_000;

/// Clamps raw focus milliseconds into `0..=MAX_ACTIVE_FOCUS_MS` to match SQLite constraints.
pub fn clamp_active_focus_ms(raw_ms: i64) -> i64 {
    raw_ms.clamp(0, MAX_ACTIVE_FOCUS_MS)
}

/// Pause-safe stopwatch tracking active question focus up to [`MAX_ACTIVE_FOCUS_MS`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct QuestionFocusStopwatch {
    accumulated_ms: i64,
    running_since_ms: Option<i64>,
}

impl QuestionFocusStopwatch {
    /// Creates a stopped stopwatch at `0 ms`.
    pub const fn new() -> Self {
        Self {
            accumulated_ms: 0,
            running_since_ms: None,
        }
    }

    /// Starts or resumes the stopwatch at `now_ms`. Calling while running is a no-op.
    pub fn start(&mut self, now_ms: i64) {
        if self.running_since_ms.is_none() {
            self.running_since_ms = Some(now_ms);
        }
    }

    /// Pauses the stopwatch at `now_ms`, accumulating elapsed focus time up to the cap.
    pub fn pause(&mut self, now_ms: i64) {
        if let Some(started_ms) = self.running_since_ms.take() {
            let delta = now_ms.saturating_sub(started_ms).max(0);
            self.accumulated_ms = clamp_active_focus_ms(self.accumulated_ms.saturating_add(delta));
        }
    }

    /// Returns total accumulated focus milliseconds as of `now_ms`, clamped to `[0, 300_000]`.
    pub fn elapsed_ms(&self, now_ms: i64) -> i64 {
        let running_delta = self
            .running_since_ms
            .map(|started_ms| now_ms.saturating_sub(started_ms).max(0))
            .unwrap_or(0);
        clamp_active_focus_ms(self.accumulated_ms.saturating_add(running_delta))
    }

    /// Resets accumulated time and stops the stopwatch.
    pub fn reset(&mut self) {
        self.accumulated_ms = 0;
        self.running_since_ms = None;
    }
}

/// Inputs used to suggest an initial FSRS-5 rating for a QBank attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingAdvisorInput {
    pub is_correct: bool,
    pub is_unanswered: bool,
    pub was_flagged: bool,
    pub active_focus_ms: i64,
    pub stem_char_len: usize,
}

/// Suggested FSRS-5 rating and machine-readable rationale code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingAdvice {
    pub rating: SrsRating,
    pub reason_code: &'static str,
}

/// Suggests an FSRS-5 rating from QBank accuracy, flagging, stem length, and focus time.
pub fn advise_qbank_rating(input: RatingAdvisorInput) -> RatingAdvice {
    if input.is_unanswered {
        return RatingAdvice {
            rating: SrsRating::Again,
            reason_code: "unanswered",
        };
    }

    if !input.is_correct {
        return RatingAdvice {
            rating: SrsRating::Again,
            reason_code: "incorrect",
        };
    }

    if input.was_flagged {
        return RatingAdvice {
            rating: SrsRating::Hard,
            reason_code: "flagged_correct",
        };
    }

    let focus_ms = clamp_active_focus_ms(input.active_focus_ms);
    if focus_ms < MIN_EASY_FOCUS_MS {
        return RatingAdvice {
            rating: SrsRating::Good,
            reason_code: "too_fast_for_easy",
        };
    }

    let bounded_stem_len = input.stem_char_len.min(MAX_STEM_LEN_FOR_BUDGET) as i64;
    let easy_max_ms = BASE_EASY_MAX_FOCUS_MS + bounded_stem_len * EASY_MS_PER_STEM_CHAR;
    if focus_ms <= easy_max_ms {
        return RatingAdvice {
            rating: SrsRating::Easy,
            reason_code: "fast_confident_recall",
        };
    }

    let slow_threshold_ms =
        (BASE_SLOW_RECALL_MS + bounded_stem_len * SLOW_MS_PER_STEM_CHAR).min(MAX_ACTIVE_FOCUS_MS);
    if focus_ms >= slow_threshold_ms {
        return RatingAdvice {
            rating: SrsRating::Hard,
            reason_code: "slow_recall",
        };
    }

    RatingAdvice {
        rating: SrsRating::Good,
        reason_code: "standard_correct",
    }
}
