//! Process-local sessions. Only read pinned question revisions from the main connection.
use super::*;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PracticeAction {
    OpenItem {
        item_ordinal: i32,
    },
    UpdateDraft {
        item_ordinal: i32,
        selected_option_ordinal: Option<i32>,
        is_flagged: Option<bool>,
    },
    SubmitTutor {
        item_ordinal: i32,
        selected_option_ordinal: i32,
    },
    LockStep {
        item_ordinal: i32,
        selected_option_ordinal: i32,
    },
    ObserveClock,
    Pause,
    Resume,
    Finish,
    Abandon,
    Dismiss,
}

#[derive(Default)]
pub struct PracticeStore(Option<Practice>, pub(crate) Option<crate::studio::CardCram>);

struct Practice {
    row: SessionRow,
    items: Vec<SessionItemRow>,
    attempts: HashMap<i64, AttemptRow>,
}

type Result<T> = std::result::Result<T, StudySessionError>;

impl PracticeStore {
    pub fn is_open(&self) -> bool {
        self.0.is_some() || self.1.is_some()
    }

    /// Pure read-only check whether an unexpired in-progress Practice Exam is currently active.
    pub fn has_unexpired_exam_readonly(&self, now: i64) -> bool {
        let Some(p) = self.0.as_ref() else {
            return false;
        };
        if p.row.mode != StudyMode::Exam || p.row.status != StudySessionStatus::InProgress {
            return false;
        }
        let effective_now = now.max(p.row.last_observed_epoch_ms);
        !p.row.is_expired_at(effective_now)
    }

    pub fn open_session_count(&self) -> u64 {
        u64::from(self.0.as_ref().is_some_and(|p| p.row.status != StudySessionStatus::Submitted))
            + u64::from(self.1.is_some())
    }

    /// Feeds the complete in-memory `Practice` and `CardCram` state into a SHA-256 fingerprint
    /// without mutating either session or accessing the database (`5.7`, `T08`, `T27`).
    pub fn feed_fingerprint(&self, hasher: &mut sha2::Sha256) {
        use sha2::Digest as _;
        match &self.0 {
            None => hasher.update([0u8]),
            Some(p) => {
                hasher.update([1u8]);
                hasher.update((p.row.id.len() as u64).to_le_bytes());
                hasher.update(p.row.id.as_bytes());
                let mode = p.row.mode.as_db_str();
                hasher.update((mode.len() as u64).to_le_bytes());
                hasher.update(mode.as_bytes());
                let status = p.row.status.as_db_str();
                hasher.update((status.len() as u64).to_le_bytes());
                hasher.update(status.as_bytes());
                hasher.update(p.row.current_item_ordinal.to_le_bytes());
                hasher.update(p.row.answered_count.to_le_bytes());
                hasher.update(p.row.correct_count.to_le_bytes());
                hasher.update(p.row.incorrect_count.to_le_bytes());
                hasher.update((p.items.len() as u64).to_le_bytes());
                for item in &p.items {
                    hasher.update(item.item_ordinal.to_le_bytes());
                    match item.draft_option_ordinal {
                        None => hasher.update([0u8]),
                        Some(v) => {
                            hasher.update([1u8]);
                            hasher.update(v.to_le_bytes());
                        }
                    }
                    hasher.update([u8::from(item.is_flagged), u8::from(item.is_submitted)]);
                }
                let mut attempt_keys: Vec<_> = p.attempts.keys().copied().collect();
                attempt_keys.sort_unstable();
                hasher.update((attempt_keys.len() as u64).to_le_bytes());
                for k in attempt_keys {
                    let a = &p.attempts[&k];
                    hasher.update(k.to_le_bytes());
                    match a.selected_option_ordinal {
                        None => hasher.update([0u8]),
                        Some(v) => {
                            hasher.update([1u8]);
                            hasher.update(v.to_le_bytes());
                        }
                    }
                    hasher.update([u8::from(a.is_correct), u8::from(a.is_unanswered), u8::from(a.was_flagged)]);
                }
            }
        }
        match &self.1 {
            None => hasher.update([0u8]),
            Some(cram) => {
                hasher.update([1u8]);
                cram.feed_fingerprint(hasher);
            }
        }
    }

