/**
 * Reusable PDF Layout & Pagination Engine for Mandhiragiri Jothidam
 *
 * Enforces:
 * - Strict A4 page dimensions & printable width budget calculation
 * - Automatic A4 portrait vs landscape selection based on column count
 * - Exact cell padding & border accounting so tables NEVER overflow page bounds
 * - Consistent brand design tokens (#145C43, #0B3D2E, #E8F3EB, #FAF9F5, #C6A15B, #1B2D25)
 * - Clean continuation headers, Page X of Y footers, and non-overlapping pagination
 */

const { PRIMARY_FONT } = require('./pdfFontRegistry');
const { wrapLongAsciiTokens } = require('./pdfFormatters');

// Brand Color Palette (Mandhiragiri Jothidam Design System)
const COLORS = {
  PRIMARY_GREEN: '#145C43',
  DARK_GREEN: '#0B3D2E',
  LIGHT_GREEN: '#E8F3EB',
  BACKGROUND: '#FAF9F5',
  GOLD: '#C6A15B',
  GOLD_TEXT: '#8C6B28',
  MAIN_TEXT: '#1B2D25',
  MUTED_TEXT: '#4A5D54',
  BORDER_LIGHT: '#D7E2DC',
  ROW_ALT: '#F5F9F6',
  WHITE: '#FFFFFF',
  ERROR_RED: '#B91C1C',
};

// Standard A4 dimensions in PostScript points (72pt/inch)
const PAGE_DIMENSIONS = {
  portrait: { width: 595.28, height: 841.89 },
  landscape: { width: 841.89, height: 595.28 },
};

// Safe Margins: [left, top, right, bottom]
const DEFAULT_MARGINS = {
  portrait: [24, 34, 24, 42],
  landscape: [24, 34, 24, 42],
};

/**
 * Automatically selects A4 orientation based on table column count.
 * Wide multi-column reports (>= 6 columns) always use Landscape.
 */
const selectPageOrientation = (columnCount = 1, preferredOrientation = null) => {
  if (preferredOrientation === 'portrait' || preferredOrientation === 'landscape') {
    return preferredOrientation;
  }
  return columnCount >= 6 ? 'landscape' : 'portrait';
};

/**
 * Computes exact printable width & height in points after margins.
 */
const getPageConfig = (orientation = 'landscape') => {
  const dims = PAGE_DIMENSIONS[orientation] || PAGE_DIMENSIONS.landscape;
  const margins = DEFAULT_MARGINS[orientation] || DEFAULT_MARGINS.landscape;
  const [left, top, right, bottom] = margins;

  return {
    pageSize: 'A4',
    pageOrientation: orientation,
    pageMargins: margins,
    pageWidth: dims.width,
    pageHeight: dims.height,
    printableWidth: Number((dims.width - left - right).toFixed(2)),
    printableHeight: Number((dims.height - top - bottom).toFixed(2)),
  };
};

/**
 * Computes table column widths that strictly fit inside printableWidth,
 * accounting for pdfmake's horizontal cell padding and vertical borders.
 *
 * pdfmake `table.widths` defines inner content width ONLY; outer table width is:
 *   sum(widths) + N * (paddingX * 2) + (N + 1) * borderWidth
 *
 * @param {Array<{ width?: number, weight?: number, minWidth?: number }>} columns
 * @param {number} printableWidth
 * @param {{ paddingX?: number, borderWidth?: number }} [layoutOpts]
 * @returns {{ widths: number[], availableContentWidth: number, totalOuterWidth: number }}
 */
