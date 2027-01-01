import { ArrowLeft, Check, ChevronDown, Circle, Flag, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBackLayer } from '../../lib/backStack';
import { formatAccuracyVi, formatPercentVi } from '../../lib/formatAccuracyVi';
import type { StudySessionStateDto } from '../../lib/tauriApi';
import { ExamInsights } from './ExamInsights';
import {
  ExamMissedCardsCram,
  isOfficialSubmittedExamSession,
} from './ExamMissedCardsCram';
import {
  seconds, topicScores, weakestTopics, type ReviewFilter, type ReviewGroups, type TopicScore,
} from './examStatistics';
import { QuestionNav } from './QuestionNav';
import { MissedItems, type SubmittedSessionSummaryProps } from './SubmittedSessionSummary';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import './examResults.css';

const filters = [
  ['all', 'Tất cả'], ['missed', 'Sai + trống'], ['wrong', 'Sai'],
  ['unanswered', 'Bỏ trống'], ['flagged', 'Cờ'],
] as const;

function formatTopicScore({ correct, total }: TopicScore) {
  return formatAccuracyVi({ correct, total, unit: 'câu' });
}

function renderTopicScore(row: TopicScore) {
  const text = formatTopicScore(row);
  const pctStart = text.lastIndexOf(' (');
  if (pctStart === -1) return text;
  return (
    <>
      {text.slice(0, pctStart)}{' '}
      <span className="exam-score-pct">{text.slice(pctStart + 1)}</span>
    </>
  );
}

function ExamScoreRing({ correct, total }: { correct: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.max(0, (100 * correct) / total)) : 0;
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const dash = Math.round(((pct / 100) * circumference) * 10) / 10;
  const circRounded = Math.round(circumference * 10) / 10;
  const ringToneClass =
    pct >= 75 ? 'is-good' : pct >= 50 ? 'is-mid' : 'is-low';
  return (
    <svg
      className={`exam-score-ring ${ringToneClass}`}
      width="88"
      height="88"
      viewBox="0 0 88 88"
      aria-hidden="true"
    >
      <circle cx="44" cy="44" r={radius} strokeWidth="8" className="exam-score-ring-track" />
      {dash > 0 && (
        <circle
          cx="44"
          cy="44"
          r={radius}
          strokeWidth="8"
          className="exam-score-ring-fill"
          strokeDasharray={`${dash} ${circRounded}`}
          transform="rotate(-90 44 44)"
        />
      )}
      <text
        x="44"
        y="42"
        textAnchor="middle"
        className="exam-score-ring-pct"
        fontWeight="600"
      >
        {formatPercentVi(pct)}
      </text>
      <text x="44" y="57" textAnchor="middle" className="exam-score-ring-sub">
        {correct}/{total}
      </text>
    </svg>
  );
}

export function ExamFilters({ groups, selected, disabled, onSelect, overview, compact }: {
  groups: ReviewGroups;
  selected: ReviewFilter;
  disabled: boolean;
  onSelect: (filter: ReviewFilter) => void;
  overview?: boolean;
  compact?: boolean;
}) {
  // Chữ lớn trên điện thoại: ô chọn một dòng, mở ra thấy đủ bộ lọc.
  if (compact) return (
    <select className="field-input exam-filter-select min-h-touch" aria-label="Lọc câu xem lại" value={selected}
      disabled={disabled} onChange={(event) => onSelect(event.target.value as ReviewFilter)}>
      {filters.map(([key, label]) => (
        <option key={key} value={key} disabled={!groups[key].length}>{label} {groups[key].length}</option>
      ))}
    </select>
  );
  return (
    <RadioGroup className="exam-filters" aria-label="Lọc câu xem lại">
      {filters.map(([key, label]) => overview && key === 'missed' ? null : (
        <Radio key={key} className="min-h-touch" checked={selected === key}
          disabled={disabled || (!overview && !groups[key].length)}
          onClick={() => onSelect(key)}>
          {label} <span>{groups[key].length}</span>
        </Radio>
      ))}
    </RadioGroup>
  );
}

