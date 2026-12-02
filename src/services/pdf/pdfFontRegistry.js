/**
 * PDF Font Registry for Mandhiragiri Jothidam
 *
 * Registers static TrueType fonts (Regular + Bold) supporting full Unicode Tamil,
 * Latin ASCII, numerals, punctuation, and the Indian Rupee (₹) symbol.
 */

const path = require('path');
const fs = require('fs');

const PRIMARY_FONT = 'NotoSansTamil';

const fontsDirectory = path.resolve(__dirname, '..', '..', '..', 'assets', 'fonts');
const regularFontPath = path.join(fontsDirectory, 'NotoSansTamil-Regular.ttf');
const boldFontPath = path.join(fontsDirectory, 'NotoSansTamil-Bold.ttf');

let fontsInitialized = false;

/**
 * Verifies that both static font binaries exist on disk.
 * Throws a clear error if any font asset is missing.
 */
const verifyFontFiles = () => {
  if (!fs.existsSync(regularFontPath)) {
    throw new Error(`Missing required PDF font file: ${regularFontPath}`);
  }
  if (!fs.existsSync(boldFontPath)) {
    throw new Error(`Missing required PDF font file: ${boldFontPath}`);
  }
  return {
    regularFontPath,
    boldFontPath,
  };
};

/**
 * Registers fonts on the provided pdfmake instance once.
 *
 * @param {object} pdfmakeInstance
 * @returns {string} Primary font family name
 */
const registerPdfFonts = (pdfmakeInstance) => {
  verifyFontFiles();

  if (!fontsInitialized && pdfmakeInstance && typeof pdfmakeInstance.setFonts === 'function') {
    pdfmakeInstance.setFonts({
      [PRIMARY_FONT]: {
        normal: regularFontPath,
        bold: boldFontPath,
        italics: regularFontPath,
        bolditalics: boldFontPath,
      },
    });
    fontsInitialized = true;
  }

  return PRIMARY_FONT;
};

module.exports = {
  PRIMARY_FONT,
  fontsDirectory,
  regularFontPath,
  boldFontPath,
  verifyFontFiles,
  registerPdfFonts,
};
