import { createContext, useContext } from 'react';
import type { RuleWithUsage } from '../../../src/dashboard.ts';

/** What every page shares: the change token and the rules. */
export interface Data {
  version: string;
  rules: readonly RuleWithUsage[];
  reloadRules: () => void;
}

export const DataContext = createContext<Data>({
  version: '',
  rules: [],
  reloadRules: () => undefined,
});

export const useData = () => useContext(DataContext);
