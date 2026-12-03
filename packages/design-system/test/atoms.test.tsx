/** Атоми §11–12: нативна семантика (§5A.1), стани з неколірною підказкою (§12.2–12.4), без ідеальних форм (§5). */
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Button,
  Checkbox,
  ChoiceOption,
  Divider,
  ProgressMarker,
  Radio,
  StatusMarker,
  Text,
  TextField,
} from '../src/index.ts';

beforeAll(() => {
  // jsdom не має розмітки: задаємо розмір, щоб PenFrame намалював рамку.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 200,
    height: 44,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 200,
    bottom: 44,
    toJSON: () => ({}),
  } as DOMRect);
});

const visiblePerfectShapes = (root: HTMLElement) =>
  [...root.querySelectorAll('rect, circle, line, ellipse')].filter((el) => !el.closest('clipPath'));

describe('A04 Button', () => {
  it('is a native button with a hand-drawn frame and focus ring, clicks work', () => {
    const onClick = vi.fn();
    const { container } = render(<Button onClick={onClick}>Почати</Button>);
    const btn = screen.getByRole('button', { name: 'Почати' });
    expect(btn.getAttribute('type')).toBe('button');
    expect(container.querySelector('.ew-frame-ink path')).not.toBeNull();
    expect(container.querySelector('.ew-focus-ring')).not.toBeNull();
    expect(visiblePerfectShapes(container)).toEqual([]);
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledOnce();
  });
  it('destructive uses red ink; disabled stays a disabled native button', () => {
    const { container } = render(
      <Button variant="destructive" disabled>
        Видалити
      </Button>,
    );
    expect(
      container.querySelector('.ew-frame-ink g[stroke]')?.getAttribute('stroke')?.toLowerCase(),
    ).toBe('#ef4444');
    expect(screen.getByRole('button', { name: 'Видалити' })).toBeDisabled();
  });
});

describe('A05 TextField', () => {
  it('label is associated; error state = aria-invalid + message + icon (not colour alone)', () => {
    const { container } = render(
      <TextField label="Рік народження" state="error" message="Вкажіть рік цифрами" />,
    );
    const input = screen.getByLabelText('Рік народження');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain('-msg');
    expect(screen.getByText('Вкажіть рік цифрами')).toBeInTheDocument();
    expect(container.querySelector('.ew-field__icon svg')).not.toBeNull();
    expect(visiblePerfectShapes(container)).toEqual([]);
  });
  it('default state has no invalid flag and no state icon', () => {
    const { container } = render(<TextField label="Логін" hint="Латиниця, цифри, _" />);
    expect(screen.getByLabelText('Логін')).not.toHaveAttribute('aria-invalid');
    expect(container.querySelector('.ew-field__icon')).toBeNull();
    expect(screen.getByLabelText('Логін').getAttribute('aria-describedby')).toContain('-hint');
  });
});

describe('A06 selection', () => {
  it('Checkbox and Radio keep native inputs (keyboard, screen reader)', () => {
    render(
      <>
        <Checkbox label="Запам'ятати" defaultChecked />
        <Radio name="role" label="Учень" defaultChecked />
        <Radio name="role" label="Викладач" />
      </>,
    );
    expect(screen.getByRole('checkbox', { name: "Запам'ятати" })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Учень' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Викладач' }));
    expect(screen.getByRole('radio', { name: 'Викладач' })).toBeChecked();
  });
  it('§12.3 ChoiceOption: selected = hatch + aria-pressed; correct/wrong = colour + icon label; wrong is struck', () => {
    const { container, rerender } = render(<ChoiceOption state="selected">apple</ChoiceOption>);
    expect(screen.getByRole('button', { name: 'apple' })).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('clipPath')).not.toBeNull(); // hatch
    rerender(<ChoiceOption state="correct">apple</ChoiceOption>);
    expect(screen.getByRole('img', { name: 'правильно' })).toBeInTheDocument();
    rerender(<ChoiceOption state="wrong">aplpe</ChoiceOption>);
    expect(screen.getByRole('img', { name: 'неправильно' })).toBeInTheDocument();
    expect(container.querySelector('.is-struck .ew-strike path')).not.toBeNull();
  });
});

describe('A07, A10, A11, A01', () => {
  it('StatusMarker combines icon + text; error is announced', () => {
    render(<StatusMarker status="error">Невірний код</StatusMarker>);
    expect(screen.getByRole('alert')).toHaveTextContent('Невірний код');
  });
  it('ProgressMarker exposes progressbar semantics', () => {
    render(<ProgressMarker value={0.4} label="Прогрес блоку" />);
    expect(screen.getByRole('progressbar', { name: 'Прогрес блоку' })).toHaveAttribute(
      'aria-valuenow',
      '40',
    );
  });
  it('Divider is a separator drawn with PenDivider', () => {
    const { container } = render(<Divider />);
    expect(screen.getByRole('separator')).toBeInTheDocument();
    expect(visiblePerfectShapes(container)).toEqual([]);
  });
  it('Text renders the requested element and variant', () => {
    render(
      <Text as="h1" variant="h1">
        Привіт
      </Text>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Привіт' })).toHaveClass('ew-text--h1');
  });
});

describe('atoms.css (§5 prohibitions)', () => {
  const css = readFileSync(join(__dirname, '../src/atoms.css'), 'utf8');
  it('no shadows, gradients, rounded radii or visible CSS borders/outlines', () => {
    expect(css).not.toMatch(/box-shadow|text-shadow|gradient\(|backdrop-filter|text-decoration/);
    expect(css).not.toMatch(/border-radius:(?!\s*0[;\s])/);
    expect(css).not.toMatch(/border:(?!\s*0[;\s])/);
    expect(css).not.toMatch(/outline:(?!\s*none)/);
  });
});
