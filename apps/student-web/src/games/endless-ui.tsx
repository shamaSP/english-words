/**
 * D-49: спільні елементи безкінечних ігор розділу «Ігри» — позначка рекорду на полі й підсумок забігу.
 * Підсумок — текстом, не лише кольором (Shared §… доступність: «feedback is never colour-only»).
 */
import { color, Text } from '@ew/design-system';

/** Підсумок на екрані кінця гри: побив рекорд чи ні (рекорд — той, що був до забігу). */
export function EndlessVerdict({
  score,
  record,
  unit,
  format,
}: {
  score: number;
  record: number | null;
  /** Підпис одиниці: «м», «слів»… */
  unit: string;
  /** Інший запис числа (час «1:15»); тоді `unit` можна лишити порожнім. */
  format?: (n: number) => string;
}) {
  const f = (n: number) => (format ? format(n) : String(n)) + (unit ? ` ${unit}` : '');
  if (record === null || record <= 0)
    return score > 0 ? (
      <Text variant="h2" tone="success" className="ew-endless-verdict">
        Перший рекорд!
      </Text>
    ) : null;
  if (score > record)
    return (
      <Text variant="h2" tone="success" className="ew-endless-verdict">
        Новий рекорд! Було {f(record)}
      </Text>
    );
  return (
    <Text tone="muted" className="ew-endless-verdict">
      Твій рекорд: {f(record)}
      {record - score > 0 ? ` — до нього не вистачило ${f(record - score)}` : ''}
    </Text>
  );
}

/** Горизонтальна позначка рекорду на полі гри (SVG, координати сцени LU). Поза полем — не малюється. */
export function RecordLine({
  y,
  label,
  width = 390,
  minY = -20,
  maxY = 900,
}: {
  y: number;
  label: string;
  width?: number;
  minY?: number;
  maxY?: number;
}) {
  if (!Number.isFinite(y) || y < minY || y > maxY) return null;
  return (
    <g aria-hidden="true" data-record-line="">
      <line
        x1={8}
        x2={width - 8}
        y1={y}
        y2={y}
        stroke={color.warning}
        strokeWidth={2.5}
        strokeDasharray="10 7"
        strokeLinecap="round"
      />
      <text
        x={width - 12}
        y={y - 6}
        textAnchor="end"
        fontSize={12}
        fontWeight={700}
        fill={color.ink}
        style={{ fontFamily: 'Inter, system-ui, sans-serif' }}
      >
        {label}
      </text>
    </g>
  );
}

/** Життя безкінечної гри: ❤ — є, ♡ — втрачено; число — для читача екрана (не лише колір). */
export function Lives({ left, max }: { left: number; max: number }) {
  return (
    <Text variant="label" className="ew-endless-lives" aria-label={`Життя: ${left} з ${max}`}>
      <span aria-hidden="true">
        {'❤'.repeat(Math.max(0, left))}
        {'♡'.repeat(Math.max(0, max - left))}
      </span>
    </Text>
  );
}
