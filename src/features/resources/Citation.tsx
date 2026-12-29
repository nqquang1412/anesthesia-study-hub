import { keys, sourceFields, type Source } from './model';

export function Citation({ s }: { s: Source }) {
  return (
    <article>
      <h3>
        {s.title} · {s.version}
      </h3>
      {keys(sourceFields).map((k) =>
        k !== 'title' && k !== 'version' && s[k] ? (
          <p key={k}>
            <strong>{sourceFields[k]}</strong> · {s[k]}
          </p>
        ) : null,
      )}
    </article>
  );
}
