import { describe, it, expect, vi, afterAll } from 'vitest';
import { parseDueDateVN } from './parseDueDate';

// Helper: tạo date string YYYY-MM-DD để so sánh dễ đọc
function fmt(d: Date | null): string | null {
  if (!d) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

describe('parseDueDateVN', () => {
  // ── Relative dates ──

  it('parses "hôm nay" as today', () => {
    const today = new Date();
    const result = parseDueDateVN('hôm nay');
    expect(fmt(result)).toBe(fmt(today));
  });

  it('parses "ngày mai" as tomorrow', () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect(fmt(parseDueDateVN('ngày mai'))).toBe(fmt(tomorrow));
  });

  it('parses "ngày kia" as day after tomorrow', () => {
    const dayAfter = new Date();
    dayAfter.setDate(dayAfter.getDate() + 2);
    expect(fmt(parseDueDateVN('ngày kia'))).toBe(fmt(dayAfter));
  });

  // ── dd/mm/yyyy ─────────────────

  it('parses "25/12/2026" correctly', () => {
    expect(fmt(parseDueDateVN('25/12/2026'))).toBe('2026-12-25');
  });

  it('parses "01/01/2026" correctly', () => {
    expect(fmt(parseDueDateVN('01/01/2026'))).toBe('2026-01-01');
  });

  it('parses single-digit day/month "5/3/2026"', () => {
    expect(fmt(parseDueDateVN('5/3/2026'))).toBe('2026-03-05');
  });

  // ── dd/mm (current year) ─

  it('parses "15/08" as 15/Aug/current year', () => {
    const currentYear = new Date().getFullYear();
    expect(fmt(parseDueDateVN('15/08'))).toBe(`${currentYear}-08-15`);
  });

  it('parses "1/1" as first jan current year', () => {
    const currentYear = new Date().getFullYear();
    expect(fmt(parseDueDateVN('1/1'))).toBe(`${currentYear}-01-01`);
  });

  // ── edge cases: input rỗng / không hợp lệ ──

  it('returns null for empty string', () => {
    expect(parseDueDateVN('')).toBeNull();
  });

  it('returns null for whitespace-only string', () => {
    expect(parseDueDateVN('   ')).toBeNull();
  });

  it('returns null for gibberish', () => {
    expect(parseDueDateVN('abcde')).toBeNull();
  });

  it('returns null for invalid month (42/01/2026)', () => {
    expect(parseDueDateVN('01/42/2026')).toBeNull();
  });

  it('returns null for invalid day - 31/02/2026', () => {
    // Tháng 2 không bao giờ có 31 ngày
    expect(parseDueDateVN('31/02/2026')).toBeNull();
  });

  it('returns null for 29/02/2025 (non-leap year)', () => {
    // 2025 không phải năm nhuận
    expect(parseDueDateVN('29/02/2025')).toBeNull();
  });

  it('returns null for day 0 in month', () => {
    expect(parseDueDateVN('0/05/2026')).toBeNull();
  });

  // ── insensitive: chữ hoa / thường ──

  it('handles uppercase relative date "HÔM NAY"', () => {
    const today = new Date();
    expect(fmt(parseDueDateVN('HÔM NAY'))).toBe(fmt(today));
  });

  it('handles mixed case "NgÀy MaI"', () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect(fmt(parseDueDateVN('NgÀy MaI'))).toBe(fmt(tomorrow));
  });

  // ── whitespace handling ──

  it('trims leading/trailing whitespace "   25/12/2026  "', () => {
    expect(fmt(parseDueDateVN('   25/12/2026  '))).toBe('2026-12-25');
  });

  it('trims whitespace around relative date "  hôm nay  "', () => {
    const today = new Date();
    expect(fmt(parseDueDateVN('  hôm nay  '))).toBe(fmt(today));
  });

  // ── non-string input ──

  it('returns null for non-string input (undefined)', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(parseDueDateVN(undefined as any)).toBeNull();
  });

  it('returns null for null input', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(parseDueDateVN(null as any)).toBeNull();
  });

  // ── edge case: ngày đặc biệt ──

  it('parses 29/02/2028 (leap year)', () => {
    // 2028 là năm nhuận
    expect(fmt(parseDueDateVN('29/02/2028'))).toBe('2028-02-29');
  });

  it('parses 31/12 correctly', () => {
    const currentYear = new Date().getFullYear();
    expect(fmt(parseDueDateVN('31/12'))).toBe(`${currentYear}-12-31`);
  });

  // ── no dấu: hom nay, ngay mai, ngay kia ──

  it('parses "hom nay" (no diacritics)', () => {
    const today = new Date();
    expect(fmt(parseDueDateVN('hom nay'))).toBe(fmt(today));
  });

  it('parses "ngay mai" (no diacritics)', () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect(fmt(parseDueDateVN('ngay mai'))).toBe(fmt(tomorrow));
  });

  it('parses "ngay kia" (no diacritics)', () => {
    const dayAfter = new Date();
    dayAfter.setDate(dayAfter.getDate() + 2);
    expect(fmt(parseDueDateVN('ngay kia'))).toBe(fmt(dayAfter));
  });

  // ── negative/zero year ──

  it('returns null for year 0', () => {
    expect(parseDueDateVN('01/01/0')).toBeNull();
  });

  it('returns null for negative year', () => {
    expect(parseDueDateVN('01/01/-500')).toBeNull();
  });
});
  it('returns Date at midnight (00:00:00.000) for relative date', () => {
    const result = parseDueDateVN('hôm nay');
    expect(result).not.toBeNull();
    expect(result!.getHours()).toBe(0);
    expect(result!.getMinutes()).toBe(0);
    expect(result!.getSeconds()).toBe(0);
    expect(result!.getMilliseconds()).toBe(0);
  });

  it('returns Date at midnight for numeric date', () => {
    const result = parseDueDateVN('25/12/2026');
    expect(result!.getHours()).toBe(0);
    expect(result!.getMinutes()).toBe(0);
  });

  it('returns null for slash-only input "/"', () => {
    expect(parseDueDateVN('/')).toBeNull();
  });

  it('returns null for partial date "25/"', () => {
    expect(parseDueDateVN('25/')).toBeNull();
  });

  // ── verifier-added edge cases ──

  it('returns null for 29/02/2100 (century year non-leap)', () => {
    // 2100 divisible by 100, NOT by 400 -> not leap year
    expect(parseDueDateVN('29/02/2100')).toBeNull();
  });

  it('returns null for 31/04/2026 (April has 30 days)', () => {
    expect(parseDueDateVN('31/04/2026')).toBeNull();
  });

  it('returns null for 31/06 (June has 30 days, no year)', () => {
    expect(parseDueDateVN('31/06')).toBeNull();
  });

  it('parses 31/12/9999 (year upper boundary)', () => {
    expect(fmt(parseDueDateVN('31/12/9999'))).toBe('9999-12-31');
  });

  it('parses 01/01/0100 (year minimum boundary, JS Date quirk)', () => {
    // JS Date constructor treats years 0-99 as 1900+year, so min safe year is 100
    expect(fmt(parseDueDateVN('01/01/0100'))).toBe('100-01-01');
  });

  it('returns null for space inside date "25/ 12/2026"', () => {
    expect(parseDueDateVN('25/ 12/2026')).toBeNull();
  });

  it('returns null for partial date "/12"', () => {
    expect(parseDueDateVN('/12')).toBeNull();
  });

  it('returns null for three slashes "1/2/3/4"', () => {
    expect(parseDueDateVN('1/2/3/4')).toBeNull();
  });