const computeTableWidths = (columns, printableWidth, layoutOpts = {}) => {
  const colCount = columns.length;
  const paddingX = layoutOpts.paddingX !== undefined ? layoutOpts.paddingX : 2.5;
  const borderWidth = layoutOpts.borderWidth !== undefined ? layoutOpts.borderWidth : 0.5;
  const safetyBuffer = 2;

  const totalPadding = colCount * (paddingX * 2);
  const totalBorders = (colCount + 1) * borderWidth;
  const availableContentWidth = Math.floor(printableWidth - totalPadding - totalBorders - safetyBuffer);

  // Sum desired explicit widths or proportional weights
  const rawWidths = columns.map((col) => Number(col.width || col.weight || 1));
  const rawSum = rawWidths.reduce((acc, v) => acc + v, 0);

  let widths;
  if (rawSum <= availableContentWidth) {
    // Distribute any leftover slack proportionally across flexible text columns (or keep exact fit)
    const diff = availableContentWidth - rawSum;
    const flexIndices = columns
      .map((c, idx) => (c.flexible ? idx : -1))
      .filter((idx) => idx >= 0);

    widths = [...rawWidths];
    if (diff > 0 && flexIndices.length > 0) {
      const bonus = Math.floor(diff / flexIndices.length);
      flexIndices.forEach((idx, i) => {
        widths[idx] += bonus + (i === 0 ? diff % flexIndices.length : 0);
      });
    }
  } else {
    // Scale proportionally down to fit strictly inside availableContentWidth, respecting minWidth
    const scale = availableContentWidth / rawSum;
    widths = rawWidths.map((w, idx) => {
      const minW = columns[idx].minWidth || 18;
      return Math.max(minW, Math.floor(w * scale));
    });

    // Adjust rounding residue so total never exceeds availableContentWidth
    let currentSum = widths.reduce((acc, v) => acc + v, 0);
    while (currentSum > availableContentWidth) {
      // Trim 1pt from widest flexible column
      let widestIdx = 0;
      for (let i = 1; i < widths.length; i++) {
        if (widths[i] > widths[widestIdx]) widestIdx = i;
      }
      if (widths[widestIdx] <= 16) break;
      widths[widestIdx] -= 1;
      currentSum -= 1;
    }
  }

  const contentSum = widths.reduce((acc, v) => acc + v, 0);
  const totalOuterWidth = Number((contentSum + totalPadding + totalBorders).toFixed(2));

  return {
    widths,
    availableContentWidth,
    totalOuterWidth,
    paddingX,
    borderWidth,
  };
};

/**
 * Shared Document Stylesheet
 */
const buildDocumentStyles = (tableFontSize = 8) => ({
  brandHeader: {
    fontSize: 17,
    bold: true,
    color: COLORS.DARK_GREEN,
    alignment: 'center',
    lineHeight: 1.15,
  },
  brandSub: {
    fontSize: 9.5,
    bold: true,
    color: COLORS.GOLD_TEXT,
    alignment: 'center',
    margin: [0, 2, 0, 0],
    lineHeight: 1.15,
  },
  reportTitle: {
    fontSize: 12.5,
    bold: true,
    color: COLORS.PRIMARY_GREEN,
    alignment: 'center',
    margin: [0, 6, 0, 6],
    lineHeight: 1.2,
  },
  sectionHeading: {
    fontSize: 9.5,
    bold: true,
    color: COLORS.DARK_GREEN,
    margin: [0, 8, 0, 4],
    lineHeight: 1.2,
  },
  metaLabel: {
    fontSize: 8.5,
    bold: true,
    color: COLORS.DARK_GREEN,
    lineHeight: 1.2,
  },
  metaValue: {
    fontSize: 8.5,
    color: COLORS.MAIN_TEXT,
    lineHeight: 1.2,
  },
  tableHeader: {
    fontSize: tableFontSize,
    bold: true,
    color: COLORS.WHITE,
    fillColor: COLORS.DARK_GREEN,
    lineHeight: 1.15,
  },
  tableCell: {
    fontSize: tableFontSize,
    color: COLORS.MAIN_TEXT,
    lineHeight: 1.2,
  },
  tableCellMuted: {
    fontSize: tableFontSize,
    color: COLORS.MUTED_TEXT,
    lineHeight: 1.2,
  },
  tableCellBold: {
    fontSize: tableFontSize,
    bold: true,
    color: COLORS.DARK_GREEN,
    lineHeight: 1.2,
  },
  tableCellGreen: {
    fontSize: tableFontSize,
    bold: true,
    color: COLORS.PRIMARY_GREEN,
    lineHeight: 1.2,
  },
  tableCellRed: {
    fontSize: tableFontSize,
    bold: true,
    color: COLORS.ERROR_RED,
    lineHeight: 1.2,
  },
  emptyRow: {
    fontSize: 9,
    color: COLORS.MUTED_TEXT,
    margin: [0, 12, 0, 12],
    lineHeight: 1.3,
  },
  summaryLabel: {
    fontSize: 8,
    bold: true,
    color: COLORS.MUTED_TEXT,
    lineHeight: 1.2,
  },
  summaryValue: {
    fontSize: 10,
    bold: true,
    color: COLORS.DARK_GREEN,
    lineHeight: 1.2,
  },
  summaryValueGold: {
    fontSize: 10,
    bold: true,
    color: COLORS.GOLD_TEXT,
    lineHeight: 1.2,
  },
  summaryValueGreen: {
    fontSize: 10,
    bold: true,
    color: COLORS.PRIMARY_GREEN,
    lineHeight: 1.2,
  },
  summaryValueRed: {
    fontSize: 10,
    bold: true,
    color: COLORS.ERROR_RED,
    lineHeight: 1.2,
  },
  runningHeaderText: {
    fontSize: 7.5,
    bold: true,
    color: COLORS.PRIMARY_GREEN,
  },
  runningHeaderSub: {
    fontSize: 7.5,
    color: COLORS.MUTED_TEXT,
  },
  footerText: {
    fontSize: 7.5,
    color: COLORS.MUTED_TEXT,
  },
});

