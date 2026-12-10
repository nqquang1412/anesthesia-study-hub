use std::collections::HashSet;

use serde::{Deserialize, Serialize};

/// Scheduler identifier persisted in `srs_cards` and `srs_review_logs`.
pub const FSRS5_SCHEDULER_VERSION: &str = "fsrs-5";

/// Default 19-parameter FSRS-5 weights.
pub const DEFAULT_FSRS5_WEIGHTS: [f64; 19] = [
    0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
    1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

/// Default target recall probability at scheduled review due time.
pub const DEFAULT_DESIRED_RETENTION: f64 = 0.9;

/// Maximum scheduled interval in days (100 years).
pub const MAX_INTERVAL_DAYS: i64 = 36_500;

/// Intra-day learning/relearning delay (10 minutes in milliseconds).
pub const RELEARN_DELAY_MS: i64 = 10 * 60 * 1000;

const MS_PER_DAY: i64 = 86_400_000;
const MS_PER_DAY_F64: f64 = 86_400_000.0;
const FSRS5_DECAY: f64 = -0.5;
const FSRS5_FACTOR: f64 = 19.0 / 81.0;
const MIN_STABILITY: f64 = 0.01;
const MAX_STABILITY: f64 = 1_000_000.0;
const MIN_DIFFICULTY: f64 = 1.0;
const MAX_DIFFICULTY: f64 = 10.0;

/// FSRS-5 discrete review rating (`1 = Again`, `2 = Hard`, `3 = Good`, `4 = Easy`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(i32)]
pub enum SrsRating {
    Again = 1,
    Hard = 2,
    Good = 3,
    Easy = 4,
}

impl SrsRating {
    /// Parses an integer SQLite rating (`1..=4`).
    pub const fn from_i32(value: i32) -> Option<Self> {
        match value {
            1 => Some(Self::Again),
            2 => Some(Self::Hard),
            3 => Some(Self::Good),
            4 => Some(Self::Easy),
            _ => None,
        }
    }

    /// Returns the integer code (`1..=4`) stored in SQLite.
    pub const fn as_i32(self) -> i32 {
        self as i32
    }
}

/// FSRS-5 card lifecycle state stored in `srs_cards.state`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SrsCardStateKind {
    New,
    Learning,
    Review,
    Relearning,
}

impl SrsCardStateKind {
    /// Returns the lowercase database string representation.
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Learning => "learning",
            Self::Review => "review",
            Self::Relearning => "relearning",
        }
    }

    /// Parses the lowercase database string representation.
    pub fn from_db_str(raw: &str) -> Option<Self> {
        match raw {
            "new" => Some(Self::New),
            "learning" => Some(Self::Learning),
            "review" => Some(Self::Review),
            "relearning" => Some(Self::Relearning),
            _ => None,
        }
    }
}

/// Pure memory-scheduling state for one FSRS-5 card.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsrsState {
    pub state: SrsCardStateKind,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: f64,
    pub scheduled_days: i64,
    pub due_epoch_ms: i64,
    pub last_review_epoch_ms: Option<i64>,
    pub reps: i64,
    pub lapses: i64,
}

impl FsrsState {
    /// Creates an unreviewed `New` state due immediately at `created_ms`.
    pub fn new(created_ms: i64) -> Self {
        Self {
            state: SrsCardStateKind::New,
            stability: 0.0,
            difficulty: 0.0,
            elapsed_days: 0.0,
            scheduled_days: 0,
            due_epoch_ms: created_ms.max(0),
            last_review_epoch_ms: None,
            reps: 0,
            lapses: 0,
        }
    }
}

/// Transition result returned by [`FsrsEngine::step`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FsrsStepOutcome {
    pub before: FsrsState,
    pub after: FsrsState,
    pub rating: SrsRating,
    pub elapsed_days: f64,
    pub scheduled_days: i64,
    pub due_epoch_ms: i64,
}

/// Preview of the next review interval for a single rating button.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RatingIntervalPreview {
    pub rating: i32,
    pub scheduled_days: i64,
    pub due_epoch_ms: i64,
    pub label_vi: String,
}

/// Minimal append-only review log entry needed for deterministic [`FsrsEngine::replay`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayLogEntry {
    pub id: String,
    pub supersedes_log_id: Option<String>,
    pub rating: SrsRating,
    pub review_epoch_ms: i64,
}

