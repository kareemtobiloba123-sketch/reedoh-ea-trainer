export type Direction = 'both' | 'buy' | 'sell';
export type StrategyStatus = 'draft' | 'active' | 'inactive';
export type LimitMode = 'points' | 'atr' | 'percent' | 'none';
export type TradingMode = 'demo' | 'live';

export interface Condition {
  id: string;
  left: string;
  operator: string;
  right: string;
  timeframe: string;
  note: string;
}

export interface LimitRule {
  mode: LimitMode;
  value: number;
  note: string;
}

export interface RiskSettings {
  riskPerTradePercent: number;
  maxDailyLossPercent: number;
  maxTradesPerDay: number;
  maxOpenPositions: number;
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  symbol: string;
  direction: Direction;
  status: StrategyStatus;
  approved: boolean;
  approvedAt?: string | null;
  isExample?: boolean;
  version: number;
  versionCount?: number;
  timeframes: string[];
  indicators: string[];
  entryRulesText: string;
  exitRulesText: string;
  entryConditions: Condition[];
  exitConditions: Condition[];
  stopLoss: LimitRule;
  takeProfit: LimitRule;
  risk: RiskSettings;
  createdAt: string;
  updatedAt: string;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface Readiness {
  ready: boolean;
  missing: string[];
}

export interface StrategySummary {
  id: string;
  name: string;
  version: number;
  approved: boolean;
  status: StrategyStatus;
  symbol: string;
  direction: Direction;
}

export interface EaConnection {
  connected: boolean;
  lastHeartbeat: string | null;
  terminal: string | null;
  account: string | null;
  accountType: string | null;
  symbol: string | null;
}

export interface AppStatus {
  serverTime: string;
  version: string;
  ea: EaConnection;
  activeStrategy: StrategySummary | null;
  autoTradingEnabled: boolean;
  tradingMode: TradingMode;
  risk: RiskSettings;
  counts: {
    strategies: number;
    active: number;
    drafts: number;
    journalEntries: number;
  };
}

export type JournalOutcome = 'win' | 'loss' | 'breakeven' | 'open' | 'rejected' | 'error';
export type JournalSource = 'demo' | 'backtest' | 'live' | 'manual' | 'unknown';

export interface JournalEntry {
  id: string;
  timestamp: string;
  symbol: string;
  direction: 'buy' | 'sell';
  entryPrice: number | null;
  exitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  strategyId: string | null;
  strategyName: string;
  strategyVersion: number;
  entryConditionsMet: string[];
  exitReason: string;
  profitLoss: number | null;
  outcome: JournalOutcome;
  /** Where the trade came from: demo account, MT5 tester, live account or manual entry. */
  source: JournalSource;
  note: string;
}

export interface OperatorOption {
  value: string;
  label: string;
  needsValue: boolean;
}

export interface Meta {
  operators: OperatorOption[];
  timeframes: string[];
  directions: { value: Direction; label: string }[];
  limitModes: { value: LimitMode; label: string }[];
  symbols: string[];
  priceSources: string[];
  riskBounds: Record<keyof RiskSettings, { min: number; max: number }>;
  defaults: { symbol: string; direction: Direction };
}

export interface AppSettings {
  autoTradingEnabled: boolean;
  tradingMode: TradingMode;
  allowedDirections: Direction;
  risk: RiskSettings;
  eaTokenMasked: string;
  eaConnected: boolean;
  eaConnection: Omit<EaConnection, 'connected'>;
}

export interface PerformanceCurvePoint {
  timestamp: string;
  equity: number;
  profitLoss: number;
  id: string;
}

export interface PerformanceStats {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  grossProfit: number;
  grossLoss: number;
  netProfit: number;
  /** null means there were no losing trades yet, which is not a perfect ratio. */
  profitFactor: number | null;
  averageWin: number;
  averageLoss: number;
  expectancy: number;
  maxDrawdown: number;
  bestTrade: number | null;
  worstTrade: number | null;
  firstTradeAt: string | null;
  lastTradeAt: string | null;
  curve: PerformanceCurvePoint[];
}

export interface PerformanceTotals extends PerformanceStats {
  open: number;
  rejected: number;
  error: number;
  entries: number;
}

export interface VersionPerformance {
  key: string;
  strategyId: string | null;
  strategyName: string;
  strategyVersion: number;
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  netProfit: number;
  profitFactor: number | null;
  maxDrawdown: number;
  expectancy: number;
}

export interface SourcePerformance {
  source: JournalSource;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netProfit: number;
  profitFactor: number | null;
  maxDrawdown: number;
}

export interface PerformanceReport {
  generatedAt: string;
  filters: { strategyId: string | null; source: string | null };
  totals: PerformanceTotals;
  byVersion: VersionPerformance[];
  bySource: SourcePerformance[];
}

export interface StrategyResponse {
  strategy: Strategy;
  warnings?: string[];
  readiness?: Readiness;
  versionBumped?: boolean;
}

export interface ApiError extends Error {
  status?: number;
  errors?: ValidationIssue[];
  missing?: string[];
}

export type RuleStatus = 'interpreted' | 'needs_clarification' | 'unsupported' | 'meta';

export interface InterpretedCondition {
  left: string;
  operator: string;
  right: string;
  timeframe: string;
}

export interface InterpreterRule {
  index: number;
  kind: 'entry' | 'exit';
  text: string;
  status: RuleStatus;
  condition: InterpretedCondition | null;
  conditionRef: { kind: 'entry' | 'exit'; index: number } | null;
  mql5?: string | null;
  explanation?: string;
  question?: string | null;
  suggestion?: string | null;
  assumptions?: string[];
}

export interface InterpreterIssue {
  severity: 'blocking' | 'warning';
  code: string;
  ruleIndex?: number;
  message: string;
}

export interface Interpretation {
  fingerprint: string;
  generatedAt: string;
  rules: InterpreterRule[];
  issues: InterpreterIssue[];
  counts: {
    total: number;
    interpreted: number;
    meta: number;
    needsClarification: number;
    unsupported: number;
    warnings: number;
    blocking: number;
  };
  readyForApproval: boolean;
  summary: string;
}