/**
 * Renders the top brand banner block for Page 1.
 */
const buildReportBanner = ({ reportTitle, printableWidth, t }) => [
  { text: t.brandName, style: 'brandHeader' },
  { text: t.brandSub, style: 'brandSub' },
  { text: reportTitle, style: 'reportTitle' },
  {
    canvas: [
      {
        type: 'line',
        x1: 0,
        y1: 0,
        x2: printableWidth,
        y2: 0,
        lineWidth: 1.5,
        lineColor: COLORS.GOLD,
      },
    ],
    margin: [0, 0, 0, 8],
  },
];

/**
 * Renders a two-column clean metadata card box with #FAF9F5 background.
 * Uses unbreakable: true so the metadata header never splits mid-box.
 */
const buildMetadataBox = (rows, printableWidth) => {
  const paddingX = 8;
  const borderOverhead = 2; // outer left + right borders (0.8pt each)
  const totalPadding = 4 * (paddingX * 2);
  const innerWidth = printableWidth - totalPadding - borderOverhead;
  const c0 = Math.floor(innerWidth * 0.16);
  const c1 = Math.floor(innerWidth * 0.34);
  const c2 = Math.floor(innerWidth * 0.18);
  const c3 = innerWidth - c0 - c1 - c2;
  const colWidths = [c0, c1, c2, c3];

  return {
    unbreakable: true,
    margin: [0, 0, 0, 10],
    table: {
      widths: colWidths,
      body: rows.map(([l1, v1, l2, v2]) => [
        { text: l1, style: 'metaLabel', fillColor: COLORS.BACKGROUND },
        { text: wrapLongAsciiTokens(v1 || '--', 28), style: 'metaValue', fillColor: COLORS.BACKGROUND },
        { text: l2, style: 'metaLabel', fillColor: COLORS.BACKGROUND },
        { text: wrapLongAsciiTokens(v2 || '--', 28), style: 'metaValue', fillColor: COLORS.BACKGROUND },
      ]),
    },
    layout: {
      hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0.8 : 0),
      vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length ? 0.8 : 0),
      hLineColor: () => COLORS.GOLD,
      vLineColor: () => COLORS.GOLD,
      paddingLeft: () => paddingX,
      paddingRight: () => paddingX,
      paddingTop: () => 4,
      paddingBottom: () => 4,
    },
  };
};

/**
 * Renders a section heading bar cleanly before a table or summary block.
 */
const buildSectionHeading = (title) => ({
  text: title,
  style: 'sectionHeading',
  pageBreak: undefined,
});

/**
 * Renders a paginated data table with guaranteed width containment,
 * repeating headers on every page, non-splitting rows, and top-aligned cells.
 */
const buildDataTable = ({
  columns,
  rows,
  printableWidth,
  emptyMessage,
  paddingX = 2.5,
  paddingY = 4,
}) => {
  const { widths, borderWidth } = computeTableWidths(columns, printableWidth, {
    paddingX,
    borderWidth: 0.5,
  });

  const headerRow = columns.map((col) => ({
    text: col.header,
    style: 'tableHeader',
    alignment: col.headerAlignment || col.alignment || 'left',
  }));

  const body = [headerRow];

  if (!rows || rows.length === 0) {
    const emptyCells = columns.map((_, idx) =>
      idx === 0
        ? {
            text: emptyMessage,
            colSpan: columns.length,
            alignment: 'center',
            style: 'emptyRow',
            fillColor: COLORS.WHITE,
          }
        : {}
    );
    body.push(emptyCells);
  } else {
    rows.forEach((rowCells, rowIdx) => {
      const rowFill = rowIdx % 2 === 0 ? COLORS.WHITE : COLORS.ROW_ALT;
      body.push(
        rowCells.map((cell) => ({
          ...cell,
          fillColor: cell.fillColor || rowFill,
        }))
      );
    });
  }

  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths,
      body,
    },
    layout: {
      hLineWidth: (i, node) =>
        i === 0 || i === 1 || i === node.table.body.length ? 0.8 : borderWidth,
      vLineWidth: () => borderWidth,
      hLineColor: (i, node) =>
        i === 0 || i === 1 || i === node.table.body.length
          ? COLORS.DARK_GREEN
          : COLORS.BORDER_LIGHT,
      vLineColor: (i, node) =>
        i === 0 || i === node.table.widths.length
          ? COLORS.DARK_GREEN
          : COLORS.BORDER_LIGHT,
      paddingLeft: () => paddingX,
      paddingRight: () => paddingX,
      paddingTop: () => paddingY,
      paddingBottom: () => paddingY,
    },
  };
};