    pub fn exam_active(&mut self, conn: &Connection, now: i64) -> Result<bool> {
        let Some(p) = self.0.as_mut() else {
            return Ok(false);
        };
        if p.row.mode != StudyMode::Exam || p.row.status == StudySessionStatus::Submitted {
            return Ok(false);
        }
        p.observe(conn, now)?;
        Ok(p.row.status == StudySessionStatus::InProgress)
    }

    fn dismiss_if_submitted(&mut self) {
        if self.1.is_none()
            && let Some(p) = &self.0
            && p.row.status == StudySessionStatus::Submitted
            && (p.row.id.starts_with("practice:cram:") || p.row.id.starts_with("practice:"))
        {
            self.0 = None;
        }
    }

    pub fn create(
        &mut self,
        conn: &Connection,
        mut input: CreateStudySessionInput,
        knowledge: &KnowledgeIndex,
        now: i64,
    ) -> Result<StudySessionStateDto> {
        self.dismiss_if_submitted();
        if self.is_open() {
            return Err(StudySessionError::InvalidInput(
                "Hãy mở lại hoặc đóng phiên nháp hiện tại.",
            ));
        }
        if crate::cram::exam_open(conn)? {
            return Err(StudySessionError::InvalidInput(
                "Hãy nộp bài thi thử trước khi luyện nháp.",
            ));
        }
        if input.quick_mode || !input.question_ids.is_empty() {
            input.keep_case_order = false;
        }
        session_deadline(&input, now)?;
        let (selected, _) = choose_questions(conn, &input, now)?;
        self.begin(conn, input, knowledge, now, selected, "practice:")
    }

