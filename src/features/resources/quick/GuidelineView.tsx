import { Explanation } from './ReadingFrame';
import { inlineText } from './inlineText';
import type { Content } from './model';
import { Notes, References } from './References';
import './guideline.css';

type GuidelineContent = Extract<Content, { kind: 'guideline' }>;

export function GuidelineView({ content }: { content: GuidelineContent }) {
  const thresholds = content.thresholds ?? [];
  const pitfalls = content.pitfalls ?? [];

  return (
    <div className="quick-guideline">
      <div className="quick-gl-meta" aria-label="Thông tin phát hành khuyến cáo">
        <div className="quick-gl-org">
          <strong>{content.organization}</strong>
          <span className="quick-gl-year">Năm {content.publishedYear}</span>
        </div>
        {content.supersedes && (
          <p className="quick-gl-supersedes">{inlineText(content.supersedes)}</p>
        )}
      </div>

      <h3>Điểm cập nhật cốt lõi</h3>
      <div className="quick-gl-updates">
        <Notes notes={content.keyUpdates} rowId="gl-update" />
      </div>

      {thresholds.length > 0 && (
        <>
          <h3>Mốc thời gian &amp; ngưỡng lâm sàng</h3>
          <dl className="quick-gl-thresholds">
            {thresholds.map((row, index) => (
              <div className="quick-pair" key={index}>
                <dt>{inlineText(row.label)}</dt>
                <dd>
                  <strong>{inlineText(row.value)}</strong>{' '}
                  <References ids={row.anchorIds} rowId={'gl-th:' + index} context={row.label} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}

      <h3>Khuyến cáo theo tình huống</h3>
      <div className="quick-gl-recs">
        {content.recommendations.map((rec, index) => {
          const textbookIds = rec.textbookAnchorIds ?? [];
          const allIds = [...rec.statement.anchorIds, ...textbookIds];
          return (
            <section className="quick-gl-rec" key={index}>
              <div className="quick-gl-rec-head">
                <h4>{rec.section}</h4>
                {rec.strength && <span className="quick-gl-strength">{rec.strength}</span>}
              </div>
              <p className="quick-note">
                {inlineText(rec.statement.value)}{' '}
                <References ids={rec.statement.anchorIds} rowId={'gl-rec:' + index} context={rec.section} />
              </p>
              {textbookIds.length > 0 && (
                <div className="quick-gl-textbook">
                  <span>Đối chiếu giáo trình:</span>
                  <References ids={textbookIds} rowId={'gl-tb:' + index} context={rec.section + ' · Giáo trình'} />
                  <Explanation id={'gl-rec:' + index} title={rec.section} ids={allIds} />
                </div>
              )}
            </section>
          );
        })}
      </div>

      {pitfalls.length > 0 && (
        <>
          <h3>Bẫy lâm sàng &amp; giới hạn</h3>
          <div className="quick-gl-pitfalls">
            <Notes notes={pitfalls} rowId="gl-pitfall" />
          </div>
        </>
      )}
    </div>
  );
}