/// Formats a scheduled day count into a concise clinical Vietnamese interval label.
pub fn format_interval_label_vi(scheduled_days: i64) -> String {
    if scheduled_days <= 0 {
        "10 phút".to_string()
    } else if scheduled_days < 30 {
        format!("{scheduled_days} ngày")
    } else if scheduled_days < 365 {
        let months = ((scheduled_days as f64) / 30.0).round().max(1.0) as i64;
        format!("{months} tháng")
    } else {
        let years = ((scheduled_days as f64) / 365.0).round().max(1.0) as i64;
        format!("{years} năm")
    }
}

/// Pure-Rust FSRS-5 spaced repetition scheduler.
#[derive(Debug, Clone, PartialEq)]
pub struct FsrsEngine {
    pub weights: [f64; 19],
    pub desired_retention: f64,
}

impl Default for FsrsEngine {
    fn default() -> Self {
        Self::default_v5()
    }
}

impl FsrsEngine {
    /// Constructs an engine with default FSRS-5 weights and `0.9` desired retention.
    pub const fn default_v5() -> Self {
        Self {
            weights: DEFAULT_FSRS5_WEIGHTS,
            desired_retention: DEFAULT_DESIRED_RETENTION,
        }
    }

    /// Advances `current` by one review at `review_epoch_ms` with `rating`.
    pub fn step(
        &self,
        current: &FsrsState,
        rating: SrsRating,
        review_epoch_ms: i64,
    ) -> FsrsStepOutcome {
        let review_ms = review_epoch_ms.max(0);
        let elapsed_days = match (current.state, current.last_review_epoch_ms) {
            (SrsCardStateKind::New, _) | (_, None) => 0.0,
            (_, Some(prev_ms)) => (review_ms.saturating_sub(prev_ms).max(0) as f64) / MS_PER_DAY_F64,
        };

        let (next_stability, next_difficulty) =
            self.compute_next_memory(current, rating, elapsed_days);

        let next_state = match (current.state, rating) {
            (SrsCardStateKind::New | SrsCardStateKind::Learning, SrsRating::Again | SrsRating::Hard) => {
                SrsCardStateKind::Learning
            }
            (SrsCardStateKind::Review | SrsCardStateKind::Relearning, SrsRating::Again) => {
                SrsCardStateKind::Relearning
            }
            (SrsCardStateKind::Relearning, SrsRating::Hard) => SrsCardStateKind::Relearning,
            (SrsCardStateKind::Review, SrsRating::Hard) => SrsCardStateKind::Review,
            (_, SrsRating::Good | SrsRating::Easy) => SrsCardStateKind::Review,
        };

        let scheduled_days = match rating {
            SrsRating::Again => 0,
            SrsRating::Hard => {
                let days = self.next_interval(next_stability);
                if next_state == SrsCardStateKind::Review {
                    days.max(1)
                } else {
                    days
                }
            }
            SrsRating::Good => {
                let raw_good = self.next_interval(next_stability).max(1);
                if current.state == SrsCardStateKind::Review {
                    let (hard_s, _) =
                        self.compute_next_memory(current, SrsRating::Hard, elapsed_days);
                    let hard_days = self.next_interval(hard_s).max(1);
                    raw_good.max(hard_days)
                } else {
                    raw_good
                }
            }
            SrsRating::Easy => {
                let (good_s, _) =
                    self.compute_next_memory(current, SrsRating::Good, elapsed_days);
                let mut good_days = self.next_interval(good_s).max(1);
                if current.state == SrsCardStateKind::Review {
                    let (hard_s, _) =
                        self.compute_next_memory(current, SrsRating::Hard, elapsed_days);
                    good_days = good_days.max(self.next_interval(hard_s).max(1));
                }
                self.next_interval(next_stability)
                    .max(good_days.saturating_add(1))
                    .min(MAX_INTERVAL_DAYS)
            }
        };

        let due_epoch_ms = if scheduled_days == 0 {
            review_ms.saturating_add(RELEARN_DELAY_MS)
        } else {
            review_ms.saturating_add(scheduled_days.saturating_mul(MS_PER_DAY))
        };

        let next_reps = current.reps.saturating_add(1);
        let next_lapses =
            if current.state == SrsCardStateKind::Review && rating == SrsRating::Again {
                current.lapses.saturating_add(1)
            } else {
                current.lapses
            };

        let after = FsrsState {
            state: next_state,
            stability: next_stability,
            difficulty: next_difficulty,
            elapsed_days,
            scheduled_days,
            due_epoch_ms,
            last_review_epoch_ms: Some(review_ms),
            reps: next_reps,
            lapses: next_lapses,
        };

        FsrsStepOutcome {
            before: current.clone(),
            after,
            rating,
            elapsed_days,
            scheduled_days,
            due_epoch_ms,
        }
    }