    fn begin(
        &mut self,
        conn: &Connection,
        input: CreateStudySessionInput,
        knowledge: &KnowledgeIndex,
        now: i64,
        selected: Vec<CandidateQuestion>,
        prefix: &str,
    ) -> Result<StudySessionStateDto> {
        let deadline = session_deadline(&input, now)?;
        let total = i32::try_from(selected.len())
            .map_err(|_| StudySessionError::InvalidInput("too many items"))?;
        let mut metadata = conn.prepare(
            "SELECT q.external_id, c.step_count FROM questions q
            LEFT JOIN clinical_case_revisions c ON c.id = ?2 WHERE q.id = ?1",
        )?;
        let mut items = Vec::with_capacity(selected.len());
        for (idx, q) in selected.into_iter().enumerate() {
            let ordinal = idx as i32 + 1;
            let (external_id, case_total_steps) = metadata
                .query_row(params![q.question_id, q.case_revision_id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            items.push(SessionItemRow {
                id: -i64::from(ordinal),
                item_ordinal: ordinal,
                question_id: q.question_id,
                question_revision_id: q.revision_id,
                external_id,
                clinical_case_revision_id: q.case_revision_id,
                clinical_case_member_ordinal: q.case_step_ordinal,
                case_total_steps,
                draft_option_ordinal: None,
                is_flagged: false,
                is_submitted: false,
            });
        }
        let row = SessionRow {
            id: format!("{prefix}{}", Uuid::new_v4()),
            mode: input.mode,
            title: input
                .title
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("Luyện nháp · {total} câu")),
            status: StudySessionStatus::InProgress,
            keep_case_order: input.keep_case_order,
            total_items: total,
            current_item_ordinal: 1,
            time_limit_seconds: input.time_limit_seconds,
            started_epoch_ms: now,
            deadline_epoch_ms: deadline,
            last_observed_epoch_ms: now,
            paused_epoch_ms: None,
            submitted_epoch_ms: None,
            abandoned_epoch_ms: None,
            submission_reason: None,
            answered_count: 0,
            correct_count: 0,
            incorrect_count: 0,
            unanswered_count: total,
            created_at_utc: format_epoch_ms_utc(now),
            updated_at_utc: format_epoch_ms_utc(now),
        };
        let practice = Practice {
            row,
            items,
            attempts: HashMap::new(),
        };
        let dto = practice.render(conn, knowledge)?;
        self.0 = Some(practice);
        Ok(dto)
    }

    pub fn cram_questions(
        &mut self,
        conn: &Connection,
        ids: &[String],
        confirmation: Option<&crate::studio::Plan>,
        index: &KnowledgeIndex,
        now: i64,
    ) -> Result<crate::studio::Plan> {
        use std::collections::HashSet;
        self.dismiss_if_submitted();
        if self.is_open() || crate::cram::exam_open(conn)? {
            return Err(StudySessionError::InvalidInput(
                "Hãy kết thúc phiên đang mở.",
            ));
        }
        let input = CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Ôn cấp tốc".into()),
            pool: Default::default(),
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: true,
            shuffle: false,
            time_limit_seconds: None,
            question_ids: vec![],
            quick_mode: false,
        };
        let wanted: HashSet<_> = ids.iter().collect();
        let mut all = load_candidates(conn, &input, now)?;
        let chosen = |q: &CandidateQuestion| wanted.contains(&q.question_id.to_string());
        let count = all.iter().filter(|q| chosen(q)).count();
        let cases: HashSet<_> = all
            .iter()
            .filter(|q| chosen(q))
            .filter_map(|q| q.case_revision_id)
            .collect();
        all.retain(|q| chosen(q) || q.case_revision_id.is_some_and(|c| cases.contains(&c)));
        let selected = select_session_items(all, true, false, None);
        let mut plan = crate::studio::Plan {
            items: selected
                .iter()
                .map(|q| (q.question_id.to_string(), q.revision_id))
                .collect(),
            removed: wanted.len() - count,
            added: selected.len() - count,
            session: None,
        };
        if let Some(expected) = confirmation {
            if expected != &plan || selected.is_empty() {
                return Err(StudySessionError::InvalidInput(
                    "Danh sách đã thay đổi. Hãy chọn lại.",
                ));
            }
            plan.session = Some(
                self.begin(conn, input, index, now, selected, "practice:cram:")?
                    .session
                    .id,
            );
        }
        Ok(plan)
    }

    pub fn cram_question_ids(
        &mut self,
        conn: &Connection,
        question_ids: Vec<i64>,
        knowledge: &KnowledgeIndex,
        now: i64,
    ) -> Result<StudySessionStateDto> {
        self.dismiss_if_submitted();
        if self.is_open() || crate::cram::exam_open(conn)? {
            return Err(StudySessionError::InvalidInput(
                "Hãy kết thúc phiên đang mở.",
            ));
        }
        if question_ids.is_empty() {
            return Err(StudySessionError::InvalidInput(
                "Danh sách câu hỏi ôn tập không được để trống.",
            ));
        }
        let input = CreateStudySessionInput {
            mode: StudyMode::Tutor,
            title: Some("Ôn cấp tốc".into()),
            pool: QuestionPoolFilter::All,
            module_external_ids: vec![],
            lesson_external_ids: vec![],
            lesson_keys: vec![],
            difficulties: vec![],
            question_limit: None,
            keep_case_order: false,
            shuffle: false,
            time_limit_seconds: None,
            question_ids,
            quick_mode: false,
        };
        session_deadline(&input, now)?;
        let (selected, _) = choose_questions(conn, &input, now)?;
        self.begin(conn, input, knowledge, now, selected, "practice:cram:")
    }

    pub fn get(
        &mut self,
        conn: &Connection,
        knowledge: &KnowledgeIndex,
        now: i64,
    ) -> Result<Option<StudySessionStateDto>> {
        self.0
            .as_mut()
            .map(|p| {
                p.observe(conn, now)?;
                p.render(conn, knowledge)
            })
            .transpose()
    }

