/** Кнопка виходу з гри з підписом за місцем гри: розділ «Ігри» чи навчальний цикл (див. `ExitLabel`). */
import { Button } from '@ew/design-system';
import { useExitLabel } from './next-game-label';

export function ExitButton({ onClick, long = false }: { onClick: () => void; long?: boolean }) {
  const label = useExitLabel();
  return (
    <Button variant="secondary" onClick={onClick}>
      {long ? label.long : label.short}
    </Button>
  );
}