    /// Computes interval previews for `[Again, Hard, Good, Easy]` at `now_epoch_ms`.
    pub fn preview_intervals(
        &self,
        current: &FsrsState,
        now_epoch_ms: i64,
    ) -> [RatingIntervalPreview; 4] {
        const RATINGS: [SrsRating; 4] = [
            SrsRating::Again,
            SrsRating::Hard,
            SrsRating::Good,
            SrsRating::Easy,
        ];
        RATINGS.map(|rating| {
            let outcome = self.step(current, rating, now_epoch_ms);
            RatingIntervalPreview {
                rating: rating.as_i32(),
                scheduled_days: outcome.scheduled_days,
                due_epoch_ms: outcome.due_epoch_ms,
                label_vi: format_interval_label_vi(outcome.scheduled_days),
            }
        })
    }

    /// Deterministically replays active (non-superseded) review logs in chronological order.
    pub fn replay(&self, initial_created_ms: i64, logs: &[ReplayLogEntry]) -> FsrsState {
        let superseded_ids: HashSet<&str> = logs
            .iter()
            .filter_map(|entry| entry.supersedes_log_id.as_deref())
            .collect();

        let mut active: Vec<&ReplayLogEntry> = logs
            .iter()
            .filter(|entry| !superseded_ids.contains(entry.id.as_str()))
            .collect();

        active.sort_by(|a, b| {
            a.review_epoch_ms
                .cmp(&b.review_epoch_ms)
                .then_with(|| a.id.cmp(&b.id))
        });

        let mut state = FsrsState::new(initial_created_ms);
        for entry in active {
            state = self.step(&state, entry.rating, entry.review_epoch_ms).after;
        }
        state
    }

    fn compute_next_memory(
        &self,
        current: &FsrsState,
        rating: SrsRating,
        elapsed_days: f64,
    ) -> (f64, f64) {
        if current.state == SrsCardStateKind::New
            || current.last_review_epoch_ms.is_none()
            || !current.stability.is_finite()
            || current.stability <= 0.0
        {
            return (self.init_stability(rating), self.init_difficulty(rating));
        }

        let safe_stability = Self::sanitize_stability(current.stability, MIN_STABILITY);
        let safe_difficulty = self.sanitize_difficulty(current.difficulty);
        let next_d = self.next_difficulty(safe_difficulty, rating);
        let next_s = if elapsed_days < 1.0 {
            self.short_term_stability(safe_stability, rating)
        } else {
            let retrievability = Self::forgetting_curve(elapsed_days, safe_stability);
            match rating {
                SrsRating::Again => {
                    self.next_forget_stability(safe_difficulty, safe_stability, retrievability)
                }
                SrsRating::Hard | SrsRating::Good | SrsRating::Easy => self.next_recall_stability(
                    safe_difficulty,
                    safe_stability,
                    retrievability,
                    rating,
                ),
            }
        };

        (next_s, next_d)
    }

    fn weight(&self, idx: usize) -> f64 {
        let w = self.weights[idx];
        if w.is_finite() {
            w
        } else {
            DEFAULT_FSRS5_WEIGHTS[idx]
        }
    }

    fn sanitize_stability(raw: f64, fallback: f64) -> f64 {
        if raw.is_finite() {
            raw.clamp(MIN_STABILITY, MAX_STABILITY)
        } else if fallback.is_finite() {
            fallback.clamp(MIN_STABILITY, MAX_STABILITY)
        } else {
            MIN_STABILITY
        }
    }

    fn sanitize_difficulty(&self, difficulty: f64) -> f64 {
        if difficulty.is_finite() {
            difficulty.clamp(MIN_DIFFICULTY, MAX_DIFFICULTY)
        } else {
            self.init_difficulty(SrsRating::Good)
        }
    }

    fn forgetting_curve(elapsed_days: f64, stability: f64) -> f64 {
        let s = Self::sanitize_stability(stability, MIN_STABILITY);
        let t = if elapsed_days.is_finite() {
            elapsed_days.max(0.0)
        } else {
            0.0
        };
        let r = (1.0 + FSRS5_FACTOR * (t / s)).powf(FSRS5_DECAY);
        if r.is_finite() {
            r.clamp(0.0, 1.0)
        } else {
            0.0
        }
    }

