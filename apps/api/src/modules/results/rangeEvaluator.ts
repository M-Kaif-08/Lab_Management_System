import { RangeFlag, SaveResultValueInput } from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';

export interface SnapshotRange {
  id?: string;
  gender?: string;
  referenceSex?: string;
  minAgeYears?: number | null;
  maxAgeYears?: number | null;
  minAgeDays?: number | null;
  maxAgeDays?: number | null;
  normalLow?: string | number | null;
  normalHigh?: string | number | null;
  lowValue?: string | number | null;
  highValue?: string | number | null;
  criticalLow?: string | number | null;
  criticalHigh?: string | number | null;
  normalText?: string | null;
  displayText?: string | null;
}

export interface SnapshotParameter {
  parameterId: string;
  name: string;
  unit?: string | null;
  resultType: string;
  decimalPlaces?: number | null;
  required?: boolean;
  options?: string[] | null;
  choices?: Array<{ code: string; label?: string }> | null;
  ranges?: SnapshotRange[];
}

export interface AppliedRangeSnapshot {
  sourceId: string | null;
  referenceSex: string;
  ageDays: number | null;
  ageEstimated: boolean;
  lowValue: string | null;
  highValue: string | null;
  criticalLow: string | null;
  criticalHigh: string | null;
  displayText: string;
  basisTime: string;
}

export function countDecimalPlaces(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const str = value.toString().toLowerCase();
  if (str.includes('e-')) {
    const [base, expStr] = str.split('e-');
    const exp = Number(expStr);
    const dec = base.includes('.') ? base.split('.')[1].length : 0;
    return dec + exp;
  }
  if (!str.includes('.')) return 0;
  return str.split('.')[1].length;
}

export function getCalendarDateInTimezone(iso: string, timezone: string): { year: number; month: number; day: number } | null {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(d);
    const map = new Map(parts.map((p) => [p.type, p.value]));
    return {
      year: Number(map.get('year')),
      month: Number(map.get('month')),
      day: Number(map.get('day'))
    };
  } catch {
    return null;
  }
}

export function computeAgeDays(
  dateOfBirth: string | null | undefined,
  basisTimeIso: string,
  timezone: string
): number | null {
  if (!dateOfBirth) return null;
  const dobMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfBirth);
  if (!dobMatch) return null;
  const dobUtc = Date.UTC(Number(dobMatch[1]), Number(dobMatch[2]) - 1, Number(dobMatch[3]));
  const basisCal = getCalendarDateInTimezone(basisTimeIso, timezone);
  if (!basisCal) return null;
  const basisUtc = Date.UTC(basisCal.year, basisCal.month - 1, basisCal.day);
  const diffDays = Math.floor((basisUtc - dobUtc) / 86400000);
  return diffDays >= 0 ? diffDays : null;
}

