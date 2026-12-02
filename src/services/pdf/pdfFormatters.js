/**
 * PDF Formatting & Text Wrapping Utilities
 *
 * Ensures consistent Indian Rupee formatting, locale-consistent dates,
 * and safe wrapping of unbroken ID tokens without breaking Tamil script clusters.
 */

const TAMIL_MONTHS_SHORT = [
  'ஜன', 'பிப்', 'மார்', 'ஏப்', 'மே', 'ஜூன்',
  'ஜூலை', 'ஆக', 'செப்', 'அக்', 'நவ', 'டிச',
];

const ENGLISH_MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Formats a numeric value in Indian numbering system with INR symbol.
 * Uses regular space after ₹ so huge values can wrap cleanly if ever needed.
 */
const formatINR = (amount = 0) => {
  const num = Number(amount || 0);
  return `₹ ${num.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

/**
 * Formats a YYYY-MM-DD date string consistently per selected language.
 */
const formatDate = (dateStr, lang = 'en') => {
  if (!dateStr) return '--';
  const clean = String(dateStr).trim().slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return String(dateStr);

  const [year, monthStr, day] = parts;
  const monthIdx = parseInt(monthStr, 10) - 1;

  if (lang === 'ta') {
    const mName = TAMIL_MONTHS_SHORT[monthIdx];
    return mName ? `${day} ${mName} ${year}` : `${day}/${monthStr}/${year}`;
  }

  const mName = ENGLISH_MONTHS_SHORT[monthIdx];
  return mName ? `${day} ${mName} ${year}` : `${day}/${monthStr}/${year}`;
};

/**
 * Formats a reporting period range cleanly in the target language.
 */
const formatPeriodRange = (fromDate, toDate, t) => {
  const start = formatDate(fromDate, t.lang);
  const end = formatDate(toDate, t.lang);
  if (t.lang === 'ta') {
    return `${start} ${t.periodSeparator} ${end} ${t.periodSuffix}`;
  }
  return `${start} ${t.periodSeparator} ${end}`;
};

/**
 * Formats the report generation timestamp in IST in the target language.
 */
const formatGeneratedTimestamp = (lang = 'en') => {
  const now = new Date();
  const istStr = now.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  // Convert DD/MM/YYYY, hh:mm am/pm cleanly per language
  const match = istStr.match(/(\d{2})\/(\d{2})\/(\d{4}),?\s*(.+)/);
  if (!match) return istStr;
  const [, day, monthStr, year, timePart] = match;
  const formattedDate = formatDate(`${year}-${monthStr}-${day}`, lang);
  let cleanTime = timePart.trim().toUpperCase();
  if (lang === 'ta') {
    cleanTime = cleanTime.replace(/\bAM\b/, 'மு.ப.').replace(/\bPM\b/, 'பி.ப.');
  }
  return `${formattedDate}, ${cleanTime}`;
};

/**
 * Wraps long unbroken ASCII tokens (such as UUID booking IDs like
 * "MJ-2026-1794803559644-980bd7") cleanly across lines while leaving
 * Tamil script and normal words untouched so ligatures never split.
 */
const wrapLongAsciiTokens = (text, maxChunk = 14) => {
  if (text === null || text === undefined) return '';
  const str = String(text);
  if (!str) return '';

  // Split by whitespace while preserving spaces/newlines
  return str
    .split(/(\s+)/)
    .map((token) => {
      // Only break pure ASCII/numeric/dash/underscore tokens exceeding maxChunk
      if (/^[A-Za-z0-9\-_/+]+$/.test(token) && token.length > maxChunk) {
        // First prefer line breaks right after hyphens/slashes
        if (token.includes('-')) {
          const dashParts = token.split('-');
          const lines = [];
          let current = '';
          for (let i = 0; i < dashParts.length; i++) {
            const segment = i < dashParts.length - 1 ? `${dashParts[i]}-` : dashParts[i];
            if (segment.length > maxChunk) {
              if (current) {
                lines.push(current);
                current = '';
              }
              for (let pos = 0; pos < segment.length; pos += maxChunk) {
                lines.push(segment.slice(pos, pos + maxChunk));
              }
            } else if ((current + segment).length > maxChunk && current.length > 0) {
              lines.push(current);
              current = segment;
            } else {
              current += segment;
            }
          }
          if (current) lines.push(current);
          return lines.join('\n');
        }

        const chunks = [];
        for (let i = 0; i < token.length; i += maxChunk) {
          chunks.push(token.slice(i, i + maxChunk));
        }
        return chunks.join('\n');
      }
      return token;
    })
    .join('');
};

/**
 * Formats a time slot onto clean lines so "12:45 PM - 01:45 PM" never breaks "PM".
 */
const formatTimeSlotMultiline = (timeSlot) => {
  if (!timeSlot) return '--';
  const cleaned = String(timeSlot).trim();
  const parts = cleaned.split(/\s*-\s*/);
  if (parts.length === 2) {
    return `${parts[0]} -\n${parts[1]}`;
  }
  return cleaned;
};

module.exports = {
  formatINR,
  formatDate,
  formatPeriodRange,
  formatGeneratedTimestamp,
  wrapLongAsciiTokens,
  formatTimeSlotMultiline,
};