    fn init_stability(&self, rating: SrsRating) -> f64 {
        let idx = (rating.as_i32() - 1) as usize;
        Self::sanitize_stability(self.weight(idx), DEFAULT_FSRS5_WEIGHTS[idx])
    }

    fn init_difficulty(&self, rating: SrsRating) -> f64 {
        let g = f64::from(rating.as_i32());
        let raw = self.weight(4) - (self.weight(5) * (g - 1.0)).exp() + 1.0;
        if raw.is_finite() {
            raw.clamp(MIN_DIFFICULTY, MAX_DIFFICULTY)
        } else if raw.is_sign_negative() {
            MIN_DIFFICULTY
        } else {
            DEFAULT_FSRS5_WEIGHTS[4].clamp(MIN_DIFFICULTY, MAX_DIFFICULTY)
        }
    }

    fn next_difficulty(&self, difficulty: f64, rating: SrsRating) -> f64 {
        let d = self.sanitize_difficulty(difficulty);
        let g = f64::from(rating.as_i32());
        let delta_d = -self.weight(6) * (g - 3.0);
        // FSRS-5 applies linear damping toward max difficulty before mean reversion to D_0(4).
        let damped = d + delta_d * ((10.0 - d) / 9.0);
        let mean_reversion_target = self.init_difficulty(SrsRating::Easy);
        let w7 = self.weight(7);
        let reverted = w7 * mean_reversion_target + (1.0 - w7) * damped;
        if reverted.is_finite() {
            reverted.clamp(MIN_DIFFICULTY, MAX_DIFFICULTY)
        } else {
            d
        }
    }

    fn short_term_stability(&self, stability: f64, rating: SrsRating) -> f64 {
        let s = Self::sanitize_stability(stability, MIN_STABILITY);
        let g = f64::from(rating.as_i32());
        let factor = (self.weight(17) * (g - 3.0 + self.weight(18))).exp();
        Self::sanitize_stability(s * factor, s)
    }

    fn next_recall_stability(
        &self,
        difficulty: f64,
        stability: f64,
        retrievability: f64,
        rating: SrsRating,
    ) -> f64 {
        let d = self.sanitize_difficulty(difficulty);
        let s = Self::sanitize_stability(stability, MIN_STABILITY);
        let r = if retrievability.is_finite() {
            retrievability.clamp(0.0, 1.0)
        } else {
            0.0
        };
        let hard_penalty = if rating == SrsRating::Hard {
            self.weight(15)
        } else {
            1.0
        };
        let easy_bonus = if rating == SrsRating::Easy {
            self.weight(16)
        } else {
            1.0
        };
        let growth = self.weight(8).exp()
            * (11.0 - d)
            * s.powf(-self.weight(9))
            * ((self.weight(10) * (1.0 - r)).exp() - 1.0)
            * hard_penalty
            * easy_bonus
            + 1.0;
        Self::sanitize_stability(s * growth, s)
    }

    fn next_forget_stability(&self, difficulty: f64, stability: f64, retrievability: f64) -> f64 {
        let d = self.sanitize_difficulty(difficulty);
        let s = Self::sanitize_stability(stability, MIN_STABILITY);
        let r = if retrievability.is_finite() {
            retrievability.clamp(0.0, 1.0)
        } else {
            0.0
        };
        let raw = self.weight(11)
            * d.powf(-self.weight(12))
            * ((s + 1.0).powf(self.weight(13)) - 1.0)
            * (self.weight(14) * (1.0 - r)).exp();
        if raw.is_finite() {
            raw.min(s).clamp(MIN_STABILITY, MAX_STABILITY)
        } else {
            s
        }
    }

    fn next_interval(&self, stability: f64) -> i64 {
        let retention = if self.desired_retention.is_finite() {
            self.desired_retention.clamp(0.5, 0.99)
        } else {
            DEFAULT_DESIRED_RETENTION
        };
        let s = Self::sanitize_stability(stability, MIN_STABILITY);
        let factor_r = retention.powf(1.0 / FSRS5_DECAY) - 1.0;
        let raw = (s / FSRS5_FACTOR) * factor_r;
        if !raw.is_finite() || raw <= 0.0 {
            return 0;
        }
        (raw.round() as i64).clamp(0, MAX_INTERVAL_DAYS)
    }
}