    pub fn apply(
        &mut self,
        conn: &Connection,
        id: &str,
        action: PracticeAction,
        knowledge: &KnowledgeIndex,
        now: i64,
    ) -> Result<Option<StudySessionStateDto>> {
        use PracticeAction::*;
        use StudySessionStatus::*;
        let p = self
            .0
            .as_mut()
            .filter(|p| p.row.id == id)
            .ok_or_else(|| StudySessionError::SessionNotFound(id.into()))?;
        let timed_out = p.observe(conn, now)?;
        if timed_out {
            return p.render(conn, knowledge).map(Some);
        }
        let status = p.row.status;
        let mode = p.row.mode;
        let running = status == InProgress;
        match action {
            ObserveClock => {}
            Dismiss if status == Submitted => {
                self.0 = None;
                return Ok(None);
            }
            Abandon if running || status == Paused => {
                self.0 = None;
                return Ok(None);
            }
            Finish | Abandon if status == Submitted => {}
            Finish if running || status == Paused => p.finish(conn, false)?,
            Pause if running && mode == StudyMode::Tutor => {
                p.row.status = Paused;
                p.row.paused_epoch_ms = Some(p.row.last_observed_epoch_ms);
            }
            Resume if status == Paused && mode == StudyMode::Tutor => {
                p.row.status = InProgress;
                p.row.paused_epoch_ms = None;
            }
            OpenItem { item_ordinal } if status != Paused => {
                p.item_index(item_ordinal, false)?;
                p.row.current_item_ordinal = item_ordinal;
            }
            UpdateDraft {
                item_ordinal,
                selected_option_ordinal,
                is_flagged,
            } if running => {
                let idx = p.item_index(item_ordinal, true)?;
                if let Some(opt) = selected_option_ordinal {
                    check_option(opt)?;
                }
                let item = &mut p.items[idx];
                item.draft_option_ordinal = selected_option_ordinal;
                if let Some(flag) = is_flagged {
                    item.is_flagged = flag;
                }
            }
            SubmitTutor {
                item_ordinal,
                selected_option_ordinal,
            } if running && mode == StudyMode::Tutor => {
                check_option(selected_option_ordinal)?;
                let idx = p.item_index(item_ordinal, true)?;
                let graded_at_ms = p.row.last_observed_epoch_ms;
                let max_attempt_id = max_persisted_attempt_id(conn)?;
                let item = &mut p.items[idx];
                item.draft_option_ordinal = Some(selected_option_ordinal);
                let attempt = grade(conn, item, graded_at_ms, max_attempt_id)?;
                item.is_submitted = true;
                p.row.current_item_ordinal = item_ordinal;
                p.record(idx, attempt);
                if p.row.unanswered_count == 0 {
                    p.finish(conn, false)?;
                }
            }
            LockStep {
                item_ordinal,
                selected_option_ordinal,
            } if running && mode == StudyMode::Exam => {
                check_option(selected_option_ordinal)?;
                let idx = p.item_index(item_ordinal, true)?;
                let item = &mut p.items[idx];
                if item.clinical_case_revision_id.is_none() {
                    return Err(StudySessionError::InvalidInput(
                        "Không phải bước của ca lâm sàng.",
                    ));
                }
                item.draft_option_ordinal = Some(selected_option_ordinal);
                item.is_submitted = true;
                p.row.current_item_ordinal = item_ordinal.saturating_add(1).min(p.row.total_items);
            }
            _ => return Err(StudySessionError::SessionNotActive(id.into())),
        }
        p.render(conn, knowledge).map(Some)
    }
}

fn check_option(opt: i32) -> Result<()> {
    if (1..=4).contains(&opt) {
        Ok(())
    } else {
        Err(StudySessionError::InvalidOption(opt))
    }
}

fn max_persisted_attempt_id(conn: &Connection) -> Result<i64> {
    conn.prepare_cached("SELECT COALESCE(MAX(id), 0) FROM answer_attempts")?
        .query_row([], |r| r.get(0))
        .map_err(StudySessionError::from)
}