interface ResultsProps extends Pick<SubmittedSessionSummaryProps, 'isSessionBusy' | 'loadingClozeOrdinal' |
  'onStartCramMissed' | 'onStartTutorMissed' | 'onCreateClozeForItem' | 'followupError'> {
  state: StudySessionStateDto;
  groups: ReviewGroups;
  filter?: ReviewFilter;
  onFilterChange?: (filter: ReviewFilter) => void;
  isStrictExam?: boolean;
  missedCardsRefreshSeq?: number;
  onSetup: () => void;
  onReview: (filter: ReviewFilter, ordinal: number) => void;
  children?: ReactNode;
}

export function ExamResults({
  state, groups, filter: controlledFilter, onFilterChange, isSessionBusy, loadingClozeOrdinal,
  isStrictExam = false, missedCardsRefreshSeq = 0,
  onSetup, onReview, onCreateClozeForItem, onStartTutorMissed, onStartCramMissed, followupError, children,
}: ResultsProps) {
  const [localFilter, setLocalFilter] = useState<ReviewFilter>('all');
  const filter = controlledFilter ?? localFilter;
  const setFilter = onFilterChange ?? setLocalFilter;
  const [expanded, setExpanded] = useState(false);
  const extras = useRef<HTMLDetailsElement>(null);
  useBackLayer(expanded, () => {
    if (!extras.current?.open) return 'pass';
    extras.current.open = false;
    extras.current.querySelector('summary')?.focus();
    return 'handled';
  });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const { session, navItems } = state;
  if (session.mode !== 'exam' || session.status !== 'submitted') return null;
  const { correctCount, incorrectCount, unansweredCount, totalItems } = session;
  const { missed, flagged } = groups;
  const hasList = navItems.length === totalItems && totalItems > 0;
  const rows = hasList ? topicScores(navItems) : [];
  const weakest = weakestTopics(rows);
  const shown = weakest.slice(0, 3);
  const remaining = weakest.length - shown.length;
  const timed = rows.reduce((n, row) => n + row.timed, 0);
  const focus = rows.reduce((ms, row) => ms + row.focusMs, 0);
  const busy = isSessionBusy || loadingClozeOrdinal != null;
  const complete = totalItems > 0 && correctCount + incorrectCount + unansweredCount === totalItems;
  const showMissedCardsCram =
    hasList && isOfficialSubmittedExamSession(session, missed.length, isStrictExam);
  const okW = totalItems > 0 ? (100 * correctCount) / totalItems : 0;
  const badW = totalItems > 0 ? (100 * incorrectCount) / totalItems : 0;
  const blankW = Math.max(0, 100 - okW - badW);
  const tutorBtnLabel =
    incorrectCount === 0 && unansweredCount > 0
      ? 'Tạo phiên Gia sư từ câu bỏ trống'
      : unansweredCount > 0
        ? 'Tạo phiên Gia sư từ câu sai & trống'
        : 'Tạo phiên Gia sư từ câu sai';
  return (
    <section data-testid="submitted-session-summary" className="exam-results" aria-label="Kết quả Thi thử">
      <header>
        <button type="button" className="ash-btn min-h-touch" data-variant="ghost" disabled={busy} onClick={onSetup}>
          <ArrowLeft size={16} aria-hidden="true" /> Về Thiết lập
        </button>
        <h2 ref={heading} tabIndex={-1}>Kết quả Thi thử</h2>
        <span>{session.title}</span>
      </header>
      {followupError && <p role="alert">{followupError}</p>}
      <div className="exam-layout">
        <div className="exam-paper exam-bento-hero ash-paper-surface">
          {complete ? (
            <>
              <div className="exam-hero-top">
                <ExamScoreRing correct={correctCount} total={totalItems} />
                <div className="exam-hero-metrics">
                  <div className="exam-score">
                    <strong>{correctCount}/{totalItems}</strong> câu đúng{' '}
                    <b>{formatPercentVi((100 * correctCount) / totalItems)}</b>
                  </div>
                  <div className="exam-composition" aria-hidden="true">
                    <svg className="exam-composition-svg" viewBox="0 0 100 10" preserveAspectRatio="none">
                      <rect x="0" y="0" width={okW} height="10" className="exam-comp-ok" />
                      <rect x={okW} y="0" width={badW} height="10" className="exam-comp-bad" />
                      <rect x={okW + badW} y="0" width={blankW} height="10" className="exam-comp-blank" />
                    </svg>
                  </div>
                  <div className="exam-legend">
                    <span data-testid="summary-correct-count" className="exam-kpi-pill is-ok">
                      <Check size={16} aria-hidden="true" />Đúng: {correctCount} câu
                    </span>
                    <span data-testid="summary-wrong-count" className="exam-kpi-pill is-bad">
                      <X size={16} aria-hidden="true" />Sai: {incorrectCount} câu
                    </span>
                    <span data-testid="summary-unanswered-count" className="exam-kpi-pill is-blank">
                      <Circle size={16} aria-hidden="true" />Bỏ trống: {unansweredCount} câu
                    </span>
                    {hasList && (
                      <span className="exam-kpi-pill is-flag">
                        <Flag size={16} aria-hidden="true" />Cờ: {flagged.length} câu
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : <p>Chưa đủ dữ liệu để tính điểm cho lượt thi này.</p>}
          {complete && correctCount === totalItems && <p>Không có câu sai hoặc bỏ trống trong lượt thi này.</p>}
          {hasList && <div className="exam-actions">
            {missed.length > 0 && (
              <button type="button" className="ash-btn min-h-touch" data-variant="primary" disabled={busy}
                onClick={() => onReview('missed', missed[0].itemOrdinal)}>
                <RotateCcw size={16} aria-hidden="true" /> Xem lại câu sai &amp; bỏ trống
              </button>
            )}
            {missed.length > 0 && (
              <button type="button" className="ash-btn min-h-touch" data-variant="secondary" data-testid="summary-tutor-missed-btn"
                disabled={busy} aria-describedby="exam-tutor-note"
                onClick={() => onStartTutorMissed([...new Set(missed.map(item => item.questionId))])}>
                {tutorBtnLabel}
              </button>
            )}
            <button type="button" className="ash-btn min-h-touch" data-variant={missed.length ? 'ghost' : 'primary'} disabled={busy}
              onClick={() => onReview('all', navItems[0].itemOrdinal)}>Xem lại tất cả</button>
          </div>}
          {hasList && missed.length > 0 && <p id="exam-tutor-note">Phiên Gia sư cập nhật FSRS khi trả lời.</p>}
          {!(hasList && missed.length > 0) && children}
        </div>

        <aside className="exam-bento-matrix" aria-label="Xem lại bài thi">
          <h3>Danh sách câu</h3>
          {hasList && <ExamFilters groups={groups} selected={filter} disabled={busy} onSelect={setFilter} overview />}
          {hasList && groups[filter].length ? (
            <QuestionNav state={state} items={groups[filter]} overview isStrictExam={false} disabled={busy}
              selectedOptionOrdinal={null} onJump={ordinal => onReview(filter, ordinal)} />
          ) : <p role="status">{hasList ? 'Không có câu nào khớp bộ lọc.' : 'Chưa có đủ danh sách câu để xem lại.'}</p>}
          <h3>Cả bài · Lượt thi này</h3>
          <p>{timed ? <>Thời gian tập trung trung bình <strong>{seconds(focus / timed)}/câu</strong>
            {' '}({timed}/{totalItems} câu có ghi nhận).</> : 'Chưa ghi nhận thời gian từng câu.'}</p>
          <ExamInsights state={state} overview />
        </aside>

        <section className="exam-bento-topics" aria-label="Hiệu suất theo chuyên đề">
          <h3>Theo chuyên đề</h3>
          {rows.length ? (
            <>
              {weakest.length > 0 && (
                <p className="exam-weakest-summary">
                  <strong>Yếu nhất:</strong>{' '}
                  {shown.map((row, idx) => (
                    <span key={row.id}>
                      {idx > 0 && ', '}
                      {row.name} · {renderTopicScore(row)}
                    </span>
                  ))}
                  {remaining > 0 && ` và ${remaining.toLocaleString('vi-VN')} chuyên đề khác`}
                </p>
              )}
              <p>Xếp theo tỷ lệ đúng từ thấp đến cao. Thời gian chỉ tính trên các câu có ghi nhận.</p>
              <div
                className="exam-topic-list"
                role="list"
                aria-label="Điểm và thời gian tập trung theo chuyên đề trong lượt thi này"
              >
                {rows.map((row, index) => {
                  const isWeakest = index < weakest.length;
                  const fillW = (100 * row.correct) / row.total;
                  return (
                    <article
                      key={row.id}
                      role="listitem"
                      className={`exam-topic-card${isWeakest ? ' is-weakest' : ''}`}
                    >
                      <div className="exam-topic-head">
                        <h4 className="exam-topic-name">
                          {row.name}
                          {isWeakest && <> <span className="exam-weakest-badge">Yếu nhất</span></>}
                        </h4>
                      </div>
                      <div className="exam-topic-telemetry">
                        <svg
                          className="exam-rate-svg"
                          viewBox="0 0 100 6"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                        >
                          <rect x="0" y="0" width="100" height="6" rx="3" className="exam-rate-track" />
                          <rect x="0" y="0" width={fillW} height="6" rx="3" className="exam-rate-fill" />
                        </svg>
                        <div className="exam-topic-meta">
                          <span className="exam-topic-score">{renderTopicScore(row)}</span>
                          <span className="exam-topic-time">
                            {row.timed
                              ? <>{seconds(row.focusMs / row.timed)} <small>({row.timed}/{row.total} câu)</small></>
                              : 'Chưa ghi nhận'}
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          ) : <p>Chưa có đủ dữ liệu chuyên đề cho lượt thi này.</p>}
        </section>

        {hasList && missed.length > 0 && (
          <section className="exam-bento-followup" aria-label="Tạo thẻ và ôn cấp tốc">
            <details ref={extras} className="submitted-summary-details" onToggle={e => setExpanded(e.currentTarget.open)}>
              <summary className="min-h-touch">
                <span>Tạo thẻ và ôn cấp tốc · {missed.length} câu sai hoặc bỏ trống</span>
                <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
              </summary>
              <div className="exam-followup-actions">
                <button type="button" className="ash-btn min-h-touch" data-variant="secondary" data-testid="summary-cram-missed-btn" disabled={busy}
                  onClick={() => onStartCramMissed([...new Set(missed.map(item => item.questionId))])}>
                  Ôn cấp tốc, không cập nhật FSRS
                </button>
                {showMissedCardsCram && (
                  <ExamMissedCardsCram
                    session={session}
                    missedCount={missed.length}
                    expanded={expanded}
                    isStrictExam={isStrictExam}
                    disabled={busy}
                    refreshSeq={missedCardsRefreshSeq}
                  />
                )}
              </div>
              {expanded && <MissedItems items={missed} isSessionBusy={busy} loadingClozeOrdinal={loadingClozeOrdinal}
                refreshSeq={missedCardsRefreshSeq}
                onJumpToItem={ordinal => onReview('missed', ordinal)} onCreateClozeForItem={onCreateClozeForItem} />}
            </details>
            {children}
          </section>
        )}
      </div>
    </section>
  );
}
