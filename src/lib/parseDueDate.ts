/**
 * Phân tích chuỗi ngày tháng tiếng Việt thành đối tượng Date.
 * Hỗ trợ các định dạng:
 *   - 'hôm nay', 'ngày mai', 'ngày kia'
 *   - dd/mm/yyyy (ví dụ: '25/12/2026')
 *   - dd/mm (năm hiện tại, ví dụ: '15/08')
 *
 * @param input - Chuỗi đầu vào từ người dùng
 * @returns Date hợp lệ, hoặc null nếu không parse được
 */
export function parseDueDateVN(input: string): Date | null {
  if (!input || typeof input !== 'string') return null;

  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  const lower = trimmed.toLowerCase();

  // Xử lý relative dates
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (lower === 'hôm nay' || lower === 'hom nay') {
    return new Date(today);
  }

  if (lower === 'ngày mai' || lower === 'ngay mai') {
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    return tomorrow;
  }

  if (lower === 'ngày kia' || lower === 'ngay kia') {
    const dayAfterTomorrow = new Date(today);
    dayAfterTomorrow.setDate(today.getDate() + 2);
    return dayAfterTomorrow;
  }

  // Xử lý dd/mm/yyyy hoặc dd/mm
  const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  if (!match) return null;

  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const year = match[3] ? parseInt(match[3], 10) : today.getFullYear();

  // Validate month range
  if (month < 1 || month > 12) return null;

  // Validate day range for the given month/year
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day < 1 || day > daysInMonth) return null;

  // Validate year is reasonable (not year 0 or absurdly large)
  if (year < 1 || year > 9999) return null;

  const result = new Date(year, month - 1, day);
  return result;
}