/**
 * Renders an unbreakable summary totals card with Mandhiragiri Gold border.
 */
const buildSummaryCard = (items, printableWidth) => {
  const count = items.length;
  const colWidth = Number(((printableWidth - count * 8 - (count + 1) * 1) / count).toFixed(2));
  const widths = items.map(() => colWidth);

  return {
    unbreakable: true,
    margin: [0, 12, 0, 0],
    table: {
      widths,
      body: [
        items.map((item) => ({
          text: item.label,
          style: 'summaryLabel',
          alignment: 'center',
          fillColor: COLORS.BACKGROUND,
        })),
        items.map((item) => ({
          text: item.value,
          style: item.valueStyle || 'summaryValue',
          alignment: 'center',
          fillColor: COLORS.BACKGROUND,
        })),
      ],
    },
    layout: {
      hLineWidth: () => 1,
      vLineWidth: () => 1,
      hLineColor: () => COLORS.GOLD,
      vLineColor: () => COLORS.GOLD,
      paddingLeft: () => 4,
      paddingRight: () => 4,
      paddingTop: () => 5,
      paddingBottom: () => 5,
    },
  };
};

/**
 * Creates consistent continuation-page header & all-page footer functions.
 */
const buildHeaderAndFooter = ({ reportTitle, periodText, generatedAt, pageConfig, t }) => {
  const marginX = pageConfig.pageMargins[0];

  return {
    header: (currentPage) => {
      if (currentPage === 1) return null;
      return {
        margin: [marginX, 12, marginX, 0],
        stack: [
          {
            columns: [
              { text: `${t.brandName} — ${reportTitle}`, style: 'runningHeaderText', alignment: 'left', width: '65%' },
              { text: periodText, style: 'runningHeaderSub', alignment: 'right', width: '35%' },
            ],
          },
          {
            canvas: [
              {
                type: 'line',
                x1: 0,
                y1: 3,
                x2: pageConfig.printableWidth,
                y2: 3,
                lineWidth: 0.75,
                lineColor: COLORS.GOLD,
              },
            ],
          },
        ],
      };
    },
    footer: (currentPage, pageCount) => ({
      margin: [marginX, 10, marginX, 0],
      stack: [
        {
          canvas: [
            {
              type: 'line',
              x1: 0,
              y1: 0,
              x2: pageConfig.printableWidth,
              y2: 0,
              lineWidth: 0.5,
              lineColor: COLORS.BORDER_LIGHT,
            },
          ],
          margin: [0, 0, 0, 5],
        },
        {
          columns: [
            { text: t.confidentialFooter, style: 'footerText', alignment: 'left', width: '40%' },
            { text: `${t.generatedLabel}: ${generatedAt}`, style: 'footerText', alignment: 'center', width: '38%' },
            { text: t.pageOf(currentPage, pageCount), style: 'footerText', alignment: 'right', width: '22%' },
          ],
        },
      ],
    }),
  };
};

/**
 * Creates base docDefinition wrapper with font, A4 orientation, margins, styles, header, footer.
 */
const createBaseDocDefinition = ({
  orientation = 'landscape',
  tableFontSize = 8,
  reportTitle,
  periodText,
  generatedAt,
  content,
  t,
}) => {
  const pageConfig = getPageConfig(orientation);
  const { header, footer } = buildHeaderAndFooter({
    reportTitle,
    periodText,
    generatedAt,
    pageConfig,
    t,
  });

  return {
    pageSize: pageConfig.pageSize,
    pageOrientation: pageConfig.pageOrientation,
    pageMargins: pageConfig.pageMargins,
    defaultStyle: {
      font: PRIMARY_FONT,
      fontSize: tableFontSize,
      color: COLORS.MAIN_TEXT,
      lineHeight: 1.2,
    },
    styles: buildDocumentStyles(tableFontSize),
    header,
    footer,
    content,
  };
};

module.exports = {
  COLORS,
  PAGE_DIMENSIONS,
  DEFAULT_MARGINS,
  selectPageOrientation,
  getPageConfig,
  computeTableWidths,
  buildDocumentStyles,
  buildReportBanner,
  buildMetadataBox,
  buildSectionHeading,
  buildDataTable,
  buildSummaryCard,
  createBaseDocDefinition,
};
