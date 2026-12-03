/**
 * Підпис кнопки після завершеної гри. За замовчуванням — «Наступна гра» (Shared §5). У продукті з D-41 (власник
 * 26.11: «на 5 слів … 1 гра») після гри блоку йде перевірка, тож `live-games.tsx` підставляє «До перевірки».
 */
import { createContext, useContext } from 'react';

export const NextGameLabel = createContext('Наступна гра');
export const useNextGameLabel = (): string => useContext(NextGameLabel);

/**
 * Підписи виходу з гри. У розділі «Ігри» — до списку ігор; у грі навчального циклу («Вчити», D-41) вихід веде назад
 * до навчання (оцінка 02.12, план 1.4: кнопка «Ігри» викидала учня з циклу в аркаду).
 */
export interface ExitLabels {
  /** Коротка кнопка в смузі гри. */
  readonly short: string;
  /** Кнопка на екрані старту / фінішу. */
  readonly long: string;
}
export const ARCADE_EXIT: ExitLabels = { short: 'Ігри', long: 'До списку ігор' };
export const LEARN_EXIT: ExitLabels = { short: 'Назад', long: 'Назад до навчання' };
export const ExitLabel = createContext<ExitLabels>(ARCADE_EXIT);
export const useExitLabel = (): ExitLabels => useContext(ExitLabel);
/** Гра навчального циклу: результат гри ще не вердикт — його дає сервер після «Які слова ти вчив?» (план 1.5). */
export const useInLearnFlow = (): boolean => useContext(ExitLabel) === LEARN_EXIT;