function toFiniteNumber(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function formatRangeText(r: SnapshotRange): string {
  if (r.displayText && r.displayText.trim()) return r.displayText.trim();
  if (r.normalText && r.normalText.trim()) return r.normalText.trim();
  const low = toFiniteNumber(r.lowValue ?? r.normalLow);
  const high = toFiniteNumber(r.highValue ?? r.normalHigh);
  if (low !== null && high !== null) return `${low} - ${high}`;
  if (low !== null) return `>= ${low}`;
  if (high !== null) return `<= ${high}`;
  return 'Not specified';
}

export function validateParameterInput(param: SnapshotParameter, input: SaveResultValueInput) {
  const type = param.resultType;
  const hasNum = input.numericValue !== null && input.numericValue !== undefined;
  const hasText = input.textValue !== null && input.textValue !== undefined && input.textValue.trim() !== '';
  const hasChoice = input.choiceCode !== null && input.choiceCode !== undefined && input.choiceCode.trim() !== '';

  const providedCount = Number(hasNum) + Number(hasText) + Number(hasChoice);
  if (providedCount === 0) {
    throw new HttpError(400, `Parameter "${param.name}" requires a value matching type "${type}"`);
  }
  if (providedCount > 1) {
    throw new HttpError(400, `Parameter "${param.name}" must provide exactly one value field`);
  }

  if (type === 'numeric') {
    if (!hasNum || !Number.isFinite(input.numericValue!)) {
      throw new HttpError(400, `Parameter "${param.name}" requires a finite numeric value`);
    }
    if (param.decimalPlaces !== null && param.decimalPlaces !== undefined) {
      const decimals = countDecimalPlaces(input.numericValue!);
      if (decimals > param.decimalPlaces) {
        throw new HttpError(
          400,
          `Parameter "${param.name}" allows at most ${param.decimalPlaces} decimal places (received ${decimals})`
        );
      }
    }
    return {
      numericValue: input.numericValue!.toString(),
      textValue: null,
      choiceCode: null
    };
  }

  if (type === 'options' || type === 'choice') {
    const code = (hasChoice ? input.choiceCode : input.textValue)!.trim();
    const allowedCodes = new Set<string>([
      ...(param.options || []),
      ...((param.choices || []).map((c) => c.code))
    ]);
    if (allowedCodes.size > 0 && !allowedCodes.has(code)) {
      throw new HttpError(400, `Parameter "${param.name}" choice "${code}" is not in the ordered options`);
    }
    return {
      numericValue: null,
      textValue: null,
      choiceCode: code
    };
  }

  // text or ratio
  if (!hasText) {
    throw new HttpError(400, `Parameter "${param.name}" requires a non-empty text value`);
  }
  return {
    numericValue: null,
    textValue: input.textValue!.trim(),
    choiceCode: null
  };
}

export function evaluateRangeAndFlag(args: {
  param: SnapshotParameter;
  numericValue: number | null;
  patientSnapshot: {
    gender?: string;
    dateOfBirth?: string | null;
    birthDateEstimated?: boolean;
  };
  basisTimeIso: string;
  timezone: string;
}): { appliedRange: AppliedRangeSnapshot; rangeFlag: RangeFlag; displayRangeText: string } {
  const { param, numericValue, patientSnapshot, basisTimeIso, timezone } = args;
  const ageDays = computeAgeDays(patientSnapshot?.dateOfBirth, basisTimeIso, timezone);
  const ageEstimated = Boolean(patientSnapshot?.birthDateEstimated);
  const patientSex = (patientSnapshot?.gender || 'unknown').toLowerCase();

  const ranges = Array.isArray(param.ranges) ? param.ranges : [];

  const matchesAge = (r: SnapshotRange): boolean => {
    const minDays =
      r.minAgeDays !== undefined && r.minAgeDays !== null
        ? r.minAgeDays
        : r.minAgeYears !== undefined && r.minAgeYears !== null
          ? r.minAgeYears * 365
          : null;
    const maxDays =
      r.maxAgeDays !== undefined && r.maxAgeDays !== null
        ? r.maxAgeDays
        : r.maxAgeYears !== undefined && r.maxAgeYears !== null
          ? r.maxAgeYears * 365
          : null;

    if (ageDays === null) {
      return minDays === null && maxDays === null;
    }
    if (minDays !== null && ageDays < minDays) return false;
    if (maxDays !== null && ageDays >= maxDays) return false;
    return true;
  };

  // Prefer exact sex match first, then 'all' / 'any'
  const exactSexMatches = ranges.filter(
    (r) => (r.referenceSex || r.gender || 'all').toLowerCase() === patientSex && matchesAge(r)
  );
  const anySexMatches = ranges.filter(
    (r) => ['all', 'any'].includes((r.referenceSex || r.gender || 'all').toLowerCase()) && matchesAge(r)
  );

  const selected = exactSexMatches[0] || anySexMatches[0] || null;

  if (!selected) {
    return {
      appliedRange: {
        sourceId: null,
        referenceSex: 'none',
        ageDays,
        ageEstimated,
        lowValue: null,
        highValue: null,
        criticalLow: null,
        criticalHigh: null,
        displayText: 'N/A',
        basisTime: basisTimeIso
      },
      rangeFlag: 'not_applicable',
      displayRangeText: 'N/A'
    };
  }

  const lowVal = toFiniteNumber(selected.lowValue ?? selected.normalLow);
  const highVal = toFiniteNumber(selected.highValue ?? selected.normalHigh);
  const critLow = toFiniteNumber(selected.criticalLow);
  const critHigh = toFiniteNumber(selected.criticalHigh);
  const displayText = formatRangeText(selected);

  let rangeFlag: RangeFlag = 'not_applicable';
  if (param.resultType === 'numeric' && numericValue !== null && Number.isFinite(numericValue)) {
    if (critLow !== null && numericValue < critLow) {
      rangeFlag = 'critical_low';
    } else if (critHigh !== null && numericValue > critHigh) {
      rangeFlag = 'critical_high';
    } else if (lowVal !== null && numericValue < lowVal) {
      rangeFlag = 'low';
    } else if (highVal !== null && numericValue > highVal) {
      rangeFlag = 'high';
    } else if (lowVal !== null || highVal !== null) {
      rangeFlag = 'normal';
    }
  }

  return {
    appliedRange: {
      sourceId: selected.id || null,
      referenceSex: (selected.referenceSex || selected.gender || 'all').toLowerCase(),
      ageDays,
      ageEstimated,
      lowValue: lowVal !== null ? String(lowVal) : null,
      highValue: highVal !== null ? String(highVal) : null,
      criticalLow: critLow !== null ? String(critLow) : null,
      criticalHigh: critHigh !== null ? String(critHigh) : null,
      displayText,
      basisTime: basisTimeIso
    },
    rangeFlag,
    displayRangeText: displayText
  };
}