fn grade(
    conn: &Connection,
    item: &SessionItemRow,
    graded_at_ms: i64,
    max_persisted_attempt_id: i64,
) -> Result<AttemptRow> {
    let correct: i32 = conn
        .prepare_cached(
            "SELECT ordinal FROM answer_options
        WHERE revision_id = ?1 AND is_correct = 1",
        )?
        .query_row([item.question_revision_id], |r| r.get(0))?;
    Ok(AttemptRow {
        id: item.id,
        selected_option_ordinal: item.draft_option_ordinal,
        is_correct: item.draft_option_ordinal == Some(correct),
        is_unanswered: item.draft_option_ordinal.is_none(),
        active_focus_ms: 0,
        was_flagged: item.is_flagged,
        submitted_epoch_ms: Some(graded_at_ms),
        // `answer_attempts` is append-only (no-delete trigger + auto-incrementing rowid),
        // so rows already committed at grading time have `id <= max_persisted_attempt_id`
        // while rows inserted afterward receive `id > max_persisted_attempt_id`.
        same_ms_id_exclusive_upper: max_persisted_attempt_id.saturating_add(1),
    })
}

impl Practice {
    fn item_index(&self, ordinal: i32, editing: bool) -> Result<usize> {
        let idx = ordinal
            .checked_sub(1)
            .and_then(|v| usize::try_from(v).ok())
            .filter(|i| *i < self.items.len())
            .ok_or(StudySessionError::ItemNotFound(ordinal))?;
        let item = &self.items[idx];
        if is_item_locked(&self.row, &self.items, item) {
            return Err(StudySessionError::ItemLocked(ordinal));
        }
        if editing && item.is_submitted {
            return Err(StudySessionError::ItemAlreadySubmitted(ordinal));
        }
        Ok(idx)
    }

    fn observe(&mut self, conn: &Connection, now: i64) -> Result<bool> {
        if self.row.status == StudySessionStatus::Submitted {
            return Ok(false);
        }
        let now = ensure_clock_not_before_start(&self.row, now)?;
        self.row.last_observed_epoch_ms = now;
        self.row.updated_at_utc = format_epoch_ms_utc(now);
        let expired = self.row.is_expired_at(now);
        if expired {
            self.finish(conn, true)?;
        }
        Ok(expired)
    }

    fn record(&mut self, idx: usize, attempt: AttemptRow) {
        if !attempt.is_unanswered {
            self.row.answered_count += 1;
            self.row.unanswered_count -= 1;
            self.row.correct_count += i32::from(attempt.is_correct);
            self.row.incorrect_count += i32::from(!attempt.is_correct);
        }
        self.attempts.insert(self.items[idx].id, attempt);
    }

    fn finish(&mut self, conn: &Connection, timeout: bool) -> Result<()> {
        if self.row.mode == StudyMode::Exam {
            // Grade the entire exam before publishing anything, even on a read failure.
            let graded_at_ms = self.row.last_observed_epoch_ms;
            let max_attempt_id = max_persisted_attempt_id(conn)?;
            let graded = self
                .items
                .iter()
                .map(|item| grade(conn, item, graded_at_ms, max_attempt_id))
                .collect::<Result<Vec<_>>>()?;
            for (idx, attempt) in graded.into_iter().enumerate() {
                self.record(idx, attempt);
            }
        }
        self.row.status = StudySessionStatus::Submitted;
        self.row.submitted_epoch_ms = Some(self.row.last_observed_epoch_ms);
        self.row.paused_epoch_ms = None;
        self.row.submission_reason = Some(
            if timeout {
                "timeout"
            } else if self.row.unanswered_count == 0 {
                "completed"
            } else {
                "manual"
            }
            .into(),
        );
        Ok(())
    }

    fn render(
        &self,
        conn: &Connection,
        knowledge: &KnowledgeIndex,
    ) -> Result<StudySessionStateDto> {
        render_state(
            conn,
            &self.row,
            &self.items,
            &self.attempts,
            None,
            knowledge,
            self.row.last_observed_epoch_ms,
        )
    }
}
