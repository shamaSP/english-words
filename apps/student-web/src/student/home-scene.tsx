/**
 * Сцена HOME за 01_HOME (D-16): затверджена графіка у векторі — нерухомий пейзаж, крона на стовбурі, хмари й вивіска
 * окремими шарами. Живий фон (DS v1.3 §10, «рух не володіє станом»): хмари пливуть, крона повільно гойдається від вітру,
 * кожен листок трохи тріпоче у своєму ритмі. Під `prefers-reduced-motion` усе нерухоме.
 * Листя — рівно `leaves` штук на кінцях гілок і лише відображає GREEN із сервера (PROJECT_BRIEF §4.6).
 */
import { color, PenCircle, PenLine } from '@ew/design-system';
import type { CSSProperties } from 'react';
import type { SceneArt } from './art';
import { SignBoard } from './class-sign';

function pct([x, y, w, h]: number[]): CSSProperties {
  return { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` };
}

/**
 * Хмара повільно пливе небом: випливає з-за одного краю вікна, ховається за іншим, і так по колу.
 * Доріжка — на всю ширину сцени, тож зсув у % — частка ширини сцени. У кожної хмари свої швидкість
 * (0,3–0,9 % ширини за секунду: небо перетинається за 2–7 хв, власник 13.11) і напрямок; від'ємна затримка ставить хмару
 * на старті туди, де вона на затвердженому PNG. Детерміновано від індексу — без Math.random.
 */
const CLOUD_SPEED = [0.45, 0.3, 0.9, 0.6];
const CLOUD_LEFTWARD = [false, true, false, true];
function sail([x = 0, , w = 0]: number[], i: number): CSSProperties {
  const span = 100 + w;
  const dur = span / (CLOUD_SPEED[i % CLOUD_SPEED.length] ?? 0.2);
  const offLeft = -(x + w); // хмара повністю за лівим краєм
  const offRight = 100 - x; // хмара повністю за правим краєм
  const leftward = CLOUD_LEFTWARD[i % CLOUD_LEFTWARD.length];
  const [from, to] = leftward ? [offRight, offLeft] : [offLeft, offRight];
  const atStart = Math.abs(from) / span; // частка шляху, на якій хмара стоїть на своєму місці з PNG
  // за край вікна, а не лише сцени: поле між сценою і краєм вікна = (100vw − ширина сцени) / 2
  const edge = (v: number) => `calc(${v}% ${v < 0 ? '-' : '+'} (100vw - 100%) / 2)`;
  return {
    ['--st-sail-from' as string]: edge(from),
    ['--st-sail-to' as string]: edge(to),
    ['--st-sail-dur' as string]: `${dur.toFixed(0)}s`,
    ['--st-sail-delay' as string]: `${(-atStart * dur).toFixed(0)}s`,
  };
}

/** Детермінований псевдовипадковий кут для листка (ніяких Math.random у рендері). */
function wobble(i: number): number {
  const v = Math.sin(i * 12.9898 + 4.1) * 43758.5453;
  return (v - Math.floor(v) - 0.5) * 0.9;
}

// Листок GREEN (власник 19.11: «по листочкам класно»): м'ятна заливка, контур чорнилом ілюстрацій, зелене штрихування.
// Контур — те саме чорнило й прозорість, що й контур дерева (`#1733C6`, 0.92; власник 26.11: «має бути однаковий»).
const LEAF_FILL = '#E0FCEF';
const LEAF_LINE = color.ink;
const LEAF_LINE_OPACITY = 0.92;
const LEAF_HATCH = '#3FCB8B';

function Leaf({
  x,
  y,
  angle,
  size,
  index,
}: {
  x: number;
  y: number;
  angle: number;
  size: number;
  index: number;
}) {
  const L = size;
  const d = `M0 0C${L * 0.28} ${-L * 0.4} ${L * 0.74} ${-L * 0.36} ${L} 0C${L * 0.74} ${L * 0.32} ${L * 0.28} ${L * 0.36} 0 0Z`;
  return (
    <g transform={`translate(${x} ${y}) rotate(${(angle * 180) / Math.PI})`}>
      <g
        className="st-leaf__rustle"
        style={{
          // тріпотіння: власні період і фаза в кожного листка, детерміновано від індексу
          ['--st-rustle-dur' as string]: `${(2.6 + ((index * 7) % 11) * 0.23).toFixed(2)}s`,
          ['--st-rustle-delay' as string]: `${(-((index * 13) % 17) * 0.31).toFixed(2)}s`,
        }}
      >
        <g
          className="st-leaf ew-motion-grow"
          style={{
            ['--ew-motion-index' as string]: index % 7,
            ['--ew-motion-origin' as string]: '0% 50%',
          }}
        >
          <path d={d} fill={LEAF_FILL} stroke="none" />
          {[0.22, 0.39, 0.56].map((t) => (
            <path
              key={t}
              d={`M${L * t} ${-L * 0.2}L${L * (t + 0.2)} ${L * 0.17}`}
              stroke={LEAF_HATCH}
              strokeWidth={L * 0.07}
              strokeLinecap="round"
            />
          ))}
          <path
            d={d}
            fill="none"
            stroke={LEAF_LINE}
            strokeOpacity={LEAF_LINE_OPACITY}
            strokeWidth={L * 0.07}
            strokeLinejoin="round"
          />
          <path
            d={`M${L * 0.06} 0Q${L * 0.45} ${L * 0.05} ${L * 0.82} 0`}
            fill="none"
            stroke={LEAF_LINE}
            strokeWidth={L * 0.05}
            strokeLinecap="round"
            strokeOpacity={LEAF_LINE_OPACITY * 0.8}
          />
        </g>
      </g>
    </g>
  );
}

export function HomeScene({
  art,
  leaves,
  classInfo,
  leafSize,
}: {
  art: SceneArt;
  leaves: number;
  classInfo?: { name: string; teacherName: string } | null;
  leafSize: number;
}) {
  const { width: W, height: H } = art;
  const cx = W / 2;
  const cy = H * 0.86;
  const shown = Math.max(0, Math.min(leaves, art.leafSlots.length));
  return (
    <div
      className="st-scene"
      style={{ aspectRatio: `${W} / ${H}`, ['--st-scene-ratio' as string]: W / H }}
      role="img"
      aria-label={`Дерево слів: ${leaves} вивчених`}
    >
      <div className="st-sky" aria-hidden="true">
        {art.clouds.map((c, i) => (
          <div key={i} className="st-sky__track" style={sail(c.rect, i)}>
            <img
              src={c.src}
              alt=""
              draggable={false}
              decoding="async"
              className={`st-cloud st-cloud--${i + 1}`}
              style={pct(c.rect)}
            />
          </div>
        ))}
      </div>
      <img
        src={art.land}
        alt=""
        aria-hidden="true"
        className="st-scene__img st-scene__land"
        style={{ left: `-${art.landBleed[0]}%`, width: `${art.landBleed[1]}%` }}
        draggable={false}
        fetchPriority="high"
        decoding="async"
      />
      <div
        className="st-scene__crown"
        style={{ transformOrigin: `${art.pivot[0]}% ${art.pivot[1]}%` }}
        aria-hidden="true"
      >
        <img
          src={art.crown}
          alt=""
          className="st-scene__img"
          draggable={false}
          fetchPriority="high"
          decoding="async"
        />
        <svg className="st-scene__leaves" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {art.leafSlots.slice(0, shown).map(([px = 0, py = 0], i) => {
            const x = (px / 100) * W;
            const y = (py / 100) * H;
            return (
              <Leaf
                key={i}
                index={i}
                x={x}
                y={y}
                size={leafSize}
                angle={Math.atan2(y - cy, x - cx) + wobble(i)}
              />
            );
          })}
        </svg>
      </div>
      <img
        src={art.front}
        alt=""
        aria-hidden="true"
        className="st-scene__img st-scene__front"
        draggable={false}
        decoding="async"
      />
      {classInfo && (
        <div className="st-sign" style={pct(art.sign.rect)}>
          <SignBoard
            width={((art.sign.rect[2] ?? 0) / 100) * W}
            height={((art.sign.rect[3] ?? 0) / 100) * H}
            inner={art.sign.inner}
          />
          <div className="st-sign__field" style={pct(art.sign.inner)}>
            <p className="st-sign__label">Клас</p>
            <p className="st-sign__class">{classInfo.name}</p>
            <svg
              className="st-sign__rule"
              viewBox="0 0 100 4"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <PenLine
                x1={1}
                y1={2}
                x2={99}
                y2={2}
                seed={233}
                weight={1.4}
                ink={{ lateral: 0.5, bend: 0.6 }}
              />
            </svg>
            <div className="st-sign__teacher">
              {/* DS v1.4 §2.4: без фото — ініціали в PenCircle; фото викладача з'явиться разом із класами (фаза 5) */}
              <svg className="st-sign__avatar" viewBox="0 0 40 40" aria-hidden="true">
                <PenCircle
                  cx={20}
                  cy={20}
                  r={17.5}
                  seed={211}
                  weight={2.6}
                  fill={color.paper}
                  wobble={0.4}
                />
                <text x={20} y={25} textAnchor="middle" className="st-sign__initials">
                  {initials(classInfo.teacherName)}
                </text>
              </svg>
              <p className="st-sign__name">{classInfo.teacherName}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